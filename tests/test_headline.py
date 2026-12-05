"""tools/headline.py: one source for the headline numbers, and the rules of the README numbers block."""
import copy
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("headline", ROOT / "tools" / "headline.py")
headline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(headline)


@pytest.fixture(scope="module")
def inputs():
    return headline.load(ROOT)


def without_people(v):
    """The committed results before people's labels (forest mask, tiers), whatever labels/ holds today."""
    for r in v.get("forest_mask", []):
        for m in ("ua", "pa", "f1"):
            r[m].update({"value": None, "lo": None, "hi": None, "status": "not_measured"})
    v.get("v3_precision_by_ai_tier", {})["person_labels"] = 0
    return v


def test_numbers_come_from_the_results(inputs):
    out, _ = headline.build(inputs)
    stats = json.loads((ROOT / "results" / "stats.json").read_text(encoding="utf-8"))
    assert out["loss_ha"]["value"] == stats["summary"]["loss_ha"]
    assert out["patches"]["value"] == stats["summary"]["patches"]
    assert out["funnel_baseline_ha"]["text"] == "34,305 ha"
    assert out["funnel_v2_ha"]["text"] == "2,299 ha"
    assert out["bostanlyk_patches"]["value"] + out["zaamin_patches"]["value"] == out["patches"]["value"]
    assert abs(sum(out[f"cause_{c}_ha"]["value"] for c in headline.CAUSE_ORDER) - out["loss_ha"]["value"]) < 0.05
    for key, item in out.items():
        assert {"value", "text", "source"} <= item.keys(), key


def test_ai_labels_never_appear_as_validation(inputs):
    v = without_people(copy.deepcopy(inputs["validation"]))
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"]["labels"] = {"ai": 23}
    out, block = headline.build({**inputs, "validation": v, "product_points": None, "person_labels": None,
                                 "validation_points": []})
    assert out["validation_state"]["value"] == "pending_human"
    assert "v3_precision_human" not in out
    validation_part = block.split("**AI reviewer")[0]
    assert "scheduled for 6 Dec" in validation_part
    assert "10 of 23" not in validation_part and "0.49" not in validation_part
    assert "experiment, not validation" in block
    assert "1.00" not in block


def test_human_labels_not_measured_are_preliminary_with_n(inputs):
    v = without_people(copy.deepcopy(inputs["validation"]))
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"person": 30}, "k": 12, "n": 30, "value": 0.4, "lo": 0.25, "hi": 0.58,
                            "status": "n_too_small"})
    v3["recall"].update({"value": 1.0, "lo": None, "hi": None, "n": 12})
    out, block = headline.build({**inputs, "validation": v, "product_points": None, "person_labels": None,
                                 "validation_points": []})
    assert out["validation_state"]["value"] == "human"
    assert "preliminary precision by area 0.40, 95 % interval 0.25–0.58" in block
    assert "12 of 30 blind human points inside the map are real loss" in block
    assert out["v3_precision_human"]["value"] == 0.4  # the area estimate, the value its interval belongs to
    assert "Recall and F1 of the product map from people: not measured, because the plan counts them" in block
    assert out["human_v3_recall"]["value"] is None and out["human_v3_f1"]["value"] is None
    assert "1.00" not in block
    # amendment 20: the task's 50-point line never says "met" while recall and F1 are not measured
    assert "Manual validation (the task asks for at least 50 points reporting precision, recall and F1): " in block
    assert "requirement is met" not in block and "): met:" not in block


def test_requirement_is_met_only_with_recall_and_f1_measured():
    assert "): partly met: at least 50 points, but only precision is measured" in headline.requirement_text(82, 49, True, False)
    assert "): not met yet: at least 50 points, but the precision" in headline.requirement_text(82, 49, False, False)
    assert "): not met yet: 40 points so far" in headline.requirement_text(40, 30, True, True)
    assert "): met: precision, recall and F1" in headline.requirement_text(82, 49, True, True)
    assert "decided inside the map: 49" in headline.requirement_text(82, 49, True, False)
    assert [headline.requirement_state(*a) for a in ((82, True, True), (82, True, False), (82, False, False), (40, True, True))] \
        == ["met", "partly_met", "not_met", "not_met"]


def test_ai_reviewer_counts_only_the_ai_labels(inputs):
    """Amendment 19: with a partly AI-read precision, the AI paragraph never credits people's labels to the AI."""
    v = without_people(copy.deepcopy(inputs["validation"]))
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"person": 40, "ai": 13}, "k": 25, "n": 53, "value": 0.5, "status": "partly_ai_read"})
    rows = ([{"label_source": "ai", "v3": "1", "v3_category": c} for c in ["correct"] * 6 + ["false alarm"] * 7 + ["unclear"] * 3]
            + [{"label_source": "person", "v3": "1", "v3_category": "correct"}] * 19)
    out, block = headline.build({**inputs, "validation": v, "validation_points": rows, "product_points": None, "person_labels": None})
    assert "25 of 53" not in block
    assert "that people have not labelled yet and called 6 of 13 decided points real loss (3 more were unclear)" in block
    assert out["ai_reviewer_v3"]["value"] == {"k": 6, "n": 13}


def test_five_counts_from_the_tally(inputs):
    pp = [{"point_id": "P-1", "person": "yes"}, {"point_id": "P-2", "person": "yes"}, {"point_id": "P-3", "person": "no"},
          {"point_id": "P-4", "person": "unclear"}]
    reads = [{"point_id": "P-1"}, {"point_id": "P-1"}, {"point_id": "P-2"}, {"point_id": "P-3"}]
    out, block = headline.build({**inputs, "product_points": pp, "person_labels": reads})
    assert [out[f"v3_points_{k}"]["value"] for k in ("yes", "no", "unclear", "yes_read_once", "yes_read_twice")] == [2, 1, 1, 1, 1]
    assert "| yes | no | unclear | yes read once | yes read twice |" in block


def test_ai_second_opinion_from_the_evidence_file(inputs):
    """The AlphaEarth tier and the Dynamic World drop come from results/patch_ai_evidence.csv, sit in their own
    paragraph marked "not validation", and point to people's tier precision only when people's labels exist."""
    v = without_people(copy.deepcopy(inputs["validation"]))
    out, block = headline.build({**inputs, "validation": v, "product_points": None, "person_labels": None,
                                 "validation_points": []})
    ev = inputs["ai_evidence"]
    high = [r for r in ev if r["ai_tier"] == "high"]
    assert out["ai_second_opinion"]["value"]["patches"] == len(high) == out["ai_tier_patches"]["value"]
    assert out["ai_second_opinion"]["value"]["ha"] == out["ai_tier_ha"]["value"]
    assert out["dw_drop_patches"]["value"] == sum(float(r["dw_trees_drop"]) >= 0.10 for r in ev)
    para = next(x for x in block.split("\n") if x.startswith("**AI second opinion (not validation).**"))
    assert f"{len(high)} of {len(ev)} sites" in para and "rule fixed before the human check" in para
    assert "by tier: see Validation above" not in para
    assert "people confirm" not in block and "precision" not in para.lower()

    # people's labels by tier exist: the Validation list carries them, the paragraph points there
    t = v["v3_precision_by_ai_tier"]
    t["person_labels"] = 9
    t["high"].update({"k": 6, "n": 8, "value": 0.75, "lo": 0.4, "hi": 0.93, "status": "n_too_small", "line": "x"})
    out, block = headline.build({**inputs, "validation": v, "product_points": None, "person_labels": None,
                                 "validation_points": []})
    assert "people confirm 6 of 8 decided points in the high tier" in block.split("**AI second opinion")[0]
    assert "by tier: see Validation above" in block


def test_ai_second_opinion_absent_without_the_file(inputs):
    out, block = headline.build({**inputs, "ai_evidence": None})
    assert "AI second opinion" not in block and "ai_second_opinion" not in out


def test_hansen_agreement_by_area(inputs):
    if not inputs["hansen"] or "overlap_ha" not in inputs["hansen"][0]:
        pytest.skip("results/hansen_comparison.csv of the Earth Engine comparison not present")
    out, block = headline.build(inputs)
    ag = out["hansen_agreement"]["value"]
    b = ag["both"]
    assert b["precision_like"] == round(b["overlap_ha"] / b["ours_ha"], 4)
    assert b["recall_like"] == round(b["overlap_ha"] / b["hansen_ha"], 4)
    assert b["f1_like"] == round(2 * b["overlap_ha"] / (b["ours_ha"] + b["hansen_ha"]), 4)
    assert (b["overlap_ha"], b["ours_ha"], b["hansen_ha"]) == (10.8, 93.21, 24.43)
    line = next(x for x in block.split("\n") if x.startswith("- Agreement with Hansen GFC 2019–2024"))
    for words in ("Hansen is not ground truth", "one of v3's tree priors", "precision-like 11.6 %", "recall-like 44.2 %",
                  "F1-like 18.4 %", "Zaamin 0 of 5.68 ha"):
        assert words in line, words


def test_no_recall_number_without_the_plan_and_no_v2_screening(inputs):
    out, block = headline.build(inputs)
    assert "v2_screening" not in out
    v = without_people(copy.deepcopy(inputs["validation"]))
    v["label_source"] = {"person": 60, "ai": 0}
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"person": 40}, "k": 21, "n": 40, "value": 0.56, "lo": 0.41, "hi": 0.7, "status": "measured"})
    v3["recall"].update({"value": 0.83, "lo": 0.5, "hi": 0.95, "k": 5, "n": 6, "status": "n_too_small"})
    v3["f1"].update({"value": 0.67, "lo": 0.4, "hi": 0.8, "status": "n_too_small"})
    out, block = headline.build({**inputs, "validation": v, "product_points": None, "person_labels": None, "validation_points": []})
    assert out["human_v3_recall"]["value"] is None and "0.83" not in block and "0.67" not in block
    assert "not measured, because the plan counts them as measured only with at least 10 loss points" in block
    for m in ("recall", "f1"):
        v3[m]["status"] = "measured"
    out, block = headline.build({**inputs, "validation": v, "product_points": None, "person_labels": None, "validation_points": []})
    assert out["human_v3_recall"]["value"]["value"] == 0.83
    assert "Recall of the product map (outside the tuning box plus 500 m, amendment 18): 0.83" in block


def test_inside_protected_areas_from_the_patches(inputs):
    out, block = headline.build(inputs)
    props = [f["properties"] for f in inputs["features"]]
    inside = [p for p in props if p.get("protected_area")]
    assert out["inside_protected_sites"]["value"] == len(inside)
    assert abs(out["inside_protected_ha"]["value"] - sum(p["area"] for p in inside)) < 0.01
    by = out["inside_protected_by_area"]["value"]
    assert sum(x["sites"] for x in by.values()) == len(inside)
    assert out["inside_protected_pct"]["value"] == round(out["inside_protected_ha"]["value"] / out["loss_ha"]["value"], 2) or \
        abs(out["inside_protected_pct"]["value"] - sum(p["area"] for p in inside) / sum(p["area"] for p in props)) < 1e-3
    line = next(x for x in block.split("\n") if x.startswith("- **Inside protected areas, by OSM outlines:**"))
    assert "not that the clearing is unlawful" in line


def test_readme_block_is_replaced_in_place():
    text = "a\n<!-- numbers:start -->\nold\n<!-- numbers:end -->\nb\n"
    new = headline.replace_block(text, "NEW")
    assert new == "a\n<!-- numbers:start -->\nNEW\n<!-- numbers:end -->\nb\n"
    assert headline.replace_block(new, "NEW") == new
