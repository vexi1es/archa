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
    assert "Recall of the product map: not measured yet (12 reference-loss points so far)" in block
    assert "1.00" not in block
    assert "≥50-point manual validation requirement is met across" in block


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


def test_readme_block_is_replaced_in_place():
    text = "a\n<!-- numbers:start -->\nold\n<!-- numbers:end -->\nb\n"
    new = headline.replace_block(text, "NEW")
    assert new == "a\n<!-- numbers:start -->\nNEW\n<!-- numbers:end -->\nb\n"
    assert headline.replace_block(new, "NEW") == new
