"""Morning update: the labellers' sheets -> every validation number (scorer, README, accuracy report, app, deck).

    python tools/morning_update.py --sheets asad=A.csv azamat=B.csv imran=C.csv                (08:25 first pass)
    python tools/morning_update.py --sheets ... --second asad=sp_a.csv azamat=sp_b.csv imran=sp_c.csv   (09:05)
    python tools/morning_update.py --sheets ... --final            (score now: unread 'yes' count as "single label")
    python tools/morning_update.py --dir D:/sheets                (every *.csv of a folder, sorted by name, see below)

Options: --team-sheets name=path ... (the team's 251-point sheets, P- ids) and --team-second name=path ... (their
second readings); --kit DIR (folder with batch_key.csv; default ../FABLE_REVIEW/labelling_kit/out next to the
repository); --force (go on after sheet errors); --no-tests; --no-deck; --deck-html-only (no Chrome: no PDF, no
screenshots); --deck-build PATH (default ../TEAM/pitch/build.mjs); --deck-out DIR (default: the deck's own folders).

With --dir, a file is a blind-batch sheet if its ids are R-xxx and a team sheet if they are P-xxx; it is a second
reading if its name contains "second"; the person is the word of the file name that is not batch3 / A / B / C /
second / pass / done / team / labels (batch3_A_asad.csv -> asad; second_pass_imran_done.csv -> imran).

Steps, in order, each printed, stop at the first error (exit code 1):
  1. sanity checks of every sheet: columns, ids, allowed values, duplicates, rows per person, missing and unknown ids;
  2. first pass (no second readings given): tools/tally_blind_batch.py --second-pass, plus the same for the team's
     'yes' -> <kit>/second_pass/second_pass_<name>.csv/.kml and team_second_<name>.csv/.kml, then STOP. With
     second readings: checks that every assigned point was answered (STOP if not, unless --final), then the tally;
  3. puts the files where the scorer and the app read them: labels/incoming/labels_people_recheck.csv and
     labels_people_s8.csv, labels/labels_<name>.csv (team, with amendment 8 applied), labels/blind_batch/batch_key.csv,
     results/product_points.csv, results/all_person_labels.csv, the sheets as received in labels/people_raw/;
  4. `python -m archa.cli score` (never --resample), every `limit:` line printed;
  5. tools/headline.py and tools/accuracy_report.py;
  6. the tests;
  7. cross-check of k and n between tally, scorer, headline, report (and deck), the headline numbers, the git
     commands to commit (this script never commits or pushes);
  8. the pitch deck, if its build script exists.
Rules are not changed here: the counting rule is tools/tally_blind_batch.py's (docs/scoring_plan.md, amendment 8).
"""
import argparse
import collections
import csv
import hashlib
import importlib.util
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / "tools"
sys.path.insert(0, str(TOOLS))
sys.path.insert(0, str(ROOT / "pipeline"))

import tally_blind_batch as tally  # noqa: E402
from archa import score  # noqa: E402

FIELDS = tally.FIELDS
STOPWORDS = {"batch3", "batch2", "batch", "a", "b", "c", "second", "pass", "done", "team", "labels", "label", "final",
             "sheet", "csv", "filled", "first", "v2", "v3", "copy", "new"}
WORDS = score.YES_WORDS | score.NO_WORDS | score.UNCLEAR_WORDS
KEY_SHA256 = "c6f6f29aff68f3f40d9b6479754ba3f59251107f74c8248d17de8f20f09e5e4d"  # batch_key.csv, docs/runs.md 5 Dec 22:28
T0 = time.time()


class Stop(Exception):
    pass


def say(s=""):
    print(s, flush=True)


def step(n, title):
    say(f"\n[{n}/8] {title}  ({time.time() - T0:.0f} s)")


def load_tool(name):
    spec = importlib.util.spec_from_file_location(name, TOOLS / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ---------------------------------------------------------------- sheets

def person_of(path):
    toks = [t for t in re.split(r"[^a-zа-яё0-9]+", Path(path).stem.lower()) if t]
    cand = [t for t in toks if t not in STOPWORDS and not t.isdigit() and len(t) > 1]
    return cand[-1] if cand else None


KNOWN = {who for who, _, _ in score.ASSIGNED}  # the team's labellers
NAME_NOTES = []  # name decisions, printed as warnings in step 1


def labeler_of(path):
    """The most common filled `labeler` value of a sheet, as a canonical name, or None."""
    names = collections.Counter(canon_name(r.get("labeler")) for r in tally.read(path))
    names.pop("", None)
    return names.most_common(1)[0][0] if names else None


def name_of(path, given=None):
    """Whose sheet: the name given as name=path; else the labeler column and the file name. When they disagree, a
    known labeller's name wins over an unknown word (asad_otvety.csv with labeler asad is asad's; batch3_A_asad.csv
    with labeler "Asad R." too); otherwise the labeler column wins. Every disagreement is printed as a warning."""
    if given:
        return given
    fname = person_of(path)
    col = labeler_of(path) if Path(path).exists() else None
    if not col or not fname or col == canon_name(fname):
        return col or fname
    pick = fname if (canon_name(fname) in KNOWN and col not in KNOWN) else col
    NAME_NOTES.append(f"{Path(path).name}: the labeler column says '{col}', the file name suggests '{fname}': counted as '{pick}'")
    return pick


def parse_pairs(items, role):
    out = []
    for it in items or []:
        name, path = tally.split_sheet_arg(it)
        name = name_of(path, name)
        if not name:
            raise Stop(f"cannot tell whose sheet {path} is: give it as name=path")
        out.append({"name": name, "path": Path(path).resolve(), "role": role})
    return out


def from_dir(folder):
    out = []
    for p in sorted(Path(folder).resolve().glob("*.csv")):
        rows = tally.read(p)
        ids = [r.get("point_id", "") for r in rows if r.get("point_id")]
        kind = "team" if sum(tally.norm_id(i).startswith(("P-", "CAL-")) for i in ids) > len(ids) / 2 else "blind"
        second = "second" in p.stem.lower()
        name = name_of(p)
        if not name:
            raise Stop(f"cannot tell whose sheet {p} is: rename it to <part>_<name>.csv")
        out.append({"name": name, "path": p, "role": ("team_" if kind == "team" else "") + ("second" if second else "first")})
    return out


def coverage_errors(sheets, parts):
    """A missing file must stop the run: every part (A, B, C of batch_key.csv) needs a first-pass sheet, and every
    second reading needs the first-pass sheet of the same person. Without this a lost file shrinks the sample silently."""
    out = []
    firsts = [s for s in sheets if s["role"] == "first"]
    have = {s.get("part") for s in firsts}
    for p in sorted(parts):
        if parts[p] and p not in have:
            out.append(f"part {p} has no first-pass sheet: its {len(parts[p])} points would go unlabelled and the numbers would "
                       "rest on the other parts only. Put that labeller's sheet in the folder (or add --force to score without it)")
    names = {s["name"] for s in firsts}
    for s in sheets:
        if s["role"] == "second" and s["name"] not in names:
            out.append(f"second {s['name']}: a second reading but no first-pass sheet of {s['name']}: did a file go missing? "
                       "(add --force to go on regardless)")
    return out


def canon_name(s):
    return "".join(c for c in (s or "").strip().lower() if c.isalnum() or c == "_")


def check_sheet(sh, valid_ids, expected, errors, warnings, norm=tally.norm_id):
    """Reads one sheet; returns {id: raw answer} of answered rows (first row of an id wins, as the tally does)."""
    name, path = sh["name"], sh["path"]
    tag = f"{sh['role']:12s} {name:8s} {path.name}"
    if not path.exists():
        errors.append(f"{tag}: file not found")
        return {}
    try:
        rows = tally.read(path)
    except Exception as e:  # noqa: BLE001
        errors.append(f"{tag}: cannot read ({e})")
        return {}
    if not rows:
        errors.append(f"{tag}: no rows")
        return {}
    cols = set(rows[0])
    miss = [c for c in ("point_id", "loss_2018_2025") if c not in cols]
    if miss:
        errors.append(f"{tag}: column(s) not found: {', '.join(miss)} (found: {', '.join(sorted(cols))})")
        return {}
    answers, unknown, odd, dups, conflicts, empty, ai_names = {}, [], collections.Counter(), [], [], 0, set()
    for i, r in enumerate(rows, start=2):
        raw_id = r.get("point_id", "")
        if not raw_id:
            continue
        pid = norm(raw_id)
        who = (r.get("labeler") or "").strip().lower()
        if who and ("claude" in who or who in ("ai", "llm") or who.startswith("ai_")):
            ai_names.add(who)
        if pid not in valid_ids:
            unknown.append(f"{raw_id} (row {i})")
            continue
        val = (r.get("loss_2018_2025") or "").strip()
        if not val:
            empty += 1
            continue
        low = val.lower().strip(" .!,;")
        if low not in WORDS:
            odd[val] += 1
        if pid in answers:
            (dups if tally.loss(answers[pid]) == tally.loss(val) else conflicts).append(pid)
            continue
        answers[pid] = val
    if ai_names or "claude" in path.name.lower():
        errors.append(f"{tag}: labeller name or file name looks like the AI labeller ({', '.join(sorted(ai_names)) or path.name}); "
                      "score.py would count it as AI: fix the labeler column / file name")
    if unknown:
        errors.append(f"{tag}: {len(unknown)} ids not in this batch: {', '.join(unknown[:8])}")
    if conflicts:
        warnings.append(f"{tag}: {len(conflicts)} ids twice with different answers, the FIRST row counts: {', '.join(conflicts[:8])}")
    if dups:
        warnings.append(f"{tag}: {len(dups)} duplicated rows (same answer), counted once: {', '.join(dups[:8])}")
    if odd:
        warnings.append(f"{tag}: answers read as 'unclear': " + ", ".join(f"'{k}' x{v}" for k, v in odd.most_common(6)))
    c = collections.Counter(tally.loss(v) for v in answers.values())
    line = f"{tag}: {len(answers)} answered (yes {c['yes']}, no {c['no']}, unclear {c['unclear']}), {empty} empty"
    if expected is not None:
        missing = sorted(expected - set(answers))
        extra = sorted(set(answers) - expected)
        line += f"; expected {len(expected)}, missing {len(missing)}"
        if missing:
            warnings.append(f"{tag}: {len(missing)} expected ids without an answer: {', '.join(missing[:12])}"
                            + (" …" if len(missing) > 12 else ""))
        if extra:
            warnings.append(f"{tag}: {len(extra)} answered ids that were not on this person's list: {', '.join(extra[:8])}")
        sh["missing"] = missing
    say("  " + line)
    return answers


def part_of(answers, parts):
    if not answers:
        return None
    return max(parts, key=lambda p: len(set(answers) & parts[p]))


# ---------------------------------------------------------------- team sheets (P- ids)

def team_design():
    pts = {}
    for name in ("validation_types_strata.csv", "validation_loss_strata.csv"):
        for r in score.read_table(ROOT / "labels" / name):
            pts[r["point_id"].upper()] = (float(r["lon"]), float(r["lat"]))
    return pts


def team_id(raw):
    m = re.fullmatch(r"(P|CAL)[-_ ]?(\d+)", (raw or "").upper().translate(score.LOOKALIKES).strip())
    if not m:
        return raw.strip().upper()
    return f"P-{int(m.group(2)):03d}" if m.group(1) == "P" else f"CAL-{int(m.group(2)):02d}"


def team_labels(sheets):
    """{pid: [(who, answer, row)]} in the order first sheets, then second readings; first row per person and id."""
    by = collections.defaultdict(list)
    for sh in sheets:
        for r in tally.read(sh["path"]):
            pid = team_id(r.get("point_id", ""))
            if not pid or (sh["role"] == "team_second" and not (r.get("loss_2018_2025") or "").strip()):
                continue
            if any(w == sh["name"] for w, _, _ in by[pid]):
                continue
            by[pid].append((sh["name"], tally.loss(r.get("loss_2018_2025")), {**r, "point_id": pid, "labeler": sh["name"]}))
    return by


def team_second_pass(by, people, kit):
    sp = kit / "second_pass"
    sp.mkdir(parents=True, exist_ok=True)
    coords = team_design()
    todo = {p: [] for p in people}
    rng = random.Random(7)
    for want in ("yes", "no"):
        pool = sorted(pid for pid, labs in by.items() if pid.startswith("P-") and len(labs) == 1 and labs[0][1] == want)
        if want == "no":
            rng.shuffle(pool)
            pool = pool[: sum(len(v) for v in todo.values())]
        for pid in pool:
            others = [w for w in people if w != by[pid][0][0]]
            if others:
                todo[min(others, key=lambda w: len(todo[w]))].append(pid)
    from make_blind_batch import kml

    for who, pids in todo.items():
        rng.shuffle(pids)
        if not pids:
            continue
        pts = [(p, *coords[p]) for p in pids if p in coords]
        (sp / f"team_second_{who}.kml").write_text(kml("Archa team points, second reading", pts), encoding="utf-8")
        with open(sp / f"team_second_{who}.csv", "w", encoding="utf-8-sig", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=FIELDS)
            w.writeheader()
            for p in pids:
                w.writerow({"point_id": p, "labeler": who})
        say(f"  team second reading for {who}: {len(pids)} points -> {sp / ('team_second_' + who + '.csv')}")
    return todo


def write_team_files(by, first_names):
    """labels/labels_<name>.csv: the first reader's rows, the loss cell = the counted value of amendment 8."""
    written = []
    rows_of = collections.defaultdict(list)
    for pid, labs in by.items():
        first = next(((w, a, r) for w, a, r in labs if w in first_names), None)
        if first is None:
            continue  # a second reading of a point nobody labelled first: kept only in labels/people_raw/
        w, _, r = first
        row = dict(r)
        cnt = tally.counting_of([a for _, a, _ in labs])
        if len(labs) > 1:
            row["comment"] = (row.get("comment", "") + " [labels: " + ", ".join(f"{x}={a}" for x, a, _ in labs)
                              + f"; counted as {cnt}]").strip()
        row["loss_2018_2025"] = cnt
        rows_of[w].append(row)
    for w, rows in rows_of.items():
        path = ROOT / "labels" / f"labels_{w}.csv"
        cols = FIELDS + [c for c in rows[0] if c not in FIELDS and c]
        with open(path, "w", encoding="utf-8", newline="") as fh:
            dw = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore", lineterminator="\n")
            dw.writeheader()
            dw.writerows(sorted(rows, key=lambda r: r["point_id"]))
        written.append(path)
        say(f"  {path.relative_to(ROOT).as_posix()}: {len(rows)} points")
    return written


# ---------------------------------------------------------------- run helpers

def run(cmd, cwd=ROOT, show=True, env=None):
    e = {**os.environ, "PYTHONIOENCODING": "utf-8", **(env or {})}
    p = subprocess.run(cmd, cwd=cwd, env=e, capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = (p.stdout or "") + (p.stderr or "")
    if show:
        for ln in out.rstrip().splitlines():
            say("  " + ln)
    if p.returncode != 0:
        if not show:
            say("\n".join("  " + ln for ln in out.rstrip().splitlines()[-30:]))
        raise Stop(f"command failed (exit {p.returncode}): {' '.join(str(c) for c in cmd)}")
    return out


def rel(p):
    try:
        return Path(p).resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(p)


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--sheets", nargs="*", default=[])
    ap.add_argument("--second", nargs="*", default=[])
    ap.add_argument("--team-sheets", nargs="*", default=[])
    ap.add_argument("--team-second", nargs="*", default=[])
    ap.add_argument("--dir")
    ap.add_argument("--kit", type=Path, default=ROOT.parent / "FABLE_REVIEW" / "labelling_kit" / "out")
    ap.add_argument("--final", action="store_true")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--any-key", action="store_true", help="skip the SHA-256 check of batch_key.csv (test kits only)")
    ap.add_argument("--no-tests", action="store_true")
    ap.add_argument("--no-deck", action="store_true")
    ap.add_argument("--deck-html-only", action="store_true")
    ap.add_argument("--deck-build", type=Path, default=ROOT.parent / "TEAM" / "pitch" / "build.mjs")
    ap.add_argument("--deck-out", type=Path)
    a = ap.parse_args(argv)
    try:
        return update(a)
    except Stop as e:
        say(f"\nSTOP: {e}")
        say(f"(after {time.time() - T0:.0f} s; nothing was committed)")
        return 1


def update(a):
    # every path absolute: the tools below run with the repository as their working folder
    a.kit, a.deck_build = a.kit.resolve(), a.deck_build.resolve()
    a.deck_out = a.deck_out.resolve() if a.deck_out else None
    kit = a.kit
    if not (kit / "batch_key.csv").exists():
        raise Stop(f"{kit / 'batch_key.csv'} not found: give the labelling kit folder with --kit")
    if not a.any_key and hashlib.sha256((kit / "batch_key.csv").read_bytes()).hexdigest() != KEY_SHA256:
        raise Stop("batch_key.csv does not match the SHA-256 committed in docs/runs.md (5 Dec 22:28): wrong kit folder? "
                   "(--any-key only for a test kit)")
    NAME_NOTES.clear()
    sheets = (parse_pairs(a.sheets, "first") + parse_pairs(a.second, "second")
              + parse_pairs(a.team_sheets, "team_first") + parse_pairs(a.team_second, "team_second"))
    if a.dir:
        sheets += from_dir(a.dir)
    if not any(s["role"] == "first" for s in sheets):
        raise Stop("no first-pass sheet of the blind batch: give --sheets name=path ... or --dir")
    for s in sheets:
        s["name"] = canon_name(s["name"])
    say(f"morning update: repository {ROOT}, kit {kit}, {len(sheets)} sheets")

    # 1. sanity
    step(1, "Sanity checks of the sheets")
    key = {r["r_id"]: r for r in tally.read(kit / "batch_key.csv")}
    parts = {p: {rid for rid, r in key.items() if p in r["split3"]} for p in "ABC"}
    errors, warnings = [], list(NAME_NOTES)
    sp_dir = kit / "second_pass"
    answered = {}
    names_first = []
    for sh in [s for s in sheets if s["role"] == "first"]:
        ans = check_sheet(sh, set(key), None, errors, warnings)
        p = part_of(ans, parts)
        sh["part"] = p
        if p:
            exp = parts[p]
            missing = sorted(exp - set(ans))
            extra = sorted(set(ans) - exp)
            say(f"    -> part {p}: {len(exp)} points on the list, {len(exp) - len(missing)} answered, {len(missing)} without an answer")
            if missing:
                warnings.append(f"first {sh['name']}: part {p}, {len(missing)} points without an answer "
                                f"(fine if the labeller stopped there): {', '.join(missing[:12])}" + (" …" if len(missing) > 12 else ""))
            if extra:
                warnings.append(f"first {sh['name']}: {len(extra)} answers for points of another part: {', '.join(extra[:8])}")
        answered[("first", sh["name"])] = ans
        names_first.append(sh["name"])
    dup_names = [n for n, c in collections.Counter(names_first).items() if c > 1]
    if dup_names:
        errors.append(f"two first-pass sheets for the same person: {', '.join(dup_names)}")
    dup_parts = [p for p, c in collections.Counter(s.get("part") for s in sheets if s["role"] == "first").items() if p and c > 1]
    if dup_parts:
        warnings.append(f"two sheets look like the same part {', '.join(dup_parts)}: check who got which file")
    for sh in [s for s in sheets if s["role"] == "second"]:
        f = sp_dir / f"second_pass_{sh['name']}.csv"
        exp = {tally.norm_id(r["point_id"]) for r in tally.read(f)} if f.exists() else None
        if exp is None:
            warnings.append(f"second {sh['name']}: no assignment file {f.name} in {sp_dir} (was the first pass run?)")
        answered[("second", sh["name"])] = check_sheet(sh, set(key), exp, errors, warnings)
    errors += coverage_errors(sheets, parts)
    team = [s for s in sheets if s["role"].startswith("team")]
    if team:
        tdesign = team_design()
        valid = set(tdesign) | {f"CAL-{i:02d}" for i in range(1, 100)}
        for sh in team:
            exp = None
            if sh["role"] == "team_second":
                f = sp_dir / f"team_second_{sh['name']}.csv"
                exp = {team_id(r["point_id"]) for r in tally.read(f)} if f.exists() else None
            rows = tally.read(sh["path"]) if sh["path"].exists() else []
            for r in rows:
                r["point_id"] = team_id(r.get("point_id", ""))
            ans = check_sheet(sh, valid, exp, errors, warnings, norm=team_id)
            if sh["role"] == "team_first":
                bad_codes = [r["point_id"] for r in rows if r["point_id"] in valid and any(
                    (r.get(c) or "").strip() and score.norm_code(r.get(c)) not in score.CODES | {"same"} for c in ("class_2025", "class_2018"))]
                if bad_codes:
                    warnings.append(f"team {sh['name']}: {len(bad_codes)} rows with a class code outside {sorted(score.CODES)} "
                                    f"(left out of the forest-mask score): {', '.join(bad_codes[:8])}")
                own = [pid for pid in ans if pid.startswith("P-") and score.assigned_to(pid) not in (None, sh["name"])]
                if own:
                    warnings.append(f"team {sh['name']}: {len(own)} points assigned to someone else: {', '.join(own[:8])}")
            answered[(sh["role"], sh["name"])] = ans
    for w in warnings:
        say("  WARN  " + w)
    for e in errors:
        say("  ERROR " + e)
    if errors and not a.force:
        raise Stop(f"{len(errors)} sheet error(s) above: fix the sheet(s) and run again (or add --force to go on regardless)")
    say(f"  sanity: {len(errors)} errors, {len(warnings)} warnings")

    # 2. tally
    blind_args = [f"{s['name']}={s['path']}" for s in sheets if s["role"] in ("first", "second")]
    have_second = any(s["role"] in ("second", "team_second") for s in sheets)
    if not have_second and not a.final:
        step(2, "First pass: who reads which point a second time")
        if sp_dir.exists():
            for f in list(sp_dir.glob("second_pass_*")) + list(sp_dir.glob("team_second_*")):
                f.unlink()
        run([sys.executable, str(TOOLS / "tally_blind_batch.py"), str(ROOT), str(kit), *blind_args, "--second-pass"])
        if team:
            tby = team_labels([s for s in team if s["role"] == "team_first"])
            people = sorted({s["name"] for s in sheets if s["role"] in ("first", "team_first")})
            team_second_pass(tby, people, kit)
        files = sorted(p for p in sp_dir.glob("*.csv") if sum(1 for _ in tally.read(p)) > 0) if sp_dir.exists() else []
        if files:
            say("\nGive each person their files (CSV + KML of the same name), from " + str(sp_dir) + ":")
            for f in files:
                say(f"  {f.name}: {sum(1 for _ in tally.read(f))} points")
            if a.dir:
                raise Stop(f"second readings are needed. Give each person their files above; when they are back, put them in "
                           f"the same folder ({a.dir}) and run the same command again. To score now with single labels, add --final.")
            raise Stop("second readings are needed. When they are back, run the same command with "
                       "--second name=path ... (and --team-second ...). To score now with single labels, add --final.")
        say("  no point needs a second reading: going on to the final tally")

    step(2, "Final tally" + (" (--final: 'yes' without a second reading count as single labels)" if a.final else ""))
    missing = []
    for role, prefix in (("second", "second_pass_"), ("team_second", "team_second_")):
        for f in sorted(sp_dir.glob(prefix + "*.csv")) if sp_dir.exists() else []:
            who = f.stem[len(prefix):]
            exp = {(tally.norm_id if role == "second" else team_id)(r["point_id"]) for r in tally.read(f)}
            got = set(answered.get((role, who), {}))
            lack = sorted(exp - got)
            if lack:
                missing.append(f"{who}: {len(lack)} of {len(exp)} points of {f.name} have no answer ({', '.join(lack[:10])})")
    for m in missing:
        say("  MISSING second reading  " + m)
    if missing and not a.final:
        raise Stop("second readings are missing (above). Get them, or add --final to count those 'yes' as single labels.")
    run([sys.executable, str(TOOLS / "tally_blind_batch.py"), str(ROOT), str(kit), *blind_args])

    # 3. files in place
    step(3, "Files where the scorer, the app and the reports read them")
    un = kit / "unblinded"
    placed = []
    inc = ROOT / "labels" / "incoming"
    inc.mkdir(parents=True, exist_ok=True)
    for name, dest in (("labels_people_recheck.csv", inc), ("labels_people_s8.csv", inc),
                       ("product_points.csv", ROOT / "results"), ("all_person_labels.csv", ROOT / "results"),
                       ("people_agreement.csv", ROOT / "results")):
        src = un / name
        if not src.exists():
            raise Stop(f"the tally did not write {src}")
        shutil.copyfile(src, dest / name)
        placed.append(dest / name)
    shutil.copyfile(kit / "batch_key.csv", ROOT / "labels" / "blind_batch" / "batch_key.csv")
    placed.append(ROOT / "labels" / "blind_batch" / "batch_key.csv")
    raw = ROOT / "labels" / "people_raw"
    raw.mkdir(exist_ok=True)
    for s in sheets:
        dest = raw / f"{s['role']}_{s['name']}{s['path'].suffix.lower() or '.csv'}"
        shutil.copyfile(s["path"], dest)
        placed.append(dest)
    if team:
        tby = team_labels([s for s in team if s["role"] == "team_first"] + [s for s in team if s["role"] == "team_second"])
        placed += write_team_files(tby, {s["name"] for s in team if s["role"] == "team_first"})
        single = sum(1 for labs in tby.values() if len(labs) == 1 and labs[0][1] == "yes")
        say(f"  team points: {len(tby)}; 'yes' with a single label: {single}")
    for p in placed:
        say(f"  {rel(p)}")

    # 4. score
    step(4, "python -m archa.cli score (frozen map values, no Earth Engine)")
    out = run([sys.executable, "-m", "archa.cli", "score"], env={"PYTHONPATH": str(ROOT / "pipeline")}, show=False)
    for ln in out.splitlines():
        if not ln.startswith("limit:"):
            say("  " + ln)
    limits = [ln for ln in out.splitlines() if ln.startswith("limit:")]
    say(f"  --- {len(limits)} limit lines (read every one) ---")
    for ln in limits:
        say("  " + ln)

    # 5. headline and report
    step(5, "tools/headline.py and tools/accuracy_report.py")
    run([sys.executable, str(TOOLS / "headline.py")])
    run([sys.executable, str(TOOLS / "accuracy_report.py")])

    # 6. tests
    step(6, "Tests")
    if a.no_tests:
        say("  skipped (--no-tests)")
    else:
        out = run([sys.executable, "-m", "pytest", "tests", "-q", "-p", "no:cacheprovider"], show=False)
        say("  " + out.strip().splitlines()[-1])

    # 7. cross-check, numbers, git
    step(7, "Cross-check, the numbers, the commands to commit")
    H = json.loads((ROOT / "results" / "headline.json").read_text(encoding="utf-8"))
    V = json.loads((ROOT / "results" / "validation.json").read_text(encoding="utf-8"))
    report = (ROOT / "docs" / "ACCURACY_REPORT.md").read_text(encoding="utf-8")
    pp = list(csv.DictReader(open(ROOT / "results" / "product_points.csv", encoding="utf-8")))
    v3 = next(r for r in V["loss"] if r["version"] == "v3")
    k_t = sum(r["person"] == "yes" for r in pp)
    n_t = k_t + sum(r["person"] == "no" for r in pp)
    hp = (H.get("human_v3_precision") or {}).get("value") or {}
    problems = []
    src = v3["precision"].get("labels") or {}
    if src.get("ai"):
        problems.append(f"the scorer still counts {src['ai']} AI-read labels inside the map (points without a person label: "
                        + ", ".join(r["point_id"] for r in pp if not r["person"]) + "); the deck and README show the "
                        "people-only k of n as 'preliminary'. Get those points labelled and run again.")
    checks = [("tally (product_points.csv)", k_t, n_t),
              ("scorer (validation.json v3)", v3["precision"].get("k") if not src.get("ai") else None,
               v3["precision"].get("n") if not src.get("ai") else None),
              ("headline.json human_v3_precision", hp.get("k"), hp.get("n"))]
    for what, k, n in checks:
        say(f"  {what:36s} k = {k}, n = {n}")
    kn = {(k, n) for _, k, n in checks if k is not None}
    if len(kn) > 1:
        problems.append("k / n differ between " + ", ".join(w for w, k, n in checks if k is not None))
    if hp and f"| {hp['k']} of {hp['n']} |" not in report and not src.get("ai"):
        problems.append("docs/ACCURACY_REPORT.md does not show the v3 precision as "
                        f"'{hp['k']} of {hp['n']}'")
    counts = (H.get("human_v3_counts") or {}).get("value") or {}
    if counts and not src.get("ai") and (counts["confirmed_loss"], counts["false_alarm"]) != (v3["counts"]["correct"], v3["counts"]["false_alarms"]):
        problems.append("headline counts differ from validation.json v3 counts")
    say("")
    say("  THE NUMBERS (results/headline.json; every one from people's labels):")
    for i, key in enumerate(("human_v3_precision", "human_v3_counts", "human_v3_recall", "forest_mask_person", "ai_tier_person"), 1):
        say(f"  {i}. {key}: {(H.get(key) or {}).get('text', 'missing')}")
    for key in ("human_v3_f1", "ai_tier_low_person", "false_alarm_example", "draw_area_counts"):
        say(f"     {key}: {(H.get(key) or {}).get('text', 'missing')}")
    if (H.get("false_alarm_example") or {}).get("value") and H["false_alarm_example"]["value"]["id"] != "BOS-2022-0004":
        say(f"  NOTE the false-alarm site is {H['false_alarm_example']['value']['id']}, not BOS-2022-0004 of the storyboard: "
            "change the url of step 'false-alarm' in TEAM/pitch/video/storyboard.json before the recording")
    deck_check_draw(a)

    # 8. deck
    step(8, "Pitch deck")
    deck_html = None
    if a.no_deck:
        say("  skipped (--no-deck)")
    elif not a.deck_build.exists():
        say(f"  {a.deck_build} not found: skipped")
    else:
        cmd = ["node", "--experimental-websocket", str(a.deck_build), "--results", str(ROOT / "results")]
        if a.deck_out:
            cmd += ["--out", str(a.deck_out)]
        if a.deck_html_only:
            cmd.append("--no-chrome")
        try:
            out = run(cmd, cwd=a.deck_build.parent, show=False)
        except Stop as e:
            if a.deck_html_only:
                raise
            # Chrome (PDF, screenshots) can hang or find its port taken; the HTML deck and the numbers do not need it
            say(f"  the full deck build failed ({e}); building the HTML deck only (no PDF): re-run build.mjs later for the PDF")
            out = run(cmd + ["--no-chrome"], cwd=a.deck_build.parent, show=False)
        lines = out.splitlines()
        for ln in lines:
            if ln.startswith(("data:", "deck:", "pdf:", "placeholders", "UNFILLED", "OVERFLOW", "WARNING", "draw step")):
                say("  " + ln)
        miss = [ln for ln in lines if ln.startswith("data:") and "MISSING" in ln]
        if miss:
            problems.append("the deck still lacks data fields: " + "; ".join(m[6:] for m in miss))
        deck_html = next((ln.split("deck: ", 1)[1].rsplit(" (", 1)[0] for ln in lines if ln.startswith("deck: ")), None)
        if deck_html and hp:
            text = re.sub(r"<[^>]+>", "", Path(deck_html).read_text(encoding="utf-8"))
            m = (re.search(r"[Pp]eople checked (\d+) random points inside it blind: (\d+) are real", text)
                 or re.search(r"[Pp]eople checked (\d+) of (\d+)", text))
            if not m:
                problems.append("the deck's claim sentence with people's k and n was not found")
            else:
                got = (int(m.group(2)), int(m.group(1))) if "random points" in m.group(0) else (int(m.group(1)), int(m.group(2)))
                say(f"  deck says: {m.group(0)}")
                if got != (hp["k"], hp["n"]):
                    problems.append(f"the deck's claim has k, n = {got}, headline has {hp['k']}, {hp['n']}")

    say("")
    if problems:
        for p in problems:
            say("  PROBLEM " + p)
        raise Stop(f"{len(problems)} problem(s) above; do not commit until they are understood")
    files = ["results/validation.json", "results/validation_points.csv", "results/headline.json",
             "results/product_points.csv", "results/all_person_labels.csv", "results/people_agreement.csv", "README.md",
             "docs/ACCURACY_REPORT.md",
             "labels/incoming/labels_people_recheck.csv", "labels/incoming/labels_people_s8.csv",
             "labels/incoming/labels_azamat_cal_1830.csv", "labels/blind_batch/batch_key.csv", "labels/people_raw",
             "notebooks/archa_results.ipynb"]
    files += [rel(p) for p in placed if rel(p).startswith("labels/labels_")]
    say("  All numbers agree. Commit (this script does not):")
    say(f"    cd {ROOT}")
    say("    git add " + " ".join(files))
    say('    git commit -m "Human blind validation: labels of the blind batch' + (" and the team sheets" if team else "")
        + ', scorer, headline, accuracy report"')
    say("    git push origin main")
    say("  then add one line to the end of docs/runs.md (time, command, result) and commit it.")
    if deck_html:
        say(f"  deck: {deck_html}")
    say(f"\nDONE in {time.time() - T0:.0f} s")
    return 0


def deck_check_draw(a):
    """Warns when the storyboard's 'draw' polygon is not the one headline.py counts."""
    sb = a.deck_build.parent / "video" / "storyboard.json"
    if not sb.exists():
        return
    hl = load_tool("headline")
    step_ = next((s for s in json.loads(sb.read_text(encoding="utf-8"))["steps"] if s.get("id") == "draw"), None)
    if not step_:
        return
    m = re.search(r"area=poly:([^&]+)", step_.get("url", ""))
    y = re.search(r"years=(\d{4})-(\d{4})", step_.get("url", ""))
    poly = [tuple(float(x) for x in p.split(",")) for p in m.group(1).split(";")] if m else None
    if poly != [tuple(p) for p in hl.DRAW_AREA["polygon"]] or (y and (int(y.group(1)), int(y.group(2))) != tuple(hl.DRAW_AREA["years"])):
        say("  WARN the storyboard 'draw' polygon or years differ from tools/headline.py DRAW_AREA: draw_area_counts "
            "does not describe the recorded step; copy the polygon into DRAW_AREA")


if __name__ == "__main__":
    sys.exit(main())
