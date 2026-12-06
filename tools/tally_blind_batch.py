"""Unblind the batch, save person labels under the real point ids and report the product precision.

    python tally_blind_batch.py <repo root> <kit out dir> <filled sheet A> [<filled sheet B> ...]

The sheets are the for_labellers/*.csv files (or exports of the same table) with point_id = R-xxx.
A sheet can be given as name=path (imran=sheets/a.csv); the given name then counts for every row (so one person
has one name in the first and the second pass); otherwise the name comes from the `labeler` column or from the
file name. The answer is read as score.norm_loss reads it ('Yes.', 'да', 'нет!'), and the files for `archa score`
always carry the counted value (yes / no / unclear), never the raw cell.
Rule for a point with several person labels (write it down BEFORE anybody labels):
    - 'yes' counts only if every other decided label of the point is 'yes' too; 'yes' against 'no' or
      against 'unclear' makes the point 'unclear';
    - a 'yes' with one label only is counted as 'yes' and reported as "single label";
    - 'no' needs no second label; 'no' with 'unclear' stays 'no'.
The same rule holds inside and outside the map. To get the second labels, run with --second-pass:
it writes, for every labeller, a KML and a sheet (ids R-xxx only) with the points somebody else called 'yes'
plus the same number of somebody else's 'no' points, so that the second reader cannot guess the first answer.
Then run again with all sheets (first and second pass).

Writes (into <kit out dir>/unblinded/):
    labels_people_recheck.csv   S6 and S7 points, real ids, one counting label per point: copy it to
                                <repo>/labels/incoming/ and `archa score` takes it instead of the AI label
    labels_people_s8.csv        the same for the S8 points; copy it to labels/incoming/ only if the S8 strata file
                                was added to score.read_design (see README_KIT.md), otherwise keep it outside
    all_person_labels.csv       every person label of the batch with real ids (S6, S7, S8), for the record;
                                keep it outside labels/incoming/
    people_agreement.csv        one row per point read by two people (the second readings): both answers; the
                                agreement of people with each other in results/headline.json and the report
    product_points.csv          one row per point inside the product: zone, patch, person label, AI label
Prints the tables for docs/runs.md and the README. Only person labels are counted.
"""
import collections
import csv
import io
import json
import math
import random
import re
import sys
from pathlib import Path

from shapely.geometry import Point, shape

YES = {"yes", "y", "да", "ha", "1", "true"}
NO = {"no", "n", "нет", "yo'q", "yoq", "0", "false"}
FIELDS = ["point_id", "class_2025", "class_2018", "sublabel", "crown_cover", "loss_2018_2025", "loss_year", "loss_cause",
          "imagery_source", "imagery_dates", "confidence", "labeler", "comment"]


def read(path):
    """Rows of a sheet saved by any tool or by Excel: UTF-8 / cp1251 / UTF-16, ',' ';' or tab, Excel's 'sep=' line,
    quoted comments with line breaks, blank lines and rows of empty cells."""
    raw = Path(path).read_bytes()
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):  # Excel "Unicode text"
        text = raw.decode("utf-16")
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp1251")
    text = text.lstrip("\r\n")
    if text.lower().startswith("sep="):  # Excel's separator hint is not a header
        text = text.split("\n", 1)[1] if "\n" in text else ""
    head = next((ln for ln in text.splitlines() if ln.strip()), "")
    sep = max(",;\t", key=head.count)
    reader = csv.DictReader(io.StringIO(text), delimiter=sep, restkey="_extra")
    out = []
    for r in reader:
        r.pop("_extra", None)
        row = {(k or "").strip().lower(): (v if isinstance(v, str) else "").strip() for k, v in r.items() if k}
        if any(row.values()):
            out.append(row)
    return out


def norm_id(s):
    """R-7, r-007, 'R 007', Cyrillic letters that look like R or P -> R-007."""
    s = (s or "").strip().upper().replace("Р", "P").replace("Х", "X").replace(" ", "").replace("_", "-")
    s = s.replace("–", "-").replace("—", "-")
    letters = "".join(c for c in s if c.isalpha())
    digits = "".join(c for c in s if c.isdigit())
    return f"{letters}-{int(digits):03d}" if letters and digits else s


def loss(v):
    """The same reading as score.norm_loss: 'Yes.', 'да!', ' нет;' are understood; anything else is 'unclear'."""
    s = (v or "").strip().lower().strip(" .!,;")
    return "yes" if s in YES else "no" if s in NO else "unclear"


def counting_of(answers):
    """The rule of the docstring: 'yes' only if every label is 'yes'; 'no' wins over 'unclear'; None if no label."""
    if not answers:
        return None
    if "yes" in answers:
        return "yes" if all(a == "yes" for a in answers) else "unclear"
    return "no" if "no" in answers else "unclear"


def split_sheet_arg(sheet):
    """'imran=path' -> ('imran', 'path'); 'path' -> (None, 'path')."""
    if "=" in sheet and not Path(sheet).exists():
        name, path = sheet.split("=", 1)
        return name.strip().lower(), path
    return None, sheet


def wilson(k, n, z=1.96):
    if not n:
        return (float("nan"), float("nan"))
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def pct(x):
    return "n/a" if x != x else f"{100 * x:.0f}%"


def main(argv=None):
    argv = sys.argv[1:] if argv is None else list(argv)
    args = [a for a in argv if a != "--second-pass"]
    second_pass = "--second-pass" in argv
    repo, kit, sheets = Path(args[0]), Path(args[1]), args[2:]
    key = {r["r_id"]: r for r in read(kit / "batch_key.csv")}
    out = kit / "unblinded"
    out.mkdir(exist_ok=True)

    # person labels
    by_point = collections.defaultdict(list)  # real id -> [(labeller, answer, row)]
    for sheet in sheets:
        got, unknown, empty = 0, [], 0
        given, sheet = split_sheet_arg(sheet)  # imran=path/to/sheet.csv: the given name wins over the labeler column
        name = given or Path(sheet).stem.lower()
        for r in read(sheet):
            rid = norm_id(r.get("point_id", ""))
            if not rid:
                continue
            if rid not in key:
                unknown.append(rid)
                continue
            if not r.get("loss_2018_2025", ""):
                empty += 1
                continue
            who = "".join(c for c in (given or r.get("labeler") or name).strip().lower() if c.isalnum() or c == "_") or "person"
            if any(w == who for w, _, _ in by_point[key[rid]["point_id"]]):
                continue  # the first label of a person for a point stays
            by_point[key[rid]["point_id"]].append((who, loss(r["loss_2018_2025"]), {**r, "point_id": key[rid]["point_id"], "labeler": who,
                                                                                     "comment": (r.get("comment", "") + f" [batch id {rid}]").strip()}))
            got += 1
        print(f"{sheet}: {got} labelled rows, {empty} rows without an answer (not counted), unknown ids: {unknown or 'none'}")
    if not by_point:
        print("no labels")
        return

    def counting(pid):
        return counting_of([ans for _, ans, _ in by_point.get(pid, [])])

    if second_pass:
        sp = kit / "second_pass"
        sp.mkdir(exist_ok=True)
        people = sorted({who for labs in by_point.values() for who, _, _ in labs})
        rid_of = {r["point_id"]: r["r_id"] for r in key.values()}
        todo = {who: [] for who in people}
        rng = random.Random(7)
        for want in ("yes", "no"):
            pool = sorted(pid for pid, labs in by_point.items() if len(labs) == 1 and labs[0][1] == want)
            if want == "no":
                rng.shuffle(pool)
                pool = pool[: max(3, sum(len(v) for v in todo.values()))]
            for pid in pool:
                others = [w for w in people if w != by_point[pid][0][0]]
                if others:
                    todo[min(others, key=lambda w: len(todo[w]))].append(pid)
        for who, pids in todo.items():
            rng.shuffle(pids)
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from make_blind_batch import kml  # the same placemarks, with the outline of the 30 m block

            pts = [(rid_of[p], float(key[rid_of[p]]["lon"]), float(key[rid_of[p]]["lat"])) for p in pids]
            (sp / f"second_pass_{who}.kml").write_text(kml("Archa points, second reading", pts), encoding="utf-8")
            with open(sp / f"second_pass_{who}.csv", "w", encoding="utf-8-sig", newline="") as fh:
                w = csv.DictWriter(fh, fieldnames=FIELDS)
                w.writeheader()
                for p in pids:
                    w.writerow({"point_id": rid_of[p], "labeler": who})
            print(f"second reading for {who}: {len(pids)} points -> {sp / ('second_pass_' + who + '.kml')}")
        return

    # save under real ids
    real = {r["point_id"]: r for r in key.values()}

    def counting_row(pid):
        labs = by_point[pid]
        row = dict(next((row for _, ans, row in labs if ans == counting(pid)), labs[0][2]))
        if len(labs) > 1:
            row["comment"] = (row.get("comment", "") + " [labels: " + ", ".join(f"{w}={a}" for w, a, _ in labs) + f"; counted as {counting(pid)}]").strip()
        # always the value the tally counted, so that `archa score` cannot read a raw cell differently
        row["loss_2018_2025"] = counting(pid)
        return row

    def save(name, recs, extra=()):
        # LF line endings: the repository's .gitattributes says eol=lf, so a CRLF copy would look modified in git
        with open(out / name, "w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=list(extra) + FIELDS, extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows(sorted(recs, key=lambda r: r["point_id"]))

    # one counting label per S6 / S7 point: the file `archa score` reads from labels/incoming/
    save("labels_people_recheck.csv", [counting_row(pid) for pid in by_point if real[pid]["sample"] != "S8"])
    # the same for the S8 points: goes to labels/incoming/ only if the S8 file was added to score.read_design
    save("labels_people_s8.csv", [counting_row(pid) for pid in by_point if real[pid]["sample"] == "S8"])
    # every person label of the batch, for the record
    save("all_person_labels.csv", [{**row, "sample": real[pid]["sample"], "group": real[pid]["group"], "counted_as": counting(pid)}
                                   for pid, labs in by_point.items() for _, _, row in labs], extra=("sample", "group", "counted_as"))
    # every point read by two people (the second readings), first and second answer: results/people_agreement.csv
    with open(out / "people_agreement.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["point_id", "sample", "group", "first_labeller", "first", "second_labeller",
                                           "second", "agree"], lineterminator="\n")
        w.writeheader()
        for pid in sorted(by_point):
            labs = by_point[pid]
            if len(labs) >= 2:
                (w1, a1, _), (w2, a2, _) = labs[0], labs[1]
                w.writerow({"point_id": pid, "sample": real[pid]["sample"], "group": real[pid]["group"], "first_labeller": w1,
                            "first": a1, "second_labeller": w2, "second": a2, "agree": int(a1 == a2)})

    # AI labels and patches
    ai = {}
    for f in ("labels_claude_blind.csv", "labels_claude_blind_v3.csv"):
        for r in read(repo / "labels" / f):
            ai[r["point_id"].upper()] = loss(r.get("loss_2018_2025"))
    feats = json.loads((repo / "results" / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    geoms = [(shape(f["geometry"]).buffer(1e-6), f["properties"]) for f in feats]

    def patch_of(lon, lat):
        p = Point(float(lon), float(lat))
        for g, props in geoms:
            if g.contains(p):
                return props
        return {}

    sizes = {r["district"]: float(r["v3_pixels"]) for r in read(repo / "labels" / "mask_sizes.csv")}
    n_tz = float(read(kit / "validation_loss_v3_tz_strata.csv")[0]["n_h"])
    zones = {"Bostanlyk, outside the tuning zone": sizes["Bostanlyk"], "Zaamin": sizes["Zaamin"], "Bostanlyk, tuning zone (S8)": n_tz}

    def zone_of(r):
        if r["sample"] == "S8":
            return "Bostanlyk, tuning zone (S8)"
        return "Zaamin" if r["district"] == "Zaamin" else "Bostanlyk, outside the tuning zone"

    product = [r for r in key.values() if r["group"] in ("in_v3", "s8")]
    table = []
    for r in product:
        props = patch_of(r["lon"], r["lat"])
        table.append({"point_id": r["point_id"], "sample": r["sample"], "zone": zone_of(r), "patch": props.get("id", ""), "patch_ha": props.get("area", ""),
                      "cause_detail": props.get("cause_detail") or props.get("presumed_cause", ""), "priority": props.get("priority_level", ""),
                      "year": props.get("year", ""), "person": counting(r["point_id"]) or "", "ai": ai.get(r["point_id"], "")})
    with open(out / "product_points.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(table[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(sorted(table, key=lambda t: t["point_id"]))

    total = sum(zones.values())
    print("\nPRODUCT MAP (v3), person labels only")
    cells = {}
    for zone, n_h in zones.items():
        rows_ = [t for t in table if t["zone"] == zone]
        yes, no = sum(t["person"] == "yes" for t in rows_), sum(t["person"] == "no" for t in rows_)
        unc, miss = sum(t["person"] == "unclear" for t in rows_), sum(t["person"] == "" for t in rows_)
        lo, hi = wilson(yes, yes + no)
        cells[zone] = (yes, no, unc, miss, n_h)
        share = "no decided label" if not yes + no else f"{yes} of {yes + no} = {pct(yes / (yes + no))} (95% Wilson {pct(lo)}-{pct(hi)})"
        print(f"  {zone}: {n_h / 100:.1f} ha, {n_h / total:.0%} of the map; {len(rows_)} points: real loss {share}; unclear {unc}; not labelled {miss}")
        if miss:
            print("    NOTE: a partly labelled random sample is a random sample only if the points were labelled in the order of the list.")
    prod_ids = {r["point_id"] for r in product}
    yes_ids = [pid for pid in prod_ids if counting(pid) == "yes"]
    print(f"  'yes' inside the map: {sum(len(by_point[p]) >= 2 for p in yes_ids)} confirmed by two people, {sum(len(by_point[p]) == 1 for p in yes_ids)} with a single label; "
          f"people disagreed on {sum(1 for p in prod_ids if len({a for _, a, _ in by_point.get(p, [])} & {'yes', 'no'}) == 2)} points (counted as unclear)")
    used = {z: c for z, c in cells.items() if c[0] + c[1]}
    if used:
        def comb(get):
            return sum(c[4] * get(c) for c in used.values()) / sum(c[4] for c in used.values())
        point = comb(lambda c: c[0] / (c[0] + c[1]))
        worst = comb(lambda c: c[0] / (c[0] + c[1] + c[2]))
        best = comb(lambda c: (c[0] + c[2]) / (c[0] + c[1] + c[2]))
        # the interval `archa score` gives a map made of whole cells: Wilson limits of the cells, combined (MOVER)
        cov = sum(c[4] for c in used.values())
        lo2 = hi2 = 0.0
        for yes, no, _, _, n_h in used.values():
            p, (lo, hi) = yes / (yes + no), wilson(yes, yes + no)
            lo2 += (n_h / cov * (p - lo)) ** 2
            hi2 += (n_h / cov * (hi - p)) ** 2
        print(f"  WHOLE MAP, by area ({cov / 100:.1f} of {total / 100:.1f} ha covered by labelled zones): {point:.4f} = {pct(point)} of the mapped area is real loss "
              f"(95% interval {point - math.sqrt(lo2):.4f}-{point + math.sqrt(hi2):.4f}); if every 'unclear' is no loss {worst:.4f}, if every 'unclear' is loss {best:.4f}; "
              f"n = {sum(c[0] + c[1] for c in used.values())} decided points")
        print("  Points of one patch are not independent; the intervals are for the share of area, not for the share of sites.")

    def split(title, groups):
        print(f"\n{title} (exploratory, decided person labels)")
        for name, test in groups:
            sub = [t for t in table if t["person"] in ("yes", "no") and test(t)]
            k = sum(t["person"] == "yes" for t in sub)
            print(f"  {name}: {k} of {len(sub)}" + (f" = {pct(k / len(sub))}" if sub else ""))

    ha = lambda t: float(t["patch_ha"] or 0)
    split("By patch size", [("1 ha or more", lambda t: ha(t) >= 1), ("0.5-1 ha", lambda t: 0.5 <= ha(t) < 1), ("under 0.5 ha", lambda t: ha(t) < 0.5)])
    split("By priority level", [(lv, lambda t, lv=lv: t["priority"] == lv) for lv in ("High", "Medium", "Low")])
    split("By presumed cause", [(c, lambda t, c=c: t["cause_detail"] == c) for c in sorted({t["cause_detail"] for t in table})])
    patches = collections.defaultdict(set)
    for t in table:
        if t["person"] in ("yes", "no"):
            patches[t["patch"]].add(t["person"])
    print(f"\nBy site: {sum(v == {'yes'} for v in patches.values())} patches with only 'yes', {sum(v == {'no'} for v in patches.values())} with only 'no', "
          f"{sum(len(v) == 2 for v in patches.values())} mixed, of {len(patches)} patches with a decided point")

    # controls (v2 only)
    ctrl = [counting(r["point_id"]) for r in key.values() if r["group"] == "control"]
    print(f"\nControls (inside v2 only, {len(ctrl)} points): yes {ctrl.count('yes')}, no {ctrl.count('no')}, unclear {ctrl.count('unclear')}, not labelled {ctrl.count(None)}")

    # person x AI
    pairs = [(counting(pid), ai[pid]) for pid in real if pid in ai and counting(pid)]
    if pairs:
        tab = collections.Counter(pairs)
        print(f"\nPerson (rows) x AI (columns), {len(pairs)} points labelled by both")
        print("             AI yes   AI no   AI unclear")
        for h in ("yes", "no", "unclear"):
            print(f"  {h:8s} {tab[(h, 'yes')]:8d} {tab[(h, 'no')]:7d} {tab[(h, 'unclear')]:12d}")
        both = [(h, a) for h, a in pairs if h != "unclear" and a != "unclear"]
        if both:
            print(f"  where both decided: {sum(h == a for h, a in both)} of {len(both)} agree; AI 'yes' kept by the person "
                  f"{sum(h == 'yes' for h, a in both if a == 'yes')} of {sum(a == 'yes' for _, a in both)}; AI 'no' kept {sum(h == 'no' for h, a in both if a == 'no')} of {sum(a == 'no' for _, a in both)}")

    # person x person
    double = [(labs[0][1], labs[1][1]) for labs in by_point.values() if len(labs) >= 2]
    if double:
        n = len(double)
        po = sum(a == b for a, b in double) / n
        ca, cb = collections.Counter(a for a, _ in double), collections.Counter(b for _, b in double)
        pe = sum(ca[c] * cb[c] for c in set(ca) | set(cb)) / n / n
        kappa = "undefined (one answer only)" if pe >= 1 else f"{(po - pe) / (1 - pe):.2f}"
        print(f"\nTwo people on the same {n} points: raw agreement {po:.2f}, Cohen's kappa {kappa}; pairs: {dict(collections.Counter(double))}")

    # inter-rater agreement on the shared random points: points in two parts of the batch (split3), first two labels
    # (first-pass sheets come before second readings), chosen by the design, not by anyone's answer like the second readings
    shared = [(labs[0][1], labs[1][1]) for pid, labs in by_point.items()
              if len(set(real[pid].get("split3", "")) & set("ABC")) >= 2 and len(labs) >= 2]
    if shared:
        n = len(shared)
        po = sum(a == b for a, b in shared) / n
        ca, cb = collections.Counter(a for a, _ in shared), collections.Counter(b for _, b in shared)
        pe = sum(ca[c] * cb[c] for c in set(ca) | set(cb)) / n / n
        kappa = "undefined (one answer only)" if pe >= 1 else f"{(po - pe) / (1 - pe):.2f}"
        print(f"Inter-rater agreement on the {n} shared random points (first pass): raw agreement {po:.2f}, Cohen's kappa {kappa}")

    # amendment 9: a 'yes' whose last image with trees is older than June 2018 counts, and how many there are is reported
    def early(pid):
        for _, ans, row in by_point[pid]:
            if ans == "yes":
                m = re.search(r"(\d{4})(?:[-./](\d{1,2}))?", row.get("loss_year") or "")
                return bool(m) and (int(m.group(1)) < 2018 or (int(m.group(1)) == 2018 and bool(m.group(2)) and int(m.group(2)) < 6))
        return False

    yes_pts = [pid for pid in by_point if counting(pid) == "yes"]
    print(f"{sum(early(p) for p in yes_pts)} of {len(yes_pts)} 'yes' points: loss before summer 2018 not excluded by the "
          "reference imagery (amendment 9)")


if __name__ == "__main__":
    main()
