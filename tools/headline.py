"""One source for the headline numbers: results/headline.json and the numbers block of README.md.

    python tools/headline.py            (from the repository root; no Earth Engine, no network)

Reads results/stats.json, results/validation.json, results/loss_patches.geojson, the label tables in labels/ and,
if present, results/hansen_comparison.csv, results/product_points.csv and results/all_person_labels.csv (the last
two are written by tools/tally_blind_batch.py into its unblinded/ folder; copy them to results/ after the tally).
Writes results/headline.json (flat keys, each {value, text, source}) and rewrites the block between
<!-- numbers:start --> and <!-- numbers:end --> in README.md.

Rules of the block:
- the precision of the product map is printed only from labels made by people, blind; AI-read labels appear only
  in a separate paragraph "AI reviewer (experiment, not validation)";
- a metric whose status in validation.json is not "measured" is printed with the word "preliminary" and its n;
- recall and F1 are printed with their number of loss points and their interval, or as "not measured yet".
"""
import csv
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

START, END = "<!-- numbers:start -->", "<!-- numbers:end -->"
PENDING = ("Human blind validation of the map: scheduled for 6 Dec 07:00–08:30, 61 points inside the map plus "
           "21 controls; the result replaces this line.")
CAUSE_ORDER = ["construction", "other_human_clearing", "natural_degradation", "fire"]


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
    """Points with a label by a person, as score.py reads them: (P- sample points, CAL- calibration points)."""
    from archa import config, score  # noqa: E402

    config.LABELS = root / "labels"
    p_labels, cal_labels = score.read_labels([])
    people = sum(any(r["source"] == "person" for r in rows) for rows in p_labels.values())
    ai = sum(any(r["source"] == "ai" for r in rows) for rows in p_labels.values())
    cal = sum(any(r["source"] == "person" for r in rows) for rows in cal_labels.values())
    return people, ai, cal


def load(root=ROOT):
    res = root / "results"
    people, ai, cal = human_label_counts(root)
    return {
        "stats": json.loads((res / "stats.json").read_text(encoding="utf-8")),
        "validation": json.loads((res / "validation.json").read_text(encoding="utf-8")),
        "features": json.loads((res / "loss_patches.geojson").read_text(encoding="utf-8"))["features"],
        "hansen": read_csv(res / "hansen_comparison.csv"),
        "product_points": read_csv(res / "product_points.csv"),
        "person_labels": read_csv(res / "all_person_labels.csv"),
        "label_points": {"person": people, "ai": ai, "person_calibration": cal},
    }


def metric_text(m, what, unit="points"):
    """'0.43 [0.29–0.67], k of n points' plus 'preliminary' when the status is not 'measured'."""
    if not m or m.get("value") is None:
        return f"{what}: not measured yet"
    n = m.get("n")
    ci = f" [{m['lo']:.2f}–{m['hi']:.2f}]" if m.get("lo") is not None and m.get("hi") is not None else " (no interval)"
    kn = f", {m['k']} of {n} {unit}" if m.get("k") is not None else f", n = {n} {unit}"
    word = "" if m.get("status") == "measured" else "preliminary "
    return f"{what}: {word}{m['value']:.2f}{ci}{kn}"


def recall_text(m, what):
    if not m or m.get("value") is None or m.get("lo") is None or m.get("hi") is None:
        n = (m or {}).get("n")
        return f"{what}: not measured yet" + (f" ({n} reference-loss points so far)" if n else "")
    return metric_text(m, what, unit="reference-loss points")


def build(inp):
    s, v, feats = inp["stats"], inp["validation"], inp["features"]
    out = {}

    def put(key, value, text, source):
        out[key] = {"value": value, "text": text, "source": source}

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
        if n_in < 50:
            lines.append(f"- The ≥50-point manual validation requirement is met across {lp['person']} points labelled by people "
                         f"(sample points with a person label in `labels/`; inside the map: {n_in}).")
        lines.append("- " + recall_text(v3["recall"], "Recall of the product map") + ".")
        lines.append("- " + recall_text(v3["f1"], "F1 of the product map") + ".")
    else:
        put("validation_state", "pending_human", PENDING, "no person label inside the map in results/validation.json")
        lines.append(f"- {PENDING}")
        lines.append("- Recall and F1 of the product map: not measured yet.")

    forest = v.get("forest_mask") or []
    fm = forest[0] if forest else None
    if fm and fm["ua"].get("value") is not None:
        lines.append("- " + metric_text(fm["ua"], "Forest/non-forest mask (NDVI ≥ 0.45), user's accuracy") + "; "
                     + recall_text(fm["pa"], "producer's accuracy") + ".")
    else:
        lines.append("- Forest/non-forest mask accuracy (map-independent points labelled by people): not measured yet.")
    if inp["hansen"]:
        lines.append(f"- Comparison with Hansen GFC: `results/hansen_comparison.csv` ({len(inp['hansen'])} rows).")

    # AI reviewer: never as validation
    ai_n = src.get("ai", 0)
    agr = (v.get("agreement") or {}).get("ai_vs_people_loss") or {}
    if ai_n:
        put("ai_reviewer_v3", {"k": prec["k"], "n": prec["n"]}, f"{prec['k']} of {prec['n']} decided points",
            "results/validation.json loss[v3].precision (labels: ai)")
        agr_text = ""
        if agr.get("n"):
            agr_text = (f" On {agr['n']} calibration points labelled by both the AI and a person, they agreed on loss "
                        f"{pct(agr['raw'])} of the time (Cohen's kappa {agr['kappa']:.2f}).")
            put("ai_vs_person_loss_kappa", agr["kappa"], f"{agr['kappa']:.2f}", "results/validation.json agreement.ai_vs_people_loss")
        lines.append("")
        lines.append(f"**AI reviewer (experiment, not validation).** An AI labeller read Esri Wayback image chips of points "
                     f"inside the map and called {prec['k']} of {prec['n']} decided points real loss "
                     f"({v3['counts'].get('uncertain', 0)} more were unclear). These labels are not counted as validation "
                     f"and are published as AI labels in `labels/labels_claude_blind*.csv`.{agr_text}")

    head = [
        f"- **Funnel:** plain NDVI differencing flags {out['funnel_baseline_ha']['text']}; the woody-land rule (v2) "
        f"leaves {out['funnel_v2_ha']['text']}; the product (v3) maps **{out['loss_ha']['text']} in {out['patches']['text']} patches**.",
        f"- **By district:** Bostanlyk {out['bostanlyk_patches']['text']} patches, {out['bostanlyk_ha']['text']}; "
        f"Zaamin {out['zaamin_patches']['text']} patches, {out['zaamin_ha']['text']}.",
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
    (root / "results" / "headline.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    readme = root / "README.md"
    readme.write_text(replace_block(readme.read_text(encoding="utf-8"), block), encoding="utf-8")
    print(f"results/headline.json: {len(out)} keys; README.md numbers block rewritten "
          f"(validation state: {out['validation_state']['value']})")


if __name__ == "__main__":
    main()
