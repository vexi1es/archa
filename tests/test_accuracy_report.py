"""tools/accuracy_report.py: the accuracy report follows the numbers policy of tools/headline.py."""
import copy
import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("accuracy_report", ROOT / "tools" / "accuracy_report.py")
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


@pytest.fixture(scope="module")
def inputs():
    return report.load(ROOT)


def without_people(v):
    """The committed results before people's labels: no forest-mask or sparse-canopy value, no tier label, so that a
    test of the AI rule does not depend on what labels/ holds today (the morning run adds people's labels)."""
    for r in v.get("forest_mask", []):
        for m in ("ua", "pa", "f1"):
            r[m].update({"value": None, "lo": None, "hi": None, "status": "not_measured"})
    for r in v.get("sparse_canopy", []):
        r["missed_share"].update({"value": None, "lo": None, "hi": None, "status": "not_measured"})
    tiers = v.get("v3_precision_by_ai_tier", {})
    tiers["person_labels"] = 0
    for tier in ("high", "low"):
        if tier in tiers:
            tiers[tier].update({"value": None, "lo": None, "hi": None, "status": "not_measured", "k": 0, "n": 0})
    v["year_agreement"] = v["cause_agreement"] = {"value": None, "status": "not_measured", "n": 0}
    return v


def validation_part(text):
    return text.split("## 5. AI reviewer")[0]


def test_every_section_is_there(inputs):
    text = report.build(inputs)
    for head in ("## 1. Design in ten lines", "## 2. Results", "### 2.1 Loss maps", "### 2.2 Forest / non-forest",
                 "### 2.3 Year and cause agreement", "### 2.4 By district and zone",
                 "## 3. Comparison with Hansen Global Forest Change", "## 4. Cross-checks (not validation)",
                 "## 5. AI reviewer (experiment, not validation)", "## 6. What is not measured", "## 7. How to reproduce"):
        assert head in text, head
    assert report.build(inputs) == text  # deterministic


def test_ai_labels_never_appear_as_validation(inputs):
    v = without_people(copy.deepcopy(inputs["validation"]))
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"ai": 23}, "k": 10, "n": 23, "value": 0.4851, "lo": 0.2914, "hi": 0.6748})
    for r in v["loss_by_district"]:
        r["precision"]["labels"] = {"ai": 1}
    v["label_source"] = {"person": 0, "ai": 38}
    text = report.build({**inputs, "validation": v, "product_points": None, "person_labels": None, "validation_points": []})
    head = validation_part(text)
    assert "0.49" not in head and "10 of 23" not in head
    assert "withheld: 23 of 23 decided labels are AI-read" in head
    assert "10 of 23 decided points" in text.split("## 5. AI reviewer")[1]


def test_human_labels_are_shown_with_k_of_n_interval_and_status(inputs):
    v = copy.deepcopy(inputs["validation"])
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"person": 40}, "k": 21, "n": 40, "value": 0.5612, "lo": 0.41, "hi": 0.70,
                            "status": "measured"})
    v3["recall"].update({"value": 0.8, "lo": 0.5, "hi": 0.95, "k": 12, "n": 15, "status": "not_measured"})
    v["label_source"] = {"person": 60, "ai": 0}
    text = report.build({**inputs, "validation": v, "product_points": None, "person_labels": None})
    head = validation_part(text)
    assert "| v3, the product map | Precision | 0.56 | 21 of 40 | 0.41–0.70 | measured |" in head
    # recall is "not measured" in the scorer (amendments 1 and 20): never printed as a number
    assert "|  | Recall | – | – | – | not measured (amendments 1 and 20" in head and "| 0.80 | 12 of 15" not in head
    v3["recall"].update({"status": "measured"})
    v3["f1"].update({"value": 0.66, "lo": 0.5, "hi": 0.8, "status": "measured"})
    head = validation_part(report.build({**inputs, "validation": v, "product_points": None, "person_labels": None}))
    assert "|  | Recall | 0.80 | 12 of 15 | 0.50–0.95 | measured |" in head
    assert "Precision of the product map v3 from people's labels" not in text  # no longer listed as not measured


def test_fifty_points_are_not_called_met_without_recall_and_f1(inputs):
    """Amendment 20: at least 50 points with precision only is "partly met", never "met"."""
    v = copy.deepcopy(inputs["validation"])
    v["label_source"] = {"person": 82, "ai": 0}
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"person": 49}, "k": 30, "n": 49, "value": 0.6, "lo": 0.45, "hi": 0.73, "status": "measured"})
    lp = {**inputs["label_points"], "person": 82}
    text = report.build({**inputs, "validation": v, "label_points": lp, "product_points": None, "person_labels": None})
    assert "): partly met: at least 50 points, but only precision is measured" in text
    assert "The requirement is met." not in text and "): met:" not in text
    v3["precision"].update({"labels": {"person": 40, "ai": 9}, "status": "partly_ai_read"})
    text = report.build({**inputs, "validation": v, "label_points": lp, "product_points": None, "person_labels": None})
    assert "): not met yet: at least 50 points, but the precision of the product map from people is still" in text


def test_hansen_file_pending_or_rendered(inputs):
    text = report.build({**inputs, "hansen": None})
    assert "`results/hansen_comparison.csv`): **pending**" in text
    rows = [{"district": "Bostanlyk", "year": "2019", "archa_ha": "1.0", "hansen_ha": "2.0"}]
    text = report.build({**inputs, "hansen": rows})
    assert "| district | year | archa_ha | hansen_ha |" in text and "**pending**" not in text.split("## 4.")[0].split("## 3.")[1]


def test_hansen_comparison_states_the_source_caveats(inputs):
    if not inputs["hansen"] or "overlap_share_of_hansen" not in inputs["hansen"][0]:
        pytest.skip("results/hansen_comparison.csv of the Earth Engine comparison not present")
    sec = report.build(inputs).split("## 3. ")[1].split("## 4. ")[0]
    assert "maps 24.43 ha in both districts; 10.80 ha (44.2 %) of it lies inside v3, all of it with Hansen year 2019" in sec
    assert "Zaamin overlap 0.00 ha" in sec
    for words in ("621 of them are in one 8.84 ha patch", "Hansen therefore tests our dating for 2019 only",
                  "Zaamin has no overlap", "Hansen `treecover2000` ≥ 30 %"):
        assert words in sec, words


def test_overlap_numbers_come_from_the_patches(inputs):
    text = report.build(inputs)
    feats = inputs["features"]
    touched = sum(1 for f in feats if (f["properties"].get("hansen_overlap") or 0) > 0)
    assert f"| Patches with any Hansen loss inside | {touched} of {len(feats)} " in text
