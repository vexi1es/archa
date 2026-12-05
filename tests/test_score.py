"""Checks of the accuracy estimators before any real label is scored (docs/scoring_plan.md, "Tests")."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))

from archa import score  # noqa: E402


def cells_from(rows_by_stratum):
    return {h: [dict(r) for r in rows] for h, rows in rows_by_stratum.items()}


def test_identical_map_gives_one():
    cells = cells_from({"a": [{"ref": 1, "m": 1}, {"ref": 0, "m": 0}], "b": [{"ref": 1, "m": 1}, {"ref": 0, "m": 0}]})
    p, r, f = score.prf(cells, {"a": 10, "b": 90}, "m")
    assert (p, r, f) == (1.0, 1.0, 1.0)


def test_everything_mapped_gives_recall_one():
    cells = cells_from({"a": [{"ref": 1, "m": 1}, {"ref": 0, "m": 1}], "b": [{"ref": 0, "m": 1}, {"ref": 1, "m": 1}]})
    _, r, _ = score.prf(cells, {"a": 10, "b": 90}, "m")
    assert r == 1.0


def test_empty_map_gives_recall_zero():
    cells = cells_from({"a": [{"ref": 1, "m": 0}, {"ref": 0, "m": 0}]})
    p, r, _ = score.prf(cells, {"a": 10}, "m")
    assert p is None and r == 0.0


def test_weights_follow_stratum_sizes():
    # stratum a (N=100): map 1 everywhere, half are real loss; stratum b (N=900): map 0, 10 % real loss
    cells = cells_from({"a": [{"ref": 1, "m": 1}, {"ref": 0, "m": 1}],
                        "b": [{"ref": 1, "m": 0}] + [{"ref": 0, "m": 0}] * 9})
    p, r, _ = score.prf(cells, {"a": 100, "b": 900}, "m")
    assert abs(p - 0.5) < 1e-9
    assert abs(r - 50 / (50 + 90)) < 1e-9


def test_s1_split_sizes():
    design = {"P-1": {"sample": "loss", "district": "D", "stratum": 1, "N_h": 1000},
              "P-2": {"sample": "loss", "district": "D", "stratum": 6, "N_h": 300},
              "P-3": {"sample": "loss", "district": "D", "stratum": 7, "N_h": 40},
              "P-4": {"sample": "loss", "district": "D", "stratum": 4, "N_h": 5000}}
    sizes = score.substratum_sizes(design, {})
    assert sizes[("D", "S1 v3")] == 40
    assert sizes[("D", "S1 v2 only")] == 260
    assert sizes[("D", "S1 rest")] == 700
    assert sizes[("D", "S4")] == 5000


def test_primary_label_is_the_assigned_person():
    rows = [{"labeler": "asad", "source": "person"}, {"labeler": "imran", "source": "person"}, {"labeler": "claude_blind", "source": "ai"}]
    assert score.primary("P-005", rows)["labeler"] == "imran"
    assert score.primary("P-300", [rows[2]], stratum=7)["labeler"] == "claude_blind"
    assert score.primary("P-160", [rows[2]], stratum=3) is None  # the AI is primary only in S6 and S7


def test_kappa():
    k, po, n = score.cohen_kappa([("yes", "yes"), ("no", "no"), ("no", "yes"), ("no", "no")])
    assert n == 4 and abs(k - 0.5) < 1e-9 and po == 0.75
    assert score.cohen_kappa([("no", "no"), ("no", "no")])[0] is None  # undefined, not 1


def test_label_values_are_normalised():
    assert score.norm_loss("Yes") == "yes" and score.norm_loss(" да ") == "yes" and score.norm_loss("NO") == "no"
    assert score.norm_loss("") == "unclear" and score.norm_loss("maybe") == "unclear"
    assert score.norm_code("11.0") == "11" and score.norm_code(" Same ") == "same"


def test_wilson_interval():
    lo, hi = score.wilson(9, 17)
    assert 0.30 < lo < 0.32 and 0.73 < hi < 0.75


def test_juniper_share_is_a_domain_ratio():
    # stratum a (N=100): 1 juniper point of 4, missed; stratum b (N=100): 1 juniper of 4, found
    rows = lambda miss: [{"jun": 1, "miss": miss}] + [{"jun": 0, "miss": 0}] * 3
    t_jun, t_miss, _ = score.totals({"a": rows(1), "b": rows(0)}, {"a": 100, "b": 100}, "jun", "miss")
    assert t_miss / t_jun == 0.5


def test_label_years():
    assert score.label_years("2019-2022") == (2019, 2022) and score.label_years("2021") == (2021, 2021)
    assert score.label_years("") is None
