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


# ---------- added after the 5 Dec review ----------

def rows(tp=0, fp=0, fn=0, tn=0):
    return [{"ref": 1, "m": 1}] * tp + [{"ref": 0, "m": 1}] * fp + [{"ref": 1, "m": 0}] * fn + [{"ref": 0, "m": 0}] * tn


def test_constant_f1_does_not_crash():
    # no true positive in the sample and loss found elsewhere: F1 is 0 in every bootstrap replicate
    pm, rm, fm, counts = score.map_metrics({"a": rows(fn=3), "b": rows(fp=3)}, {"a": 100, "b": 100}, "m")
    assert fm["value"] == 0.0 and fm["lo"] is None and counts["misses"] == 3


def test_interval_contains_the_weighted_estimate():
    # all-yes small cell, all-no big cell: the value is weighted, so the interval must not come from raw counts
    pm, _, _, _ = score.map_metrics({"a": rows(tp=3), "b": rows(fp=5)}, {"a": 100, "b": 9900}, "m")
    assert abs(pm["value"] - 0.01) < 1e-9 and pm["lo"] <= pm["value"] <= pm["hi"]
    assert pm["hi"] > 0.3  # 0 of 5 in 99 % of the map cannot give a narrow interval


def test_whole_cell_interval_is_wilson_for_one_cell():
    lo, hi = score.whole_cell_ci({"a": rows(tp=9, fp=8), "b": rows(tn=18)}, {"a": 3510, "b": 1000000}, "m")
    assert (round(lo, 4), round(hi, 4)) == tuple(round(x, 4) for x in score.wilson(9, 17))


def test_recall_from_points_drawn_inside_the_map_is_not_measured():
    cells = {"S1 v3": rows(tp=9, fp=8), "S4": rows(tn=18)}
    _, rm, fm, _ = score.map_metrics(cells, {"S1 v3": 3510, "S4": 2891712}, "m", unclear={}, strict_recall=True)
    # amendments 1 and 20: fewer than 10 loss points found outside the map, so recall and F1 are not measured
    assert rm["value"] == 1.0 and rm["status"] == "not_measured" and fm["status"] == "not_measured"
    assert rm["floor"] < 0.01  # 0 of 18 in a stratum 800 times larger than the map leaves recall open


def test_tuning_box_cell_scores_only_v3():
    """Amendment 18: S8 ("Bostanlyk TZ") is drawn inside v3 only; it never enters the baseline, v2 or Hansen."""
    assert score.in_frame((score.TZ, "S1 v3"), "v3")
    assert not any(score.in_frame((score.TZ, "S1 v3"), k) for k in ("base", "v2", "hansen_loss"))
    assert all(score.in_frame(("Bostanlyk", "S1 v3"), k) for k in ("base", "v2", "v3", "hansen_loss"))


def test_ai_read_numbers_are_never_measured():
    """Amendment 19: labels by source on precision, recall and F1; any AI-read label changes the status."""
    def src(rs, s):
        return [{**r, "src": s} for r in rs]
    cells = {"a": src(rows(tp=9, fp=8), "ai") + src(rows(tn=5), "person")}
    pm, rm, fm, _ = score.map_metrics(cells, {"a": 1000}, "m")
    # precision: points inside the map; recall and F1: every decided point of the frame
    assert pm["labels"] == {"ai": 17} and rm["labels"] == {"ai": 17, "person": 5} and fm["labels"] == rm["labels"]
    assert pm["status"] == "measured"  # what the sample size alone gives
    score.mark_ai(pm)
    assert pm["status"] == "ai_read" and pm["status_n"] == "measured" and pm["value"] is not None
    mixed = {"value": 0.5, "status": "measured", "labels": {"person": 60, "ai": 1}}
    assert score.mark_ai(mixed)["status"] == "partly_ai_read"
    people = {"value": 0.5, "status": "n_too_small", "labels": {"person": 8}}
    assert score.mark_ai(people)["status"] == "n_too_small" and "status_n" not in people
    off = {"value": 1.0, "status": "not_measured", "labels": {"ai": 3}}
    assert score.mark_ai(off)["status"] == "not_measured"  # not measured at all stays not measured


def test_unclear_bounds():
    cells = {"S1 v3": rows(tp=9, fp=8)}
    unclear = {"S1 v3": [{"m": 1}] * 8}
    pm, _, _, counts = score.map_metrics(cells, {"S1 v3": 3510}, "m", unclear=unclear, strict_recall=True)
    assert pm["worst"] == 0.36 and pm["best"] == 0.68 and counts["uncertain"] == 8


def test_table_formats(tmp_path):
    body = "point_id;loss_2018_2025;class_2025;class_2018\nP-154;да;41;same\n"
    for name, data in (("a.csv", body.encode("cp1251")), ("b.csv", b"\xef\xbb\xbf" + body.replace(";", ",").encode("utf-8")),
                       ("c.csv", body.replace(";", "\t").encode("utf-16")), ("d.csv", ("sep=;\n" + body).encode("utf-8"))):
        (tmp_path / name).write_bytes(data)
        r = score.read_table(tmp_path / name)
        assert r[0]["point_id"] == "P-154" and score.norm_loss(r[0]["loss_2018_2025"]) == "yes", name


def test_label_files_are_read_loudly(tmp_path, monkeypatch):
    monkeypatch.setattr(score.config, "LABELS", tmp_path)
    (tmp_path / "labels_imran.csv").write_text(
        "point_id,class_2025,class_2018,loss_2018_2025,labeler\n"
        "Р-154,41,same,no,Imran\n"      # Cyrillic letter in the id
        "p-155,41,,No change,Imran\n"   # empty class_2018, unknown loss word
        "P-156,41,same,no,Imran\nP-156,41,same,yes,Imran\n"  # the same point twice
        "X-1,41,same,no,Imran\n", encoding="utf-8")
    (tmp_path / "labels_s7_final.csv").write_text(
        "point_id,class_2025,class_2018,loss_2018_2025,labeler\nP-282,12,same,yes,claude_blind\n", encoding="utf-8")
    (tmp_path / "labels_azamat_vs_claude.csv").write_text(
        "point_id,class_2025,class_2018,loss_2018_2025,labeler\nP-200,41,same,no,Azamat\n", encoding="utf-8")
    (tmp_path / "labels_claude_blind.csv").write_text(
        "point_id,class_2025,class_2018,loss_2018_2025\nP-201,41,same,no\n", encoding="utf-8")
    notes = []
    labels, _ = score.read_labels(notes)
    assert set(labels) == {"P-154", "P-155", "P-156", "P-200", "P-201", "P-282"}
    assert labels["P-156"][0]["loss"] == "yes" and labels["P-155"][0]["loss"] == "unclear"
    assert labels["P-282"][0]["source"] == "ai"  # by the labeller name, although the file name has no "claude"
    assert labels["P-200"][0]["source"] == "person"  # a person's file, although its name has "claude"
    assert labels["P-201"][0]["source"] == "ai"  # no labeller column: the file name decides
    text = " | ".join(notes)
    assert "no change" in text and "class_2018" in text and "twice" in text and "X-1" in text


def test_map_reaching_into_an_unlabelled_stratum_is_flagged():
    design = {"P-1": {"sample": "loss", "district": "D", "stratum": 1}, "P-2": {"sample": "loss", "district": "D", "stratum": 7},
              "P-3": {"sample": "loss", "district": "E", "stratum": 2}}
    maps_at = {"P-1": {"base": 1, "v2": 0, "v3": 0, "hansen_loss": 0}, "P-2": {"base": 1, "v2": 1, "v3": 1, "hansen_loss": 0},
               "P-3": {"base": 0, "v2": 0, "v3": 0, "hansen_loss": 1}}
    empty = {("D", "S1 rest"), ("E", "S2")}  # no decided label there
    assert score.unchecked_strata(design, maps_at, empty, "base") == [("D", "S1 rest")]
    assert score.unchecked_strata(design, maps_at, empty, "v3") == []
    assert score.unchecked_strata(design, maps_at, empty, "hansen_loss", "D") == []
    assert score.unchecked_strata(design, maps_at, empty, "hansen_loss", "E") == [("E", "S2")]


def test_loss_strata_sizes_are_true_pixels(monkeypatch):
    pts = score.read_design()
    z1 = next(p for p in pts.values() if p["sample"] == "loss" and p["district"] == "Zaamin" and p["stratum"] == 1)
    # results/stats.json: the Zaamin baseline loss is 13,222.4 ha = 1,322,240 true 10 m pixels (frame = whole district)
    assert abs(z1["N_h"] / 1322240 - 1) < 0.01 and z1["N_h_file"] == 1732481
