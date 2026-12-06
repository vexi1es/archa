"""One source for the headline numbers: results/headline.json and the numbers block of README.md.

    python tools/headline.py            (from the repository root; no Earth Engine, no network)

Reads results/stats.json, results/validation.json, results/loss_patches.geojson, results/patch_ai_evidence.csv,
results/dw_crosscheck.json, the label tables in labels/ and,
if present, results/hansen_comparison.csv, results/product_points.csv and results/all_person_labels.csv (the last
two are written by tools/tally_blind_batch.py into its unblinded/ folder; copy them to results/ after the tally).
Writes results/headline.json (flat keys, each {value, text, source}) and rewrites the block between
<!-- numbers:start --> and <!-- numbers:end --> in README.md.

Rules of the block:
- the precision of the product map is printed only from labels made by people, blind; AI-read labels appear only
  in a separate paragraph "AI reviewer (experiment, not validation)";
- a metric with status "n_too_small" or "indicative" is printed with the word "preliminary" and its n; "not_measured"
  as "not measured yet"; "ai_read" / "partly_ai_read" never as a number (docs/scoring_plan.md amendment 19);
- recall and F1 are printed with their number of loss points and their interval only when measured, or as "not
  measured" with the rule (amendments 1 and 20);
- the task's 50-point line says "met" only when the precision, recall and F1 of v3 are measured from people's labels
  (amendment 20); README and docs/ACCURACY_REPORT.md print the same text (headline.json requirement_50);
- the two pretrained models that also look at every site (AlphaEarth tier, Dynamic World drop) get their own paragraph
  "AI second opinion (not validation)", from results/patch_ai_evidence.csv; it never carries a label or an accuracy.
"""
import csv
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

START, END = "<!-- numbers:start -->", "<!-- numbers:end -->"
PENDING = ("Human blind validation of the map: scheduled for 6 Dec 07:00–08:30, 61 points inside the map plus "
           "21 controls; the result replaces this line.")
CAUSE_ORDER = ["construction", "other_human_clearing", "natural_degradation", "fire"]
# The polygon and the period of the storyboard step "draw" (TEAM/pitch/video/storyboard.json, url
# "#/map?area=poly:…&years=2019-2024"). draw_area_counts counts it the way the app does, so the narration says what
# the screen shows. tools/morning_update.py warns when the storyboard and this constant differ.
DRAW_AREA = {"polygon": [(70.235, 41.800), (70.315, 41.800), (70.315, 41.845), (70.235, 41.845)], "years": (2019, 2025)}
SEEN_FALLBACK = "no tree loss between 2018 and the latest image"


def wilson(k, n, z=1.96):
    if not n:
        return None, None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def ha(x, digits=1):
    """Hectares, rounded half up (2,298.5 -> 2,299), with thousands separators."""
    q = math.floor(x * 10 ** digits + 0.5) / 10 ** digits
    return f"{q:,.{digits}f} ha"


def pct(x):
    return f"{100 * x:.1f} %" if 0 < x < 0.01 else f"{100 * x:.0f} %"


def read_csv(path):
    if not path.exists():
        return None
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def human_label_counts(root):
    """Points with a label by a person, as score.py reads them: (P- sample points, CAL- calibration points),
    plus the number of map-independent points that carry an AI label and the person comments by point."""
    from archa import config, score  # noqa: E402

    config.LABELS = root / "labels"
    p_labels, cal_labels = score.read_labels([])
    people = sum(any(r["source"] == "person" for r in rows) for rows in p_labels.values())
    ai = sum(any(r["source"] == "ai" for r in rows) for rows in p_labels.values())
    cal = sum(any(r["source"] == "person" for r in rows) for rows in cal_labels.values())
    design = score.read_design()
    ai_on_types = sum(1 for pid, rows in p_labels.items()
                      if design.get(pid, {}).get("sample") == "types" and any(r["source"] == "ai" for r in rows))
    comments = {pid: [r.get("comment", "") for r in rows if r["source"] == "person"] for pid, rows in p_labels.items()}
    return people, ai, cal, ai_on_types, comments


def load(root=ROOT):
    res = root / "results"
    people, ai, cal, ai_on_types, comments = human_label_counts(root)
    return {
        "stats": json.loads((res / "stats.json").read_text(encoding="utf-8")),
        "validation": json.loads((res / "validation.json").read_text(encoding="utf-8")),
        "features": json.loads((res / "loss_patches.geojson").read_text(encoding="utf-8"))["features"],
        "hansen": read_csv(res / "hansen_comparison.csv"),
        "product_points": read_csv(res / "product_points.csv"),
        "person_labels": read_csv(res / "all_person_labels.csv"),
        "validation_points": read_csv(res / "validation_points.csv"),
        "people_agreement": read_csv(res / "people_agreement.csv"),
        "ai_evidence": read_csv(res / "patch_ai_evidence.csv"),
        "dw_crosscheck": json.loads((res / "dw_crosscheck.json").read_text(encoding="utf-8"))
        if (res / "dw_crosscheck.json").exists() else None,
        "label_points": {"person": people, "ai": ai, "person_calibration": cal},
        "ai_on_types": ai_on_types,
        "person_comments": comments,
    }


def metric_text(m, what, unit="points"):
    """'0.43 [0.29–0.67], k of n points', with 'preliminary' for n_too_small / indicative; 'not measured yet' for
    not_measured or no value; 'AI-read, not validation' for ai_read / partly_ai_read."""
    if not m or m.get("value") is None or m.get("status") == "not_measured":
        return f"{what}: not measured yet"
    if m.get("status") in ("ai_read", "partly_ai_read"):  # amendment 19: never printed as a result
        return f"{what}: AI-read, not validation"
    n = m.get("n")
    ci = f" [{m['lo']:.2f}–{m['hi']:.2f}]" if m.get("lo") is not None and m.get("hi") is not None else " (no interval)"
    kn = f", {m['k']} of {n} {unit}" if m.get("k") is not None else f", n = {n} {unit}"
    word = "" if m.get("status") == "measured" else "preliminary "
    return f"{what}: {word}{m['value']:.2f}{ci}{kn}"


def recall_text(m, what, unit="reference-loss points"):
    if not m or m.get("value") is None or m.get("lo") is None or m.get("hi") is None:
        n = (m or {}).get("n")
        return f"{what}: not measured yet" + (f" ({n} {unit} so far)" if n else "")
    return metric_text(m, what, unit=unit)


RECALL_RULE_SHORT = ("the plan counts recall and F1 as measured only with at least 10 loss points found outside the map "
                     "and a floor (a rough lower value, not a 95 % limit) of at least half the estimate (docs/scoring_plan.md, "
                     "amendments 1 and 20), which the "
                     "blind batch alone (61 points inside v3, 21 in v2 outside v3) cannot give")
RECALL_RULE = ("Recall and F1 of the product map from people: not measured, because the plan counts them as measured only "
               "with at least 10 loss points found outside the map and a floor (a rough lower value, not a 95 % limit) of "
               "at least half the estimate "
               "(`docs/scoring_plan.md`, amendments 1 and 20), which the blind batch alone (61 points inside v3, 21 in v2 "
               "outside v3) cannot give; reported instead: precision from people, the agreement with Hansen below and the "
               "two missed wildfires (section \"What it catches and what it misses\").")


CAL_NOTE = (" On these points the person answered \"no\" every time and the AI \"no\" or \"unclear\", so the kappa "
            "cannot show whether the AI recognises loss.")  # docs/runs.md 19:00, results/validation.json agreement


def ls_ai(v):
    return bool(v.get("label_source", {}).get("ai"))


def people_agreement(rows):
    """Agreement of two people on the same points (results/people_agreement.csv, written by the tally: the second
    readings). Raw agreement and Cohen's kappa over yes / no / unclear, as the tally prints them; None without pairs."""
    pairs = [(r.get("first"), r.get("second")) for r in rows or [] if r.get("first") and r.get("second")]
    if not pairs:
        return None
    n = len(pairs)
    po = sum(a == b for a, b in pairs) / n
    ca, cb = Counter(a for a, _ in pairs), Counter(b for _, b in pairs)
    pe = sum(ca[c] * cb[c] for c in set(ca) | set(cb)) / n / n
    kappa = None if pe >= 1 else round((po - pe) / (1 - pe), 2)
    return {"n": n, "raw": round(po, 2), "kappa": kappa, "pairs": {f"{a}/{b}": c for (a, b), c in sorted(Counter(pairs).items())}}


def people_agreement_text(ag):
    kappa = "undefined (one answer only)" if ag["kappa"] is None else f"{ag['kappa']:.2f}"
    return (f"Two people on the same {ag['n']} points (the blind second readings: every 'yes' of the first pass and about as "
            f"many 'no', each read by another person; chosen points, not a random sample): raw agreement {ag['raw']:.2f}, "
            f"Cohen's kappa {kappa}")


AUTO = re.compile(r"(<!-- auto:([\w-]+) -->)(.*?)(<!-- /auto:\2 -->)", re.S)


def readme_spans(out):
    """Short README phrases outside the numbers block that change with the labels (the requirements matrix)."""
    hp = (out.get("human_v3_precision") or {}).get("value")
    lp = (out.get("labels_person_points") or {}).get("value") or 0
    if hp:
        word = "" if hp.get("status") == "measured" else ", preliminary"
        core5 = f"precision from people: {hp['k']} of {hp['n']} decided blind points inside the map{word} (numbers block)"
    else:
        core5 = "precision from people pending"
    s7 = f"{lp} sample points labelled blind by people" if lp else "human points pending"
    return {"core5-precision": core5, "s7-human-points": s7}


def replace_auto(text, spans):
    """Rewrites every <!-- auto:name -->…<!-- /auto:name --> span whose name is in spans; other text is untouched."""
    return AUTO.sub(lambda m: m.group(1) + spans[m.group(2)] + m.group(4) if m.group(2) in spans else m.group(0), text)


def requirement_state(person_points, precision_measured, recall_f1_measured):
    if person_points >= 50 and precision_measured and recall_f1_measured:
        return "met"
    return "partly_met" if person_points >= 50 and precision_measured else "not_met"


def ai_reader_counts(inp):
    """What the AI labeller alone said inside v3: (k yes, n decided, unclear) over the points whose counted label is
    still the AI's (results/validation_points.csv), so people's labels are never credited to the AI. None if unknown."""
    rows = inp.get("validation_points")
    if not rows:  # no per-point file: fall back to the scorer's k and n
        return None
    c = Counter(r.get("v3_category") for r in rows if r.get("label_source") == "ai" and r.get("v3") == "1")
    return c["correct"], c["correct"] + c["false alarm"], c["unclear"]


def requirement_text(person_points, inside, precision_measured, recall_f1_measured):
    """The task's line (Challenge 4, core deliverable 5): at least 50 manual points reporting precision, recall and
    F1. "Met" only when all three are measured from people's labels (docs/scoring_plan.md, amendment 20);
    precision_measured: v3's precision is people's only and its status is "measured"."""
    if person_points >= 50 and precision_measured and recall_f1_measured:
        state = "met: precision, recall and F1 of the product map are measured from people's labels"
    elif person_points >= 50 and precision_measured:
        state = "partly met: at least 50 points, but only precision is measured; recall and F1 are not (see below)"
    elif person_points >= 50:
        state = ("not met yet: at least 50 points, but the precision of the product map from people is still "
                 "preliminary or withheld, and recall and F1 are not measured")
    else:
        state = f"not met yet: {person_points} points so far"
    return (f"Manual validation (the task asks for at least 50 points reporting precision, recall and F1): {state}. "
            f"Points with a person's label in `labels/`: {person_points}; decided inside the map: {inside}.")


def recall_measured(v3):
    """Recall and F1 of the map may be printed as numbers only when the scorer marks both 'measured'."""
    return all((v3.get(m) or {}).get("status") == "measured" and (v3.get(m) or {}).get("value") is not None
               for m in ("recall", "f1"))


def hansen_agreement(rows, years="2019-2024", tc="10"):
    """Area agreement of v3 with Hansen GFC loss, with Hansen as the reference (not ground truth):
    precision-like = overlap / ours, recall-like = overlap / Hansen, F1-like = 2 overlap / (ours + Hansen)."""
    def pick(district):
        return next((r for r in rows or [] if r["district"] == district and r["our_map"] == "v3"
                     and r["hansen_years"].replace("–", "-") == years and r["hansen_treecover2000_min"] == tc), None)

    out = {}
    for d in ("Both", "Bostanlyk", "Zaamin"):
        r = pick(d)
        if not r:
            return None
        o, a, h = float(r["overlap_ha"]), float(r["our_loss_ha"]), float(r["hansen_loss_ha"])
        out[d.lower()] = {"overlap_ha": o, "ours_ha": a, "hansen_ha": h,
                          "precision_like": r4(o / a) if a else None, "recall_like": r4(o / h) if h else None,
                          "f1_like": r4(2 * o / (a + h)) if a + h else None}
    out.update({"years": years.replace("-", "–"), "hansen_treecover2000_min": int(tc),
                "formula": "precision-like = overlap / ours; recall-like = overlap / Hansen; F1-like = 2 overlap / (ours + Hansen)"})
    return out


def hansen_agreement_text(ag):
    b, z = ag["both"], ag["zaamin"]
    p = lambda x: f"{100 * x:.1f} %"
    return (f"Agreement with Hansen GFC {ag['years']}, tree cover ≥ {ag['hansen_treecover2000_min']} %, by area (Hansen is not "
            f"ground truth and is one of v3's tree priors): precision-like {p(b['precision_like'])} "
            f"({b['overlap_ha']:.2f} / {b['ours_ha']:.2f} ha), recall-like {p(b['recall_like'])} "
            f"({b['overlap_ha']:.2f} / {b['hansen_ha']:.2f} ha), F1-like {p(b['f1_like'])} (2 × overlap / (ours + Hansen)); "
            f"Zaamin {z['overlap_ha']:.0f} of {z['hansen_ha']:.2f} ha")


def r4(x):
    return None if x is None else round(x, 4)


def interval_text(lo, hi):
    return f"95 % {lo:.2f}–{hi:.2f}" if lo is not None and hi is not None else "no interval"


def out_value(put, key):
    return (put.out.get(key) or {}).get("value")


def person_rows(inp):
    """Rows of results/validation_points.csv (one per scored point, written by `archa score`) labelled by a person."""
    return [r for r in inp.get("validation_points") or [] if r.get("label_source") == "person"]


def patch_of_point(features):
    """point -> properties of the v3 patch that contains it (the same 5 m tolerance as score.patch_lookup)."""
    from shapely.geometry import Point, shape

    geoms = [(shape(f["geometry"]).buffer(0.00005), f["properties"]) for f in features]

    def find(lon, lat):
        pt = Point(float(lon), float(lat))
        return next((p for g, p in geoms if g.contains(pt)), None)

    return find


def seen_text(comments):
    """Short English text of what the person saw, from the label's comment; a fixed phrase when there is none."""
    for c in comments:
        c = re.sub(r"\[[^\]]*\]", " ", c or "")  # the tally's [batch id …] and [labels: …] notes
        first = re.split(r"[.;\n]", c.strip(), maxsplit=1)[0].strip(" ,-")
        if 3 <= len(first) <= 90 and first.isascii():
            return first
    return SEEN_FALLBACK


def people_fields(inp, put):
    """The validation fields of NUMBERS_NEEDED.md (pitch deck): every one from people's labels only, null and
    'pending' while those labels are absent. Never filled from an AI-read label."""
    v, feats = inp["validation"], inp["features"]
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    prec = v3["precision"]
    src = prec.get("labels") or {}
    rows = person_rows(inp)
    inside = [r for r in rows if r.get("v3") == "1"]
    controls = [r for r in rows if r.get("design_stratum") == "6" and r.get("v3") == "0" and r.get("v2") == "1"]
    cat = Counter(r["v3_category"] for r in inside)
    ctl = Counter(r["v3_category"] for r in controls)
    no_people = "no decided label by a person inside the map yet (blind batch 6 Dec 07:00–08:30)"

    # 1. precision of v3 inside the map
    if src.get("person", 0) > 0 and not src.get("ai") and prec.get("value") is not None:
        val = {"value": prec["value"], "k": prec["k"], "n": prec["n"], "lo": prec.get("lo"), "hi": prec.get("hi"),
               "status": prec.get("status"), "worst": prec.get("worst"), "best": prec.get("best")}
        put("human_v3_precision", val,
            f"{val['k']} of {val['n']} decided blind person points inside the map are real loss; precision by area "
            f"{val['value']:.2f}, {interval_text(val['lo'], val['hi'])}; status {val['status']}",
            "results/validation.json loss[v3].precision (every decided label a person's)")
    elif cat["correct"] + cat["false alarm"]:
        k, n = cat["correct"], cat["correct"] + cat["false alarm"]
        lo, hi = wilson(k, n)
        val = {"value": r4(k / n), "k": k, "n": n, "lo": r4(lo), "hi": r4(hi), "status": "preliminary"}
        put("human_v3_precision", val,
            f"preliminary: {k} of {n} decided blind person points inside the map are real loss, Wilson {interval_text(lo, hi)} "
            f"(the scorer still counts {src.get('ai', 0)} AI-read labels inside the map, so its area estimate is withheld)",
            "results/validation_points.csv (rows labelled by a person, inside v3), Wilson interval")
    else:
        put("human_v3_precision", None, "pending: " + no_people, "results/validation.json loss[v3].precision")

    # 1b. the same in the unit of the claim: random points (10 m pixels), k of n decided, Wilson on the points
    hp = out_value(put, "human_v3_precision")
    if hp:
        lo, hi = wilson(hp["k"], hp["n"])
        val = {"k": hp["k"], "n": hp["n"], "value": r4(hp["k"] / hp["n"]), "lo": r4(lo), "hi": r4(hi),
               "status": hp["status"], "unit": "random point (10 m pixel) inside v3, read blind by a person"}
        put("human_v3_points", val, f"{hp['k']} of {hp['n']} points, Wilson {interval_text(lo, hi)}",
            "human_v3_precision k and n; Wilson interval on the points (the area estimate is human_v3_precision.value)")
    else:
        put("human_v3_points", None, "pending: " + no_people, "human_v3_precision")

    # 2. outcome counts
    yes_ids = [r["point_id"] for r in inp.get("product_points") or [] if r.get("person") == "yes"]
    reads = Counter(r["point_id"] for r in inp.get("person_labels") or [])
    tally = inp.get("person_labels") is not None and inp.get("product_points") is not None
    if inside or controls:
        val = {"confirmed_loss": cat["correct"], "false_alarm": cat["false alarm"], "unclear": cat["unclear"],
               "missed_loss": ctl["miss"], "correct_no_loss": ctl["correct negative"], "controls_unclear": ctl["unclear"],
               "yes_read_once": sum(reads[p] == 1 for p in yes_ids) if tally else None,
               "yes_read_twice": sum(reads[p] >= 2 for p in yes_ids) if tally else None}
        put("human_v3_counts", val,
            f"inside the map: {val['confirmed_loss']} confirmed loss, {val['false_alarm']} false alarms, {val['unclear']} unclear; "
            f"controls (inside v2, outside v3): {val['missed_loss']} missed loss, {val['correct_no_loss']} correct no-loss, "
            f"{val['controls_unclear']} unclear; 'yes' read once {val['yes_read_once']}, read twice {val['yes_read_twice']}",
            "results/validation_points.csv (person rows: v3 = 1 inside the map; S6 with v2 = 1, v3 = 0 = controls); "
            "results/product_points.csv and results/all_person_labels.csv (readings of each 'yes')")
    else:
        put("human_v3_counts", None, "pending: " + no_people, "results/validation_points.csv")

    # 3. recall and F1 of v3: only when no AI label is counted anywhere in the loss sample AND the scorer says
    #    "measured" (docs/scoring_plan.md amendment 1: at least 10 loss points found outside the map)
    ls = v.get("label_source", {})
    if ls.get("person", 0) > 0 and not ls.get("ai") and recall_measured(v3):
        rc, f1 = v3["recall"], v3["f1"]
        put("human_v3_recall", {k: rc.get(k) for k in ("value", "lo", "hi", "k", "n", "floor", "misses", "status")},
            recall_text(rc, "recall") + f"; floor {rc.get('floor')}; {rc.get('n')} reference-loss points; status {rc.get('status')}",
            "results/validation.json loss[v3].recall (label_source.ai = 0)")
        put("human_v3_f1", {k: f1.get(k) for k in ("value", "lo", "hi", "n", "status")},
            metric_text(f1, "F1") + f"; status {f1.get('status')}", "results/validation.json loss[v3].f1 (label_source.ai = 0)")
    else:
        # amendment 20: a recall the plan leaves unmeasured is "not measured", whoever labelled the points
        ai_reason = ls.get("ai") and v3["recall"].get("status") != "not_measured"
        why = (f"pending: {ls.get('ai', 0)} AI-read labels are counted in the loss sample" if ai_reason
               else "not measured: " + RECALL_RULE_SHORT)
        put("human_v3_recall", None, why, "results/validation.json loss[v3].recall")
        put("human_v3_f1", None, why, "results/validation.json loss[v3].f1")

    # 4. forest / non-forest mask (Stage A), map-independent points labelled by people
    fm = (v.get("forest_mask") or [None])[0]
    if fm and fm["ua"].get("value") is not None and inp.get("ai_on_types", 0) == 0:
        c = fm.get("counts") or {}
        val = {"precision": fm["ua"]["value"], "recall": fm["pa"]["value"], "f1": fm["f1"]["value"],
               "n": sum(int(c.get(x, 0)) for x in ("correct", "false_alarms", "misses", "correct_negatives")),
               "precision_lo": fm["ua"].get("lo"), "precision_hi": fm["ua"].get("hi"),
               "recall_lo": fm["pa"].get("lo"), "recall_hi": fm["pa"].get("hi"),
               "f1_lo": fm["f1"].get("lo"), "f1_hi": fm["f1"].get("hi"),
               "status": fm["ua"].get("status"), "product": fm["product"]}
        fx = lambda x: "–" if x is None else f"{x:.2f}"
        put("forest_mask_person", val,
            f"{fm['product']}: precision {fx(val['precision'])}, recall {fx(val['recall'])}, F1 {fx(val['f1'])}, "
            f"n = {val['n']} map-independent person points; status {val['status']}",
            "results/validation.json forest_mask[0] (no AI label on a map-independent point)")
    else:
        why = (f"{inp['ai_on_types']} map-independent points carry an AI label" if inp.get("ai_on_types")
               else "no decided map-independent point labelled by a person (the team's 251-point sheets)")
        put("forest_mask_person", None, "pending: " + why, "results/validation.json forest_mask[0]")

    # 5. AI evidence tier: sizes from the patches, people's precision per tier (amendment 17)
    ev = inp.get("ai_evidence")
    if ev:
        for tier, key in (("high", "ai_tier"), ("low", "ai_tier_low")):
            sel = [r for r in ev if r.get("ai_tier") == tier]
            a = sum(float(r["area"]) for r in sel)
            put(f"{key}_patches", len(sel), f"{len(sel)}", f"results/patch_ai_evidence.csv (ai_tier = {tier}, count)")
            put(f"{key}_ha", round(a, 2), ha(a), f"results/patch_ai_evidence.csv (ai_tier = {tier}, sum of area)")
    else:
        for key in ("ai_tier_patches", "ai_tier_ha", "ai_tier_low_patches", "ai_tier_low_ha"):
            put(key, None, "pending: results/patch_ai_evidence.csv is missing", "results/patch_ai_evidence.csv")
    t = v.get("v3_precision_by_ai_tier") or {}
    for tier, key in (("high", "ai_tier_person"), ("low", "ai_tier_low_person")):
        m = t.get(tier) or {}
        if t.get("person_labels") and m.get("n"):
            val = {x: m.get(x) for x in ("k", "n", "value", "lo", "hi", "status", "worst", "best", "uncertain")}
            put(key, val, f"people confirm {m['k']} of {m['n']} decided points in the {tier} tier; " + m.get("line", ""),
                f"results/validation.json v3_precision_by_ai_tier.{tier} (person labels only)")
        else:
            put(key, None, f"pending: no decided person label in the {tier} tier yet",
                f"results/validation.json v3_precision_by_ai_tier.{tier}")

    # 6. a false alarm to show: the largest v3 site with a point that people counted "no" (fixed rule)
    alarms = [r for r in inside if r["v3_category"] == "false alarm"]
    if alarms:
        find = patch_of_point(feats)
        cands = []
        for r in alarms:
            p = find(r["lon"], r["lat"])
            if p:
                cands.append((-float(p["area"]), p["id"], r["point_id"], p))
        cands.sort(key=lambda c: c[:3])
        if cands:
            _, pid_site, pid, p = cands[0]
            seen = seen_text((inp.get("person_comments") or {}).get(pid, []))
            val = {"id": pid_site, "label": seen, "point_id": pid, "area_ha": p["area"], "year": p.get("year"),
                   "cause_label": p.get("cause_label"), "rule": "largest v3 site containing a point that people counted 'no'"}
            put("false_alarm_example", val, f"{pid_site} ({ha(float(p['area']), 2)}): {seen}",
                "results/validation_points.csv (person, false alarm) + results/loss_patches.geojson (largest site)")
    if "false_alarm_example" not in put.out:
        why = "no site labelled 'no' by a person" if inside else no_people
        put("false_alarm_example", None, "pending: " + why, "results/validation_points.csv")

    # 7. the storyboard's "draw" polygon, counted as the app counts (web/src/lib/select.ts: intersects, year in period)
    from shapely.geometry import Polygon, shape

    poly = Polygon(DRAW_AREA["polygon"])
    y0, y1 = DRAW_AREA["years"]
    sel = [f["properties"] for f in feats if y0 <= int(f["properties"]["year"]) <= y1 and shape(f["geometry"]).intersects(poly)]
    a = sum(float(p["area"]) for p in sel)
    put("draw_area_counts", {"sites": len(sel), "ha": round(a, 2), "polygon": DRAW_AREA["polygon"], "years": [y0, y1],
                             "rule": "sites that intersect the polygon, year in the period (the app's selection rule)"},
        f"{len(sel)} sites, {ha(a, 1)}", "results/loss_patches.geojson, polygon headline.DRAW_AREA = storyboard step 'draw'")

    # (no v2 screening key: loss[v2].precision mixes S6 with the S7 points drawn inside v3, so its "k of n" is no
    # count of a v2 check; the AI-read v2 spot check, 0 of 23, is in docs/runs.md 19:00 and the README method)
    return controls, ctl


def ai_second_opinion(inp, put, people_by_tier=False):
    """The paragraph on the two pretrained Google models that also look at every site (AlphaEarth tier, Dynamic
    World drop), from results/patch_ai_evidence.csv. Never a validation: it holds no label of any kind, and it
    points to people's precision by tier only when that exists (people_by_tier)."""
    ev = inp.get("ai_evidence")
    if not ev:
        return None
    high = [r for r in ev if r.get("ai_tier") == "high"]
    a = sum(float(r["area"]) for r in high)
    by_d = Counter(r["district"] for r in high)
    where = (f"all in {next(iter(by_d))}" if len(by_d) == 1 else
             ", ".join(f"{d} {n}" for d, n in sorted(by_d.items())) if by_d else "none in either district")
    put("ai_second_opinion", {"patches": len(high), "of": len(ev), "ha": round(a, 2), "by_district": dict(sorted(by_d.items()))},
        f"AlphaEarth embedding change above the stable-forest 99th percentile at {len(high)} of {len(ev)} sites, "
        f"{ha(a)}, {where}; rule fixed before the human check (docs/scoring_plan.md amendment 17)",
        "results/patch_ai_evidence.csv (ai_tier = high)")
    text = (f"A second, separately trained model (Google's AlphaEarth Foundations satellite embeddings, which never saw our "
            f"NDVI rule but are computed partly from the same Sentinel-2 images) also sees a strong change 2018→2025 at **{len(high)} of {len(ev)} sites, {ha(a)}** ({where}); "
            f"rule fixed before the human check (`docs/scoring_plan.md`, amendment 17).")
    thr = float((inp.get("dw_crosscheck") or {}).get("threshold", 0.10))
    if all(r.get("dw_trees_drop") not in (None, "") for r in ev):
        dw = [r for r in ev if float(r["dw_trees_drop"]) >= thr]
        b = sum(float(r["area"]) for r in dw)
        put("dw_drop_patches", len(dw), f"{len(dw)}", f"results/patch_ai_evidence.csv (dw_trees_drop >= {thr:.2f}, count)")
        put("dw_drop_ha", round(b, 2), ha(b), f"results/patch_ai_evidence.csv (dw_trees_drop >= {thr:.2f}, sum of area)")
        text += (f" Dynamic World (whose 2018 tree probability is also one of the tree priors of the v3 rule) shows a fall "
                 f"of at least {thr:.2f} in tree probability from summer 2018 to summer 2025 at {len(dw)} sites ({ha(b)}).")
    text += " Agreement between models is not accuracy; accuracy comes only from people's labels"
    text += " (by tier: see Validation above)." if people_by_tier else "."
    return text


def build(inp):
    s, v, feats = inp["stats"], inp["validation"], inp["features"]
    out = {}

    def put(key, value, text, source):
        out[key] = {"value": value, "text": text, "source": source}

    put.out = out

    sm = s["summary"]
    put("funnel_baseline_ha", sm["loss_baseline_ha"], ha(sm["loss_baseline_ha"], 0), "results/stats.json summary.loss_baseline_ha")
    put("funnel_v2_ha", sm["loss_v2_candidates_ha"], ha(sm["loss_v2_candidates_ha"], 0), "results/stats.json summary.loss_v2_candidates_ha")
    put("loss_ha", sm["loss_ha"], ha(sm["loss_ha"]), "results/stats.json summary.loss_ha")
    put("patches", sm["patches"], f"{sm['patches']:,}", "results/stats.json summary.patches")
    put("analysed_share", sm["analysed_share"], pct(sm["analysed_share"]), "results/stats.json summary.analysed_share")

    by_d = defaultdict(lambda: [0, 0.0])
    by_c = defaultdict(lambda: [0, 0.0])
    for f in feats:
        p = f["properties"]
        by_d[p["district"]][0] += 1
        by_d[p["district"]][1] += p["area"]
        by_c[p["cause_group"]][0] += 1
        by_c[p["cause_group"]][1] += p["area"]
    total = sum(a for _, a in by_d.values())
    for d, (n, a) in sorted(by_d.items()):
        k = d.lower()
        put(f"{k}_patches", n, f"{n}", "results/loss_patches.geojson (count by district)")
        put(f"{k}_ha", round(a, 2), ha(a), "results/loss_patches.geojson (sum of area by district)")
    # sites inside a protected area by the OSM outlines (`protected_area` of every patch); where, not unlawful
    by_pa = defaultdict(lambda: [0, 0.0])
    for f in feats:
        pa = f["properties"].get("protected_area")
        if pa:
            by_pa[pa][0] += 1
            by_pa[pa][1] += f["properties"]["area"]
    pa_n, pa_ha = sum(n for n, _ in by_pa.values()), sum(a for _, a in by_pa.values())
    src_pa = "results/loss_patches.geojson protected_area (OSM outlines)"
    put("inside_protected_sites", pa_n, f"{pa_n}", src_pa + ", count")
    put("inside_protected_ha", round(pa_ha, 2), ha(pa_ha), src_pa + ", sum of area")
    put("inside_protected_pct", round(pa_ha / total, 4) if total else None, pct(pa_ha / total) if total else "–",
        src_pa + ", area / total")
    put("inside_protected_by_area", {k: {"sites": n, "ha": round(a, 2)} for k, (n, a) in sorted(by_pa.items(), key=lambda x: -x[1][1])},
        "; ".join(f"{k} {ha(a, 2)} in {n} site{'s' if n != 1 else ''}" for k, (n, a) in sorted(by_pa.items(), key=lambda x: -x[1][1])), src_pa)
    labels = {}
    for f in feats:
        labels[f["properties"]["cause_group"]] = f["properties"]["cause_label"]
    for c in CAUSE_ORDER:
        n, a = by_c.get(c, (0, 0.0))
        put(f"cause_{c}_patches", n, f"{n}", "results/loss_patches.geojson cause_group")
        put(f"cause_{c}_ha", round(a, 2), ha(a), "results/loss_patches.geojson cause_group, area")
        put(f"cause_{c}_share", round(a / total, 4), pct(a / total), "results/loss_patches.geojson cause_group, area / total")

    lp = inp["label_points"]
    put("labels_person_points", lp["person"], f"{lp['person']}", "labels/ (rows whose labeller is a person, P- points)")
    put("labels_person_calibration_points", lp["person_calibration"], f"{lp['person_calibration']}", "labels/ (CAL- points labelled by a person)")
    put("labels_ai_points", lp["ai"], f"{lp['ai']}", "labels/ (rows whose labeller is the AI labeller, P- points)")
    ls = v.get("label_source", {})
    put("scored_labels_person", ls.get("person", 0), f"{ls.get('person', 0)}", "results/validation.json label_source.person")
    put("scored_labels_ai", ls.get("ai", 0), f"{ls.get('ai', 0)}", "results/validation.json label_source.ai")

    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    prec = v3["precision"]
    src = prec.get("labels") or {}
    human_only = src.get("person", 0) > 0 and not src.get("ai")
    pp = [r for r in (inp["product_points"] or [])]
    human_pp = [r for r in pp if r.get("person") in ("yes", "no", "unclear")]
    lines = []
    if human_only or human_pp:
        put("validation_state", "human", "human blind labels", "results/validation.json / results/product_points.csv")
        if human_only:
            k, n, lo, hi = prec["k"], prec["n"], prec["lo"], prec["hi"]
            word = "" if prec.get("status") == "measured" else "preliminary "
            psrc = "results/validation.json loss[v3].precision"
        else:
            k = sum(r["person"] == "yes" for r in human_pp)
            n = k + sum(r["person"] == "no" for r in human_pp)
            lo, hi = wilson(k, n)
            word = "preliminary "
            psrc = "results/product_points.csv (person column), Wilson interval"
        if n:
            if human_only and prec.get("value") is not None:
                # the scorer's estimate is by area (three cells); its interval belongs to that value, not to k / n
                text = (f"{word}precision by area {prec['value']:.2f}, 95 % interval {interval_text(lo, hi)[5:]} "
                        f"(Wilson limits of the cells combined); {k} of {n} blind human points inside the map are real loss")
                put("v3_precision_human", prec["value"], text, psrc)
            else:
                text = f"{word}precision {k}/{n} = {k / n:.2f}, Wilson 95 % CI {lo:.2f}–{hi:.2f}, n = {n} blind human points inside the map"
                put("v3_precision_human", round(k / n, 4), text, psrc)
            lines.append(f"- **Product map, checked by people:** {text}.")
        if pp:
            yes = [r["point_id"] for r in pp if r.get("person") == "yes"]
            reads = defaultdict(int)
            for r in inp["person_labels"] or []:
                reads[r["point_id"]] += 1
            five = {"yes": len(yes), "no": sum(r.get("person") == "no" for r in pp),
                    "unclear": sum(r.get("person") == "unclear" for r in pp)}
            if inp["person_labels"] is not None:
                five["yes read once"] = sum(reads[p] == 1 for p in yes)
                five["yes read twice"] = sum(reads[p] >= 2 for p in yes)
            for key, val in five.items():
                put("v3_points_" + key.replace(" ", "_"), val, f"{val}", "results/product_points.csv, results/all_person_labels.csv")
            lines.append("")
            lines.append("| " + " | ".join(five) + " |")
            lines.append("|" + "---|" * len(five))
            lines.append("| " + " | ".join(str(x) for x in five.values()) + " |")
            lines.append("")
        n_in = n if n else 0
        prec_people = human_only and prec.get("status") == "measured"
        rf_people = recall_measured(v3) and not ls_ai(v)
        req = requirement_text(lp["person"], n_in, prec_people, rf_people)
        put("requirement_50", requirement_state(lp["person"], prec_people, rf_people), req,
            "labels/ (person points), results/validation.json loss[v3] (docs/scoring_plan.md amendment 20)")
        lines.append("- " + req)
        if rf_people:
            lines.append("- " + recall_text(v3["recall"], "Recall of the product map (outside the tuning box plus 500 m, "
                                            "amendment 18)") + ".")
            lines.append("- " + recall_text(v3["f1"], "F1 of the product map (outside the tuning box plus 500 m)") + ".")
        else:
            lines.append("- " + RECALL_RULE)
    else:
        put("validation_state", "pending_human", PENDING, "no person label inside the map in results/validation.json")
        put("requirement_50", requirement_state(lp["person"], False, False), requirement_text(lp["person"], 0, False, False),
            "labels/ (person points), results/validation.json loss[v3] (docs/scoring_plan.md amendment 20)")
        lines.append(f"- {PENDING}")
        lines.append("- " + RECALL_RULE)

    forest = v.get("forest_mask") or []
    fm = forest[0] if forest else None
    if fm and fm["ua"].get("value") is not None:
        lines.append("- " + metric_text(fm["ua"], "Forest/non-forest mask (NDVI ≥ 0.45), user's accuracy") + "; "
                     + recall_text(fm["pa"], "producer's accuracy", unit="reference-forest points") + ".")
    else:
        lines.append("- Forest/non-forest mask accuracy (map-independent points labelled by people): not measured yet.")
    controls, ctl = people_fields(inp, put)
    if controls:
        lines.append(f"- Controls (points inside v2 but outside v3, labelled by people, blind): {ctl['miss']} missed loss, "
                     f"{ctl['correct negative']} correct no-loss, {ctl['unclear']} unclear, of {len(controls)} points.")
    pag = people_agreement(inp.get("people_agreement"))
    if pag:
        put("people_agreement", pag, people_agreement_text(pag), "results/people_agreement.csv (written by tools/tally_blind_batch.py)")
        lines.append(f"- {people_agreement_text(pag)} (`results/people_agreement.csv`).")
    tiers = [out[k] for k in ("ai_tier_person", "ai_tier_low_person") if out.get(k, {}).get("value")]
    if tiers:
        lines.append("- AI evidence tier (pre-registered secondary analysis, amendment 17; not a validation of the AI): "
                     + "; ".join(x["text"].split("; ", 1)[0] for x in tiers) + ".")
    if inp["hansen"]:
        ag = hansen_agreement(inp["hansen"])
        if ag:
            put("hansen_agreement", ag, hansen_agreement_text(ag), "results/hansen_comparison.csv (2019–2024, tree cover ≥ 10 %, v3)")
            lines.append(f"- {hansen_agreement_text(ag)} (`results/hansen_comparison.csv`).")
        else:
            lines.append(f"- Comparison with Hansen GFC: `results/hansen_comparison.csv` ({len(inp['hansen'])} rows).")

    second = ai_second_opinion(inp, put, people_by_tier=bool(tiers))
    if second:
        lines += ["", f"**AI second opinion (not validation).** {second}"]

    # AI reviewer: never as validation, and only the AI's own labels (amendment 19: a precision can be partly AI-read)
    ai_n = src.get("ai", 0)
    agr = (v.get("agreement") or {}).get("ai_vs_people_loss") or {}
    own = ai_reader_counts(inp)
    k_ai, n_ai, u_ai = own if own else (prec["k"], prec["n"], v3["counts"].get("uncertain", 0))
    if ai_n and n_ai:
        put("ai_reviewer_v3", {"k": k_ai, "n": n_ai}, f"{k_ai} of {n_ai} decided points",
            "results/validation_points.csv (rows inside v3 whose counted label is the AI's)")
        agr_text = ""
        if agr.get("n"):
            agr_text = (f" On {agr['n']} points labelled by both the AI and a person (the 20 calibration points included), "
                        f"they gave the same answer to the loss question {pct(agr['raw'])} of the time (Cohen's kappa "
                        f"{agr['kappa']:.2f}).")
            if agr["n"] == 20:
                agr_text += CAL_NOTE
            put("ai_vs_person_loss_kappa", agr["kappa"], f"{agr['kappa']:.2f}", "results/validation.json agreement.ai_vs_people_loss")
        lines.append("")
        where = " that people have not labelled yet" if src.get("person") else ""
        lines.append(f"**AI reviewer (experiment, not validation).** An AI labeller read Esri Wayback image chips of points "
                     f"inside the map{where} and called {k_ai} of {n_ai} decided points real loss "
                     f"({u_ai} more were unclear). These labels are not counted as validation "
                     f"and are published as AI labels in `labels/labels_claude_blind*.csv`.{agr_text}")

    head = [
        f"- **Funnel:** plain NDVI differencing flags {out['funnel_baseline_ha']['text']}; the woody-land rule (v2) "
        f"leaves {out['funnel_v2_ha']['text']}; the product (v3) maps **{out['loss_ha']['text']} in {out['patches']['text']} patches**.",
        f"- **By district:** Bostanlyk {out['bostanlyk_patches']['text']} patches, {out['bostanlyk_ha']['text']}; "
        f"Zaamin {out['zaamin_patches']['text']} patches, {out['zaamin_ha']['text']}.",
        f"- **Inside protected areas, by OSM outlines:** {out['inside_protected_ha']['text']} of {out['loss_ha']['text']} "
        f"({out['inside_protected_pct']['text']}) in {out['inside_protected_sites']['text']} sites ({out['inside_protected_by_area']['text']}); "
        "the outline says where a site is, not that the clearing is unlawful.",
        "- **By presumed cause** (`cause_group`; every cause is presumed from satellite evidence):",
        "",
        "| cause_group | patches | area | share of area |",
        "|---|---|---|---|",
    ]
    for c in CAUSE_ORDER:
        head.append(f"| {labels.get(c, c)} | {out[f'cause_{c}_patches']['text']} | {out[f'cause_{c}_ha']['text']} | "
                    f"{out[f'cause_{c}_share']['text']} |")
    head += ["", "**Validation**", ""]
    block = "\n".join(head + lines + ["", "_Generated by `python tools/headline.py` from `results/`; do not edit by hand._"])
    return out, block


def replace_block(text, block):
    a, b = text.find(START), text.find(END)
    if a < 0 or b < a:
        raise SystemExit(f"README.md has no {START} ... {END} block")
    return text[:a + len(START)] + "\n" + block + "\n" + text[b:]


def main(root=ROOT):
    out, block = build(load(root))
    (root / "results" / "headline.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    readme = root / "README.md"
    text = replace_auto(replace_block(readme.read_text(encoding="utf-8"), block), readme_spans(out))
    readme.write_text(text, encoding="utf-8", newline="\n")
    print(f"results/headline.json: {len(out)} keys; README.md numbers block rewritten "
          f"(validation state: {out['validation_state']['value']})")


if __name__ == "__main__":
    main()
