"""The accuracy report, Challenge 4 core deliverable 5: docs/ACCURACY_REPORT.md.

    python tools/accuracy_report.py            (from the repository root; no Earth Engine, no network)

Reads results/validation.json (written by `archa score`), results/stats.json, results/loss_patches.geojson, the
sample designs and label files in labels/, and, if present, results/hansen_comparison.csv,
results/patch_ai_evidence.csv, results/ai_evidence_reference.json, results/dw_crosscheck.json,
results/product_points.csv and results/all_person_labels.csv. Writes docs/ACCURACY_REPORT.md. Re-run it after
`archa score` whenever labels change: every number in the report is recomputed from those files.

Numbers policy (the same as tools/headline.py):
- a precision is shown as validation only when every decided label behind it was made by a person;
- recall, F1, year and cause agreement are shown as validation only when no AI-read label is counted anywhere in
  the loss sample (validation.json label_source.ai == 0);
- the forest / non-forest accuracy is shown only when no AI label sits on a map-independent point;
- a metric whose status is not "measured" carries its status and n;
- a metric with AI-read labels behind it has the status ai_read or partly_ai_read in validation.json (amendment 19);
- the task's 50-point requirement is called met only when precision, recall and F1 of v3 are measured from people's
  labels (amendment 20);
- AI-read labels appear only in the section "AI reviewer (experiment, not validation)".
"""
import csv
import importlib.util
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

_spec = importlib.util.spec_from_file_location("headline", Path(__file__).resolve().parent / "headline.py")
headline = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(headline)

DESIGN_FILES = [
    ("validation_types_strata.csv", "Map-independent sample (forest / non-forest)", "types"),
    ("validation_loss_strata.csv", "Loss sample S1–S5 (our loss, Hansen loss we missed, near-miss, stable woody, other)", "loss"),
    ("validation_loss_extra_strata.csv", "S6: inside v2", "s6"),
    ("validation_loss_v3_strata.csv", "S7: inside v3, outside the tuning box", "s7"),
    ("validation_loss_v3_tz_strata.csv", "S8: inside v3, inside the tuning box", "s8"),
]
GROUP_ORDER = ["types", "loss", "s6", "s7", "s8", "other"]
GROUP_SHORT = {"types": "map-independent", "loss": "S1–S5", "s6": "S6", "s7": "S7", "s8": "S8", "other": "other P-"}
VERSION_NAMES = {"baseline": "Baseline (plain NDVI differencing)", "v2": "v2 (woody-land rule, set aside)",
                 "v3": "v3, the product map", "hansen": "Hansen GFC loss 2019–2025 (tree cover 2000 ≥ 10 %)"}
STATUS = {"measured": "measured", "n_too_small": "n too small", "indicative": "indicative",
          "not_measured": "not measured", None: "not measured",
          "ai_read": "AI-read (experiment, not validation)", "partly_ai_read": "partly AI-read (not validation)"}
DW_THRESHOLD = 0.10  # fixed in tools/dw_trees_drop.py before its values were computed
PENDING_HUMAN = "pending: no decided label by a person yet"
WITHHELD = "withheld: counts AI-read labels (see the AI reviewer section)"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def load(root=ROOT):
    from archa import score

    inp = headline.load(root)  # also points archa.config.LABELS at root/labels
    res, lab = root / "results", root / "labels"
    design = {}
    sizes = []
    for name, title, group in DESIGN_FILES:
        path = lab / name
        rows = score.read_table(path) if path.exists() else []
        for r in rows:
            design[r["point_id"].upper()] = group
        sizes.append({"file": f"labels/{name}", "title": title, "group": group, "points": len(rows),
                      "districts": dict(Counter(r["district"] for r in rows))})
    p_labels, cal_labels = score.read_labels([])
    who = defaultdict(Counter)
    for pid, rows in p_labels.items():
        for r in rows:
            who[(r["labeler"], r["source"])][design.get(pid, "other")] += 1
    for pid, rows in cal_labels.items():
        for r in rows:
            who[(r["labeler"], r["source"])]["cal"] += 1
    ai_on_types = sum(1 for pid, rows in p_labels.items()
                      if design.get(pid) == "types" and any(r["source"] == "ai" for r in rows))
    batch = set()
    for path in sorted((lab / "blind_batch").glob("batch[0-9]_*.csv")):  # the sheets, not batch_key.csv (real ids)
        batch |= {r["point_id"] for r in score.read_table(path) if r.get("point_id", "").upper().startswith("R-")}
    inp.update({
        "design_sizes": sizes, "labellers": {k: dict(v) for k, v in who.items()}, "ai_on_types": ai_on_types,
        "blind_batch_ids": len(batch),
        "ai_evidence": headline.read_csv(res / "patch_ai_evidence.csv"),
        "ai_reference": read_json(res / "ai_evidence_reference.json"),
        "dw": read_json(res / "dw_crosscheck.json"),
        "hansen_by_year": headline.read_csv(res / "hansen_loss_by_year.csv"),
        "hansen_findings": hansen_findings(root / "docs" / "hansen_comparison.md"),
    })
    return inp


# ---------- formatting ----------

def num(x, digits=2):
    return "–" if x is None else f"{x:.{digits}f}"


def interval(m):
    if m.get("lo") is None or m.get("hi") is None:
        return "no interval"
    return f"{m['lo']:.2f}–{m['hi']:.2f}"


def kn(m, unit=""):
    if m.get("k") is None:
        return f"n = {m.get('n', 0)}{unit}"
    return f"{m['k']} of {m['n']}{unit}"


def cells(m, allowed, reason=PENDING_HUMAN):
    """[value, k of n, interval, status] or the reason it is not shown."""
    if not m or m.get("value") is None:
        n = (m or {}).get("n") or 0
        return ["–", f"n = {n}", "–", STATUS["not_measured"]]
    if not allowed:
        return ["–", "–", "–", reason]
    return [num(m["value"]), kn(m), interval(m), STATUS.get(m.get("status"), m.get("status"))]


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return out


def precision_allowed(m):
    src = (m or {}).get("labels") or {}
    return src.get("person", 0) > 0 and not src.get("ai")


def precision_reason(m):
    src = (m or {}).get("labels") or {}
    if src.get("ai"):
        return f"withheld: {src['ai']} of {sum(src.values())} decided labels are AI-read (see the AI reviewer section)"
    return PENDING_HUMAN


# ---------- sections ----------

def design_section(inp):
    v = inp["validation"]
    sizes = {s["group"]: s for s in inp["design_sizes"]}
    total = sum(s["points"] for s in inp["design_sizes"])
    lp = inp["label_points"]
    L = ["## 1. Design in ten lines", ""]
    L += [
        f"1. **Reference.** A label read by eye on high-resolution image history (Esri World Imagery Wayback, Google Earth Pro), "
        "blind: no map, Hansen or NDVI layer open. Each label stores its image dates (`labels/`).",
        f"2. **Map-independent sample:** {sizes['types']['points']} points stratified by WorldCover class × elevation band "
        f"(`labels/validation_types_strata.csv`); it scores the forest / non-forest masks.",
        f"3. **Loss sample:** {sizes['loss']['points']} points in five strata (our loss, Hansen loss we missed, near-miss, "
        "stable woody, other; `labels/validation_loss_strata.csv`); it gives recall.",
        f"4. **Inside the maps:** S6 {sizes['s6']['points']} points in v2, S7 {sizes['s7']['points']} points in v3 outside the "
        f"tuning box, S8 {sizes['s8']['points']} points in v3 inside the tuning box (Chimgan–Beldersay–Charvak). "
        f"{total} design points in all.",
        f"5. **Blind batch for people:** the points inside v3 and the S6 controls, under neutral ids ({inp['blind_batch_ids']} ids in "
        "`labels/blind_batch/`); the unblinding key's SHA-256 was published in `docs/runs.md` before labelling.",
        "6. **Estimators:** Stehman (2014) stratified precision, recall and F1; precision of maps made of whole cells with "
        "combined Wilson limits, otherwise a stratified bootstrap (1,000 replicates, seed 42); raw counts always shown.",
        "7. **Unclear** labels are left out of the estimates; every precision also carries its worst and best case "
        "(all unclear points inside the map = no / = yes).",
        "8. **Who labels:** the team members label the P- points assigned to them and the blind batch; the AI labeller "
        "(Claude, blind, Esri Wayback chips) labelled the points counted in the table below. A person's label replaces the "
        "AI label, and every person's \"yes\" gets a blind second reading (`docs/scoring_plan.md`, amendments 7, 8, 13).",
        f"9. **Labels in the repository now:** {lp['person']} P- points with a person label, {lp['ai']} with an AI label, "
        f"{lp['person_calibration']} calibration points labelled by a person; "
        f"{v.get('label_source', {}).get('person', 0)} person and {v.get('label_source', {}).get('ai', 0)} AI labels "
        "are counted in the loss scores.",
        "10. **Pre-registration:** every rule (maps, strata, counting, amendments 1–20) was committed before any person's "
        "label on a sample point was read. The counting rules came after the AI labels and a person's 20 calibration labels "
        "had been read, as the header of each amendment block in `docs/scoring_plan.md` says; the commit times are the "
        "record (`git log`, `docs/scoring_plan.md`).",
        "",
        "Sample sizes by design file:",
        "",
    ]
    L += table(["Sample", "File", "Points", "By district"],
               [[s["title"], f"`{s['file']}`", s["points"],
                 ", ".join(f"{d} {n}" for d, n in sorted(s["districts"].items())) or "–"] for s in inp["design_sizes"]])
    L += ["", "Who labelled what (rows in `labels/labels_*.csv` and `labels/incoming/*.csv`, one per labeller and point):", ""]
    rows = []
    for (who, src), c in sorted(inp["labellers"].items(), key=lambda kv: (kv[0][1] != "person", kv[0][0])):
        rows.append([who, "person" if src == "person" else "AI"]
                    + [c.get(g, 0) for g in GROUP_ORDER] + [c.get("cal", 0)])
    if not rows:
        rows.append(["(none yet)", "–"] + [0] * (len(GROUP_ORDER) + 1))
    L += table(["Labeller", "Source"] + [GROUP_SHORT[g] for g in GROUP_ORDER] + ["CAL-"], rows)
    L += ["", "Assigned but not yet in the repository (from `results/validation.json` limitations): "
          + ("; ".join(x for x in v.get("limitations", []) if x.startswith("No person label yet")) or "none") + "."]
    return L


def results_section(inp, out_headline):
    v = inp["validation"]
    ls = v.get("label_source", {})
    global_human = ls.get("person", 0) > 0 and not ls.get("ai")
    L = ["## 2. Results", ""]

    L += ["### 2.1 Loss maps: precision, recall, F1", ""]
    rows = []
    for r in v["loss"]:
        name = VERSION_NAMES.get(r["version"], r["version"])
        p = cells(r["precision"], precision_allowed(r["precision"]), precision_reason(r["precision"]))
        # recall and F1 only as measured values (amendments 1 and 20); the reason follows the metric's own status first
        rec_ok = global_human and headline.recall_measured(r)
        rs = r["recall"].get("status")
        why = (WITHHELD if rs in ("ai_read", "partly_ai_read") or (rs == "measured" and not global_human) else
               "not measured (amendments 1 and 20: at least 10 loss points found outside the map and a floor of at least "
               "half the estimate)")
        rec = cells(r["recall"], rec_ok, why)
        f1 = cells(r["f1"], rec_ok, why)
        rows.append([name, "Precision"] + p)
        rows.append(["", "Recall"] + rec)
        rows.append(["", "F1"] + f1)
    L += table(["Map", "Metric", "Value", "k of n", "95 % interval", "Status"], rows)
    L += ["", "k of n: for precision, decided points inside the map that are real loss; for recall, reference-loss points "
          "found by the map. Values are area-weighted (Stehman), so they can differ from k / n. In `results/validation.json` "
          "a number with AI-read labels behind it has the status `ai_read` or `partly_ai_read` (amendment 19) and is withheld "
          "here; recall and F1 that do not meet amendment 1 have the status `not_measured` (amendment 20). Frames "
          "(amendment 18): the precision of v3 covers the whole map, three cells including the tuning box plus 500 m "
          "(sample S8, drawn inside v3 only); the baseline, v2 and Hansen, and every recall and F1, are estimated outside "
          "the box. Compare them with v3's precision outside the box (below) or with the district rows of section 2.4."]
    v3r = next(r for r in v["loss"] if r["version"] == "v3")
    ob = v3r["precision"].get("outside_box")
    if ob and ob.get("value") is not None:
        L += ["", "v3 outside the tuning box plus 500 m (the frame of the baseline, v2 and Hansen rows): "
              + (" | ".join(cells(ob, True)) if precision_allowed(ob) else precision_reason(ob)) + "."]
    if not (global_human and headline.recall_measured(next(r for r in v["loss"] if r["version"] == "v3"))):
        L += ["", headline.RECALL_RULE.replace("the agreement with Hansen below", "the agreement with Hansen in section 3")
          .replace('(section "What it catches and what it misses")', "(README, \"What it catches and what it misses\")")]

    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    if precision_allowed(v3["precision"]):
        pm = v3["precision"]
        # counts from people's rows only (results/validation_points.csv), so an AI label left on an unanswered point
        # is never counted here; worst / best only when every unclear point inside the map is a person's
        prow = headline.person_rows(inp)
        cat_in = Counter(r["v3_category"] for r in prow if r.get("v3") == "1")
        cat_out = Counter(r["v3_category"] for r in prow if r.get("v3") == "0")
        ai_unclear = (pm.get("unclear_labels") or {}).get("ai", 0)
        bounds = (f"Worst / best case for the unclear points inside v3: {num(pm.get('worst'))} / {num(pm.get('best'))}. "
                  if not ai_unclear else
                  f"Worst / best case withheld: {ai_unclear} unclear point(s) inside v3 still carry only the AI's label. ")
        L += ["", bounds + f"Counts from people's labels: {cat_in['correct']} confirmed loss, {cat_in['false alarm']} false "
              f"alarms, {cat_in['unclear']} unclear inside v3; {cat_out['miss']} missed loss, {cat_out['correct negative']} "
              "correct no-loss outside v3."]
    if "v3_precision_human" in out_headline:
        L += ["", f"**Product map, checked by people:** {out_headline['v3_precision_human']['text']} "
              f"(source: {out_headline['v3_precision_human']['source']})."]
        five = [(k[len('v3_points_'):].replace('_', ' '), x['value']) for k, x in out_headline.items() if k.startswith("v3_points_")]
        if five:
            L += [""] + table([k for k, _ in five], [[x for _, x in five]])
    lp = inp["label_points"]
    req = out_headline.get("requirement_50", {}).get("text") or headline.requirement_text(lp["person"], 0, False, False)
    L += ["", f"**≥ 50 manual points.** Points with a label by a person in `labels/`: {lp['person']} sample points "
          f"and {lp['person_calibration']} calibration points. {req} (The same line as in the README numbers block, "
          "`results/headline.json` requirement_50; amendment 20.)"
          " <!-- UPDATE: regenerate with python tools/accuracy_report.py after the labels are committed -->"]
    pag = headline.people_agreement(inp.get("people_agreement"))
    if pag:
        L += ["", f"**People's agreement.** {headline.people_agreement_text(pag)} (`results/people_agreement.csv`)."]

    L += ["", "### 2.2 Forest / non-forest masks (map-independent sample)", ""]
    allowed = inp["ai_on_types"] == 0
    rows = []
    for r in v.get("forest_mask", []):
        rows.append([r["product"], "User's accuracy (precision)"] + cells(r["ua"], allowed, WITHHELD))
        rows.append(["", "Producer's accuracy (recall)"] + cells(r["pa"], allowed, WITHHELD))
        rows.append(["", "F1"] + cells(r["f1"], allowed, WITHHELD))
    L += table(["Product", "Metric", "Value", "k of n", "95 % interval", "Status"], rows)
    L += ["", f"Decided map-independent points: {v.get('n_types_points', 0)}. AI labels on map-independent points: "
          f"{inp['ai_on_types']} (they would withhold this table)."]
    sparse = [r for r in v.get("sparse_canopy", []) if r["missed_share"].get("value") is not None]
    L += ["", "Sparse juniper (share of juniper points that a product does not map as trees):"]
    if sparse:
        L += [""] + table(["Product", "District", "Missed share", "k of n", "95 % interval", "Status"],
                          [[r["product"], r["district"]] + cells(r["missed_share"], allowed, WITHHELD) for r in sparse])
    else:
        L += ["not measured yet (no decided juniper point)."]

    L += ["", "### 2.3 Year and cause agreement", ""]
    rows = []
    for key, what in (("year_agreement", "Mapped year window contains the labelled year"),
                      ("cause_agreement", "Presumed cause equals the labelled cause")):
        m = v.get(key) or {}
        own = m.get("labels")  # amendment 19: the labels behind this number; older files: the whole loss sample
        ok = (own.get("person", 0) > 0 and not own.get("ai")) if own is not None else global_human
        rows.append([what] + cells(v.get(key), ok, WITHHELD))
    L += table(["Check", "Value", "k of n", "95 % interval", "Status"], rows)
    L += ["", "Year agreement uses only loss points whose reference window is at most three calendar years (amendment 6)."]

    L += ["", "### 2.4 By district and zone", ""]
    rows = []
    for r in v.get("loss_by_district", []):
        p = cells(r["precision"], precision_allowed(r["precision"]), precision_reason(r["precision"]))
        c = r["counts"]
        counts = (f"{c.get('correct', 0)} / {c.get('false_alarms', 0)} / {c.get('uncertain', 0)}"
                  if precision_allowed(r["precision"]) else "–")
        rows.append([r["district"], VERSION_NAMES.get(r["version"], r["version"])] + p + [counts])
    L += table(["District / zone", "Map", "Precision", "k of n", "95 % interval", "Status", "loss / false alarm / unclear"], rows)
    tz = "" if any(r["district"] == "Bostanlyk TZ" for r in v.get("loss_by_district", [])) else         " It appears in this table once people have labelled S8."
    L += ["", "\"Bostanlyk TZ\" is the tuning box plus 500 m (sample S8, drawn inside v3 only, so only v3 has a row there and "
          "it has no recall or F1; the baseline, v2 and Hansen rows are estimated outside the box, amendment 18)." + tz
          + " Pixels of v3 per cell (`results/validation.json` sizes): "
          + ", ".join(f"{k.replace(' S1 v3', '')} {n:,}" for k, n in v.get("sizes", {}).items() if k.endswith("S1 v3")) + "."]
    return L


def hansen_summary(rows, by_year, findings):
    """The Earth Engine comparison (results/hansen_comparison.csv, docs/hansen_comparison.md): main rows, a computed
    summary line, and the findings of the source page verbatim, caveats included."""
    main = [r for r in rows if r["hansen_years"].replace("–", "-") == "2019-2024"]
    pc = lambda x: f"{100 * float(x):.2f} %" if 0 < float(x) < 0.01 else f"{100 * float(x):.1f} %"
    L = ["Area comparison on the 10 m grid of the Archa assets, Hansen GFC v1.13 loss 2019–2024 (`results/hansen_comparison.csv`, "
         "method and all variants in `docs/hansen_comparison.md`):", ""]
    L += table(["District", "Hansen tree cover 2000", "Hansen loss (ha)", "Our map", "Our loss (ha)", "Overlap (ha)",
                "Overlap / Hansen", "Overlap / ours"],
               [[r["district"], f"≥ {r['hansen_treecover2000_min']} %", r["hansen_loss_ha"], r["our_map"], r["our_loss_ha"],
                 r["overlap_ha"], pc(r["overlap_share_of_hansen"]), pc(r["overlap_share_of_ours"])] for r in main])
    both = next((r for r in main if r["district"] == "Both" and r["our_map"] == "v3" and r["hansen_treecover2000_min"] == "10"), None)
    zaa = next((r for r in main if r["district"] == "Zaamin" and r["our_map"] == "v3" and r["hansen_treecover2000_min"] == "10"), None)
    if both:
        years = sorted({r["hansen_year"] for r in by_year or [] if r["hansen_treecover2000_min"] == "10"
                        and int(r["hansen_year"]) <= 2024 and float(r["overlap_v3_ha"]) > 0})
        L += ["", f"In one line: Hansen 2019–2024 at tree cover ≥ 10 % maps {float(both['hansen_loss_ha']):.2f} ha in both districts; "
              f"{float(both['overlap_ha']):.2f} ha ({pc(both['overlap_share_of_hansen'])}) of it lies inside v3"
              + (f", all of it with Hansen year {', '.join(years)}" if years else "")
              + (f"; Zaamin overlap {float(zaa['overlap_ha']):.2f} ha" if zaa else "") + "."]
    ag = headline.hansen_agreement(rows)
    if ag:
        L += ["", "Agreement in the task's terms, by area, with Hansen as the reference "
              "(" + ag["formula"] + "). Hansen is not ground truth: it is 30 m Landsat stand-replacing loss, and its tree "
              "cover 2000 is one of v3's tree priors, so this is agreement between two maps, not accuracy:", ""]
        L += table(["District", "Overlap (ha)", "Ours (ha)", "Hansen (ha)", "Precision-like", "Recall-like", "F1-like"],
                   [[d.capitalize() if d != "both" else "Both", f"{x['overlap_ha']:.2f}", f"{x['ours_ha']:.2f}", f"{x['hansen_ha']:.2f}"]
                    + ["–" if x[k] is None else f"{100 * x[k]:.1f} %" for k in ("precision_like", "recall_like", "f1_like")]
                    for d, x in ((d, ag[d]) for d in ("both", "bostanlyk", "zaamin"))])
    if findings:
        L += ["", "Findings and caveats, as written with the comparison (`docs/hansen_comparison.md`):", ""] + findings
    return L


def hansen_findings(path):
    """The bullet list under '## Findings' of docs/hansen_comparison.md, verbatim."""
    if not path.exists():
        return None
    text = path.read_text(encoding="utf-8")
    if "## Findings" not in text:
        return None
    part = text.split("## Findings", 1)[1].split("\n## ", 1)[0]
    return [ln for ln in part.strip("\n").splitlines()]


def hansen_section(inp):
    L = ["## 3. Comparison with Hansen Global Forest Change", ""]
    rows = inp["hansen"]
    if rows and "overlap_share_of_hansen" in rows[0]:
        L += hansen_summary(rows, inp.get("hansen_by_year"), inp.get("hansen_findings"))
    elif rows:
        cols = list(rows[0].keys())
        L += [f"`results/hansen_comparison.csv` ({len(rows)} rows):", ""]
        L += table(cols, [[r.get(c, "") for c in cols] for r in rows[:40]])
        if len(rows) > 40:
            L += ["", f"First 40 of {len(rows)} rows; the full table is in the file."]
    else:
        L += ["- Area comparison per district and year with Hansen GFC v1.13 (`results/hansen_comparison.csv`): **pending**; "
              "it needs an Earth Engine export. <!-- UPDATE: re-run python tools/accuracy_report.py when "
              "results/hansen_comparison.csv is committed -->"]
    feats = inp["features"]
    total = sum(f["properties"]["area"] for f in feats)
    touched = [f["properties"] for f in feats if (f["properties"].get("hansen_overlap") or 0) > 0]
    overlap_ha = sum(p["area"] * p["hansen_overlap"] for p in touched)
    same_year = sum(1 for p in touched if p.get("hansen_year") is not None and int(p["hansen_year"]) == int(p["year"]))
    with_year = sum(1 for p in touched if p.get("hansen_year") is not None)
    L += ["", "**Map-to-map overlap per patch** (from `results/loss_patches.geojson`: `hansen_overlap` = share of the patch's "
          "pixels that Hansen maps as loss 2019–2025 with tree cover 2000 ≥ 10 %; `hansen_year` = Hansen's loss year there). "
          "This is agreement between two maps, not accuracy:", ""]
    L += table(["Quantity", "Value"], [
        ["Patches of v3", f"{len(feats)} ({headline.ha(total, 2)})"],
        ["Patches with any Hansen loss inside", f"{len(touched)} of {len(feats)} ({headline.pct(len(touched) / len(feats)) if feats else '–'})"],
        ["v3 area that Hansen also maps as loss", f"{headline.ha(overlap_ha, 2)} of {headline.ha(total, 2)} "
                                                  f"({headline.pct(overlap_ha / total) if total else '–'})"],
        ["Same loss year (patches with a Hansen year)", f"{same_year} of {with_year}"],
    ])
    ref = next((r for r in (inp.get("hansen") or []) if r.get("district") == "Both" and r.get("hansen_years") == "2019–2025"
                and str(r.get("hansen_treecover2000_min")) == "10" and r.get("our_map") == "v3"), None)
    if ref:
        L += ["", "`hansen_overlap` is a per-patch share computed with the patch tables in Earth Engine and rounded to "
              f"0.01, so these totals are a little lower than the pixel comparison at 10 m for the same years "
              f"({float(ref['overlap_ha']):.2f} ha in {ref['v3_patches_with_hansen_pixel'].split('/')[0]} patches, "
              "`results/hansen_comparison.csv`)."]
    L += ["", "Low overlap does not by itself show an error of either map: Hansen is a 30 m Landsat product with its own "
          "tree-cover definition. Which map is right at a point is decided "
          "by the human labels in section 2: the row \"Hansen GFC loss\" scores Hansen with the same estimator on the sample "
          "outside the tuning box plus 500 m, like the baseline, v2 and every recall and F1 (only v3's precision also "
          "includes S8, drawn inside v3 only, amendment 18), and stratum S2 of the loss sample (Hansen loss that we do not "
          "map) measures what v3 misses."]
    return L


def crosscheck_section(inp):
    v = inp["validation"]
    L = ["## 4. Cross-checks (not validation)", ""]
    L += ["### 4.1 AlphaEarth embedding tier, pre-registered secondary analysis (amendment 17)", ""]
    ref, ev = inp["ai_reference"], inp["ai_evidence"]
    if ev:
        by = defaultdict(lambda: [0, 0.0])
        for r in ev:
            by[(r["district"], r["ai_tier"])][0] += 1
            by[(r["district"], r["ai_tier"])][1] += float(r["area"])
        rows = [[d, t, n, headline.ha(a, 2)] for (d, t), (n, a) in sorted(by.items())]
        L += [f"Every v3 patch has an attribute `ai_tier`: **high** when its AlphaEarth embedding change 2018→2025 is above the "
              "99th percentile of the same change in stable-forest control pixels of its district, else **low** "
              "(`tools/embedding_change.py`, `results/patch_ai_evidence.csv`). The threshold comes from control pixels only; "
              "the cut-off rule (district p99) was chosen after its author had seen how alternative rules split the AI-read "
              "labels of S7 (amendment 17), so only the 30 S8 points (28 high, 2 low) are untouched by that choice and the "
              "low tier cannot be tested on them alone. It never changes the map.", ""]
        L += table(["District", "Tier", "Patches", "Area"], rows)
        if ref:
            th = ", ".join(f"{d} {x['threshold_p99']:.4f}" for d, x in sorted(ref.get("districts", {}).items()))
            L += ["", f"Thresholds (p99 of {', '.join(str(x['n']) for x in ref.get('districts', {}).values())} control pixels): {th} "
                  "(`results/ai_evidence_reference.json`)."]
    else:
        L += ["`results/patch_ai_evidence.csv` is not present."]
    t = v.get("v3_precision_by_ai_tier")
    if t:
        L += ["", f"Precision of v3 inside each tier, from people's blind labels only ({t.get('person_labels', 0)} so far):", ""]
        rows = []
        for tier in ("high", "low"):
            m = t[tier]
            rows.append([tier, f"{m.get('pixels', 0):,}"] + cells(m, True))
        L += table(["Tier", "v3 pixels", "Precision", "k of n", "95 % interval", "Status"], rows)
        L += ["", "Expectation written before any human label inside v3 was read: precision in the high tier is higher than "
              "in the low tier (`docs/scoring_plan.md`, amendment 17)."]
    L += ["", "### 4.2 Dynamic World", ""]
    dw_vals = [float(r["dw_trees_drop"]) for r in (ev or []) if r.get("dw_trees_drop") not in (None, "")]
    dw = inp["dw"]
    if dw:
        L += [f"Drop of the Dynamic World P(trees) per patch, summer 2018 → summer 2025 (`results/dw_crosscheck.json`, "
              f"`tools/dw_trees_drop.py`; threshold {dw.get('threshold')} fixed before the values were computed). "
              "Agreement between two models is not accuracy.", ""]
        rows = []
        if dw.get("drop"):
            rows.append(["All patches", f"{dw['drop']['patches']} of {dw.get('patches')}",
                         f"{dw['drop'].get('area_ha')} of {dw.get('area_ha')} ha"])
        for d, x in sorted((dw.get("drop_by_district") or {}).items()):
            rows.append([d, f"{x['patches']} of {x['of']}", f"{x.get('area_ha', '–')} ha"])
        for t, x in sorted((dw.get("drop_by_ai_tier") or {}).items()):
            rows.append([f"AI tier {t}", f"{x['patches']} of {x['of']}", "–"])
        if rows:
            L += table(["Group", f"Patches with a drop ≥ {dw.get('threshold')}", "Area"], rows) + [""]
        L += [f"- {x}" for x in dw.get("summary", [])]
    elif dw_vals:
        drop = sum(x >= DW_THRESHOLD for x in dw_vals)
        anyd = sum(x > 0 for x in dw_vals)
        L += [f"Drop of the Dynamic World P(trees), summer 2018 → summer 2025, per patch (`dw_trees_drop` in "
              f"`results/patch_ai_evidence.csv`): {drop} of {len(dw_vals)} patches drop by at least {DW_THRESHOLD:.2f}, "
              f"{anyd} of {len(dw_vals)} by any amount."]
    else:
        L += ["Per-patch drop of the Dynamic World tree probability 2018 → 2025 (`tools/dw_trees_drop.py`): **pending** "
              "<!-- UPDATE: re-run python tools/accuracy_report.py when dw_trees_drop is in results/patch_ai_evidence.csv -->. "
              "Dynamic World already enters v3 as one of the three tree priors (P(trees) ≥ 0.5 in summer 2018) and is "
              "scored as a forest mask in section 2.2."]
    return L


def ai_section(inp):
    v = inp["validation"]
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    pm = v3["precision"]
    src = pm.get("labels") or {}
    agr = (v.get("agreement") or {})
    L = ["## 5. AI reviewer (experiment, not validation)", ""]
    own = headline.ai_reader_counts(inp)  # the AI's own labels only, never people's (amendment 19)
    k_ai, n_ai, u_ai = own if own else (pm["k"], pm["n"], v3["counts"].get("uncertain", 0))
    if src.get("ai") and n_ai:
        where = " that people have not labelled yet" if src.get("person") else ""
        L += [f"An AI labeller read Esri Wayback image chips of points inside v3{where} and called {k_ai} of {n_ai} decided "
              f"points real loss ({u_ai} more were unclear). These labels are published as AI labels in "
              "`labels/labels_claude_blind*.csv`, are not counted as validation anywhere in this report, and are replaced by "
              "people's labels point by point."]
    else:
        L += ["No AI-read label is counted in the loss scores of `results/validation.json`."]
    rows = []
    for key, what in (("ai_vs_people_loss", "loss 2018–2025"), ("ai_vs_people_forest_2018", "forest in 2018")):
        a = agr.get(key) or {}
        if a.get("n"):
            rows.append([what, a["n"], headline.pct(a["raw"]), num(a.get("kappa"))])
    if rows:
        L += ["", "Agreement of the AI labeller with people on the same points (calibration points included):", ""]
        L += table(["Question", "Points", "Raw agreement", "Cohen's kappa"], rows)
        if (agr.get("ai_vs_people_loss") or {}).get("n") == 20:
            L += ["", headline.CAL_NOTE.strip()]
        L += ["", "The agreement on the 20 overlap points of the loss sample promised in the S6 plan is not reported: the "
              "team's labels of those points are not in the repository."]
    pp = (agr.get("people_loss") or {})
    pag = headline.people_agreement(inp.get("people_agreement"))
    if pag:
        text = headline.people_agreement_text(pag)
        L += ["", f"For comparison, {text[0].lower()}{text[1:]} (`results/people_agreement.csv`)."]
    elif pp.get("n"):
        L += ["", f"For comparison, two people on the same points: {pp['n']} pairs, raw agreement {headline.pct(pp['raw'])}, "
              f"kappa {num(pp.get('kappa'))}."]
    return L


def not_measured_section(inp):
    v = inp["validation"]
    ls = v.get("label_source", {})
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    items = []
    if not precision_allowed(v3["precision"]):
        items.append("Precision of the product map v3 from people's labels (blind batch scheduled 6 Dec 07:00–08:30).")
    if not (ls.get("person", 0) > 0 and not ls.get("ai")) or v3["recall"].get("status") != "measured":
        items.append("Recall and F1 of v3 from people: " + headline.RECALL_RULE_SHORT + "; reported instead: precision from "
                     "people, the agreement with Hansen (section 3), the two missed wildfires.")
    if not any(r["ua"].get("value") is not None for r in v.get("forest_mask", [])):
        items.append("Forest / non-forest mask accuracy: the team's sheets for the 153 map-independent points are not committed yet.")
    if not inp["hansen"]:
        items.append("Area comparison with Hansen GFC per district and year (`results/hansen_comparison.csv`).")
    items += [
        "Month of loss: not estimated (July–August composites only).",
        "Accuracy of the cause classes beyond the agreement line in 2.3; `natural_degradation` and the cause confidence are rule outputs.",
        "Loss outside the analysed pixels (snow, cloud, terrain shadow, fewer than 3 clear views): "
        f"analysed share {headline.pct(inp['stats']['summary']['analysed_share'])} (`results/stats.json`).",
        "Sparse juniper below the forest NDVI threshold: a known blind spot (README, Limitations), not evidence of no loss.",
        "Field verification: none; every site needs a field check.",
    ]
    L = ["## 6. What is not measured", ""] + [f"- {x}" for x in items]
    lim = v.get("limitations") or []
    if lim:
        L += ["", "Limitations written by the scorer (`results/validation.json`):", ""] + [f"- {x}" for x in lim]
    return L


def reproduce_section(inp):
    v = inp["validation"]
    return [
        "## 7. How to reproduce", "",
        "From the repository root, in the environment of README section 6 A (no Earth Engine, no network):", "",
        "```powershell",
        "cd pipeline; python -m archa.cli score; cd ..   # results/validation.json and results/validation_points.csv from labels/",
        "python tools/headline.py                       # results/headline.json and the README numbers block",
        "python tools/accuracy_report.py                # this file",
        "python -m pytest tests -q",
        "```", "",
        f"`results/validation.json` was computed from `labels/map_values.csv` with hash `{v.get('map_values_sha256', '?')}` "
        "(first 16 hex digits of SHA-256, LF line endings). After new labels are committed to `labels/`, the three commands "
        "above update every number in this report. One row per loss-sample point with a label the scorer counts (a "
        "person's, or the AI's in S6 and S7), with its label and source, is in `results/validation_points.csv`; "
        "`v3_category` \"not scored\" marks S6 points on fragments that the final v2 dropped.",
    ]


def build(inp):
    out_headline, _ = headline.build(inp)
    L = ["# Accuracy report", "",
         "Challenge 4, core deliverable 5: \"Accuracy report: comparison against Hansen GFC and manual validation on at least "
         "50 points reporting Precision, Recall, and F1.\"", "",
         "_Generated by `python tools/accuracy_report.py` from `results/` and `labels/`; do not edit by hand. Methods: "
         "`docs/scoring_plan.md`; run log: `docs/runs.md`._", "",
         f"**State of the validation:** {out_headline['validation_state']['text'].rstrip('.')}.", ""]
    for part in (design_section, ):
        L += part(inp) + [""]
    L += results_section(inp, out_headline) + [""]
    for part in (hansen_section, crosscheck_section, ai_section, not_measured_section, reproduce_section):
        L += part(inp) + [""]
    return "\n".join(L).rstrip() + "\n"


def main(root=ROOT):
    text = build(load(root))
    path = root / "docs" / "ACCURACY_REPORT.md"
    path.write_text(text, encoding="utf-8", newline="\n")
    print(f"{path.relative_to(root).as_posix()}: {len(text.splitlines())} lines written")


if __name__ == "__main__":
    main()
