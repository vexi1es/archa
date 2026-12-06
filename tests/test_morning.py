"""The morning plumbing: tally_blind_batch reading and counting, headline people fields, morning_update helpers,
the scorer's UTF-8 output. No Earth Engine; synthetic sheets only, in a temporary folder."""
import copy
import csv
import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "pipeline"))


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "tools" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


tally = load("tally_blind_batch")
headline = load("headline")
morning = load("morning_update")


# ---------- tally: reading and counting

def test_tally_reads_excel_cp1251_semicolon_and_sep_line(tmp_path):
    p = tmp_path / "s.csv"
    text = 'sep=;\r\npoint_id;loss_2018_2025;comment\r\nr 7;Да.;"две\r\nстроки"\r\n;;\r\nR-008;нет;\r\n'
    p.write_bytes(text.encode("cp1251"))
    rows = tally.read(p)
    assert [r["point_id"] for r in rows] == ["r 7", "R-008"]
    assert tally.norm_id(rows[0]["point_id"]) == "R-007"
    assert [tally.loss(r["loss_2018_2025"]) for r in rows] == ["yes", "no"]
    assert "строки" in rows[0]["comment"]


def test_tally_reads_answers_as_the_scorer_does():
    from archa import score

    for raw in ("Yes.", "yes!", " да ", "НЕТ;", "no.", "?", "unclear", "", "maybe", "ha", "yo'q"):
        assert tally.loss(raw) == score.norm_loss(raw), raw


def test_counting_rule():
    assert tally.counting_of(["yes"]) == "yes"
    assert tally.counting_of(["yes", "yes"]) == "yes"
    assert tally.counting_of(["yes", "no"]) == "unclear"
    assert tally.counting_of(["yes", "unclear"]) == "unclear"
    assert tally.counting_of(["no", "unclear"]) == "no"
    assert tally.counting_of(["unclear"]) == "unclear"
    assert tally.counting_of([]) is None


def test_given_name_wins_over_the_labeler_column():
    assert tally.split_sheet_arg("asad=x/y.csv") == ("asad", "x/y.csv")
    assert tally.split_sheet_arg("x/y.csv") == (None, "x/y.csv")


def fake_kit(tmp_path):
    """A kit of 4 batch points: P-282 and P-312 inside v3, P-258 inside v3, P-252 a control (real ids of the repo)."""
    kit = tmp_path / "kit"
    kit.mkdir()
    key = [("R-001", "P-282", "in_v3", "S7", "Bostanlyk", "A"), ("R-002", "P-312", "s8", "S8", "Bostanlyk", "AB"),
           ("R-003", "P-258", "in_v3", "S6", "Zaamin", "B"), ("R-004", "P-262", "control", "S6", "Bostanlyk", "AB")]
    strata = {r["point_id"]: r for f in ("validation_loss_v3_strata.csv", "validation_loss_extra_strata.csv",
                                         "validation_loss_v3_tz_strata.csv")
              for r in csv.DictReader(open(ROOT / "labels" / f, encoding="utf-8-sig"))}
    with open(kit / "batch_key.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["r_id", "point_id", "group", "sample", "district", "lon", "lat", "split2", "split3"])
        for rid, pid, g, s, d, sp in key:
            w.writerow([rid, pid, g, s, d, strata[pid]["lon"], strata[pid]["lat"], sp, sp])
    (kit / "validation_loss_v3_tz_strata.csv").write_bytes((ROOT / "labels" / "validation_loss_v3_tz_strata.csv").read_bytes())
    return kit


def sheet(path, rows, labeler=""):
    with open(path, "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["point_id", "loss_2018_2025", "labeler", "comment"])
        for pid, ans in rows:
            w.writerow([pid, ans, labeler, ""])
    return path


def test_tally_writes_the_counted_value_and_names(tmp_path, capsys):
    kit = fake_kit(tmp_path)
    a = sheet(tmp_path / "a.csv", [("R-001", "Да."), ("R-002", "yes"), ("R-004", "no")], labeler="Asad R.")
    b = sheet(tmp_path / "b.csv", [("r-2", "нет"), ("R-003", "yes!"), ("R-004", "no")])
    tally.main([str(ROOT), str(kit), f"asad={a}", f"azamat={b}"])
    rows = {r["point_id"]: r for r in csv.DictReader(open(kit / "unblinded" / "labels_people_recheck.csv", encoding="utf-8"))}
    s8 = {r["point_id"]: r for r in csv.DictReader(open(kit / "unblinded" / "labels_people_s8.csv", encoding="utf-8"))}
    assert rows["P-282"]["loss_2018_2025"] == "yes" and rows["P-282"]["labeler"] == "asad"
    assert rows["P-258"]["loss_2018_2025"] == "yes"  # 'yes!' is read as the scorer reads it
    assert s8["P-312"]["loss_2018_2025"] == "unclear"  # yes against no
    pp = {r["point_id"]: r["person"] for r in csv.DictReader(open(kit / "unblinded" / "product_points.csv", encoding="utf-8"))}
    assert pp == {"P-282": "yes", "P-312": "unclear", "P-258": "yes"}
    labs = list(csv.DictReader(open(kit / "unblinded" / "all_person_labels.csv", encoding="utf-8")))
    assert {r["labeler"] for r in labs} == {"asad", "azamat"}


def test_second_pass_gives_each_yes_to_another_person(tmp_path):
    kit = fake_kit(tmp_path)
    a = sheet(tmp_path / "a.csv", [("R-001", "yes"), ("R-002", "no")])
    b = sheet(tmp_path / "b.csv", [("R-003", "yes"), ("R-004", "no")])
    tally.main([str(ROOT), str(kit), f"asad={a}", f"azamat={b}", "--second-pass"])
    sp = {who: [r["point_id"] for r in csv.DictReader(open(kit / "second_pass" / f"second_pass_{who}.csv", encoding="utf-8-sig"))]
          for who in ("asad", "azamat")}
    assert "R-001" in sp["azamat"] and "R-003" in sp["asad"]
    assert "R-001" not in sp["asad"] and "R-003" not in sp["azamat"]


# ---------- morning_update helpers

def test_person_of_file_names():
    assert morning.person_of("batch3_A_asad.csv") == "asad"
    assert morning.person_of("second_pass_imran_done.csv") == "imran"
    assert morning.person_of("team_second_azamat_done.csv") == "azamat"
    assert morning.person_of("batch3_B.csv") is None


def test_check_sheet_reports_unknown_conflicts_and_odd_values(tmp_path):
    p = sheet(tmp_path / "x.csv", [("R-001", "yes"), ("R-001", "no"), ("R-002", "yes?"), ("R-999", "no"), ("R-003", "")])
    errors, warnings = [], []
    ans = morning.check_sheet({"name": "asad", "path": p, "role": "first"}, {"R-001", "R-002", "R-003"},
                              {"R-001", "R-002", "R-003", "R-004"}, errors, warnings)
    assert ans == {"R-001": "yes", "R-002": "yes?"}
    assert any("R-999" in e for e in errors)
    assert any("different answers" in w and "R-001" in w for w in warnings)
    assert any("'yes?'" in w for w in warnings)
    assert any("R-003" in w and "R-004" in w for w in warnings)


def test_check_sheet_refuses_an_ai_labeller(tmp_path):
    p = sheet(tmp_path / "x.csv", [("R-001", "yes")], labeler="claude")
    errors = []
    morning.check_sheet({"name": "asad", "path": p, "role": "first"}, {"R-001"}, None, errors, [])
    assert any("AI labeller" in e for e in errors)


def test_team_labels_apply_the_second_reading(tmp_path):
    f1 = sheet(tmp_path / "t1.csv", [("P-154", "yes"), ("P-155", "no"), ("p_156", "yes")])
    f2 = sheet(tmp_path / "t2.csv", [("P-154", "yes"), ("P-156", "no"), ("P-155", "")])
    by = morning.team_labels([{"name": "imran", "path": f1, "role": "team_first"},
                              {"name": "asad", "path": f2, "role": "team_second"}])
    assert [w for w, _, _ in by["P-154"]] == ["imran", "asad"]
    assert len(by["P-155"]) == 1  # an empty second answer is no reading
    assert tally.counting_of([a for _, a, _ in by["P-156"]]) == "unclear"


# ---------- headline people fields

@pytest.fixture(scope="module")
def inputs():
    return headline.load(ROOT)


def vp_row(pid, stratum, v2, v3, cat, src="person", lon="70.0", lat="41.6"):
    return {"point_id": pid, "design_stratum": str(stratum), "v2": str(v2), "v3": str(v3), "v3_category": cat,
            "label_source": src, "lon": lon, "lat": lat}


def test_people_fields_pending_without_people(inputs):
    v = copy.deepcopy(inputs["validation"])
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"]["labels"] = {"ai": 23}
    for r in v["forest_mask"]:
        r["ua"]["value"] = None
    v.get("v3_precision_by_ai_tier", {})["person_labels"] = 0
    out, _ = headline.build({**inputs, "validation": v, "validation_points": [vp_row("P-282", 7, 1, 1, "correct", "ai")],
                             "product_points": None, "person_labels": None})
    for key in ("human_v3_precision", "human_v3_counts", "forest_mask_person", "ai_tier_person", "false_alarm_example"):
        assert out[key]["value"] is None and out[key]["text"].startswith("pending"), key
    assert out["ai_tier_patches"]["value"] == 122 and abs(out["ai_tier_ha"]["value"] - 72.37) < 0.01
    assert out["draw_area_counts"]["value"]["sites"] > 0


def test_people_fields_from_person_labels(inputs):
    v = copy.deepcopy(inputs["validation"])
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"person": 3}, "k": 2, "n": 3, "value": 0.61, "lo": 0.2, "hi": 0.9, "status": "measured"})
    feats = inputs["features"]
    big = max(feats, key=lambda f: f["properties"]["area"])
    ring = big["geometry"]["coordinates"][0] if big["geometry"]["type"] == "Polygon" else big["geometry"]["coordinates"][0][0]
    from shapely.geometry import shape

    c = shape(big["geometry"]).representative_point()
    vps = [vp_row("P-282", 7, 1, 1, "correct"), vp_row("P-283", 7, 1, 1, "correct"),
           vp_row("P-284", 7, 1, 1, "false alarm", lon=str(c.x), lat=str(c.y)), vp_row("P-285", 7, 1, 1, "unclear"),
           vp_row("P-262", 6, 1, 0, "correct negative"), vp_row("P-263", 6, 1, 0, "miss"), vp_row("P-290", 7, 1, 1, "correct", "ai")]
    pp = [{"point_id": "P-282", "person": "yes"}, {"point_id": "P-283", "person": "yes"}]
    reads = [{"point_id": "P-282"}, {"point_id": "P-282"}, {"point_id": "P-283"}]
    out, block = headline.build({**inputs, "validation": v, "validation_points": vps, "product_points": pp, "person_labels": reads,
                                 "person_comments": {"P-284": ["Trees still standing on the 2024-08 image. [batch id R-011]"]}})
    hp = out["human_v3_precision"]["value"]
    assert (hp["k"], hp["n"], hp["lo"], hp["hi"], hp["status"]) == (2, 3, 0.2, 0.9, "measured")
    assert "2 of 3" in out["human_v3_precision"]["text"] and "points" in out["human_v3_precision"]["text"]
    cnt = out["human_v3_counts"]["value"]
    assert (cnt["confirmed_loss"], cnt["false_alarm"], cnt["unclear"], cnt["missed_loss"], cnt["correct_no_loss"]) == (2, 1, 1, 1, 1)
    assert (cnt["yes_read_once"], cnt["yes_read_twice"]) == (1, 1)
    fa = out["false_alarm_example"]["value"]
    assert fa["id"] == big["properties"]["id"] and fa["label"] == "Trees still standing on the 2024-08 image"
    assert "Controls (points inside v2 but outside v3" in block
    assert ring  # the geometry was usable


def test_mixed_ai_labels_give_a_preliminary_people_only_number(inputs):
    v = copy.deepcopy(inputs["validation"])
    v3 = next(r for r in v["loss"] if r["version"] == "v3")
    v3["precision"].update({"labels": {"person": 2, "ai": 1}, "k": 2, "n": 3})
    vps = [vp_row("P-282", 7, 1, 1, "correct"), vp_row("P-283", 7, 1, 1, "false alarm"), vp_row("P-290", 7, 1, 1, "correct", "ai")]
    out, _ = headline.build({**inputs, "validation": v, "validation_points": vps, "product_points": None, "person_labels": None})
    hp = out["human_v3_precision"]["value"]
    assert (hp["k"], hp["n"], hp["status"]) == (1, 2, "preliminary")  # the AI-read point is not counted


def test_forest_mask_withheld_when_ai_labels_sit_on_types(inputs):
    v = copy.deepcopy(inputs["validation"])
    fm = v["forest_mask"][0]
    fm["ua"].update({"value": 0.9, "lo": 0.8, "hi": 0.95, "status": "measured"})
    fm["pa"].update({"value": 0.8})
    fm["f1"].update({"value": 0.85})
    fm["counts"].update({"correct": 40, "false_alarms": 4, "misses": 10, "correct_negatives": 90})
    out, _ = headline.build({**inputs, "validation": v, "ai_on_types": 0})
    assert out["forest_mask_person"]["value"]["n"] == 144 and out["forest_mask_person"]["value"]["precision"] == 0.9
    out, _ = headline.build({**inputs, "validation": v, "ai_on_types": 3})
    assert out["forest_mask_person"]["value"] is None


def test_draw_area_matches_the_storyboard_polygon_when_present():
    sb = ROOT.parent / "TEAM" / "pitch" / "video" / "storyboard.json"
    if not sb.exists():
        pytest.skip("storyboard not next to the repository")
    step = next(s for s in json.loads(sb.read_text(encoding="utf-8"))["steps"] if s["id"] == "draw")
    poly = step["url"].split("area=poly:")[1].split("&")[0]
    assert [tuple(float(x) for x in p.split(",")) for p in poly.split(";")] == [tuple(p) for p in headline.DRAW_AREA["polygon"]]
    assert "years=%d-%d" % headline.DRAW_AREA["years"] in step["url"]


# ---------- scorer output

def test_label_years_reads_the_window_of_the_labelling_rule():
    from archa import score

    assert score.label_years("2017-07..2022-09") == (2017, 2022)
    assert score.label_years("2017-2022") == (2017, 2022)
    assert score.label_years("2019") == (2019, 2019)
    assert score.label_years("2018–2020") == (2018, 2020)
    assert score.label_years("") is None and score.label_years("unclear") is None



def test_scorer_writes_utf8_without_escapes(tmp_path):
    from archa import score

    out = tmp_path / "validation.json"
    score.score(out_path=out)
    data = out.read_bytes()
    assert "Stage A (NDVI ≥ 0.45)".encode("utf-8") in data
    assert b"\\u2265" not in data and b"\r\n" not in data
    json.loads(data.decode("utf-8"))
    # QA 3 F-10: the points file is LF too, so `git status` stays clean after `archa score` on Windows
    pts = out.with_name("validation_points.csv").read_bytes()
    assert b"\r\n" not in pts and pts.count(b"\n") > 10


# ---------- QA 3 of 6 Dec (morning chain on a clean clone)

def test_missing_first_sheet_is_an_error():
    """F-1: a lost first-pass sheet, or a second reading without the same person's first sheet, stops step 1."""
    parts = {"A": {"R-001"}, "B": {"R-002"}, "C": {"R-003"}}
    sheets = [{"role": "first", "name": "asad", "part": "A"}, {"role": "first", "name": "azamat", "part": "B"},
              {"role": "second", "name": "imran"}, {"role": "second", "name": "asad"}]
    errs = morning.coverage_errors(sheets, parts)
    assert any(e.startswith("part C has no first-pass sheet") for e in errs)
    assert any(e.startswith("second imran: a second reading but no first-pass sheet") for e in errs)
    assert not any("second asad" in e for e in errs)
    full = sheets[:2] + [{"role": "first", "name": "imran", "part": "C"}] + sheets[2:]
    assert morning.coverage_errors(full, parts) == []


def test_name_from_the_labeler_column(tmp_path):
    """F-6: asad_otvety.csv with labeler asad is asad's sheet; every disagreement is a warning."""
    morning.NAME_NOTES.clear()
    assert morning.name_of(sheet(tmp_path / "asad_otvety.csv", [("R-001", "yes")], labeler="asad")) == "asad"
    assert morning.name_of(sheet(tmp_path / "batch3_A_asad.csv", [("R-001", "yes")], labeler="Asad R.")) == "asad"
    assert morning.name_of(sheet(tmp_path / "batch3_B_azamat.csv", [("R-001", "yes")])) == "azamat"
    assert morning.name_of(sheet(tmp_path / "x_bobur.csv", [("R-001", "yes")], labeler="bobomurod")) == "bobomurod"
    assert morning.name_of(tmp_path / "anything.csv", "imran") == "imran"  # a given name wins
    assert len(morning.NAME_NOTES) == 3 and "counted as 'asad'" in morning.NAME_NOTES[0]


def test_first_pass_stop_text_for_a_folder(tmp_path, capsys):
    """F-7: with --dir the STOP after the first pass says: same folder, same command (no --second)."""
    kit = fake_kit(tmp_path)
    d = tmp_path / "sheets"
    d.mkdir()
    sheet(d / "batch3_A_asad.csv", [("R-001", "yes"), ("R-002", "no"), ("R-004", "no")], labeler="asad")
    sheet(d / "batch3_B_azamat.csv", [("R-002", "yes"), ("R-003", "yes"), ("R-004", "no")], labeler="azamat")
    rc = morning.main(["--dir", str(d), "--kit", str(kit), "--no-tests", "--no-deck", "--any-key"])
    out = capsys.readouterr().out
    assert rc == 1 and f"put them in the same folder ({d})" in out and "--second name=path" not in out


def test_tally_writes_people_agreement(tmp_path):
    """F-3: the pairs of the second readings go to people_agreement.csv; headline carries raw agreement and kappa."""
    kit = fake_kit(tmp_path)
    a = sheet(tmp_path / "a.csv", [("R-001", "yes"), ("R-002", "yes"), ("R-004", "no")])
    b = sheet(tmp_path / "b.csv", [("R-001", "yes"), ("R-002", "no"), ("R-003", "yes")])
    tally.main([str(ROOT), str(kit), f"asad={a}", f"azamat={b}"])
    raw = (kit / "unblinded" / "people_agreement.csv").read_bytes()
    assert b"\r\n" not in raw
    rows = list(csv.DictReader(open(kit / "unblinded" / "people_agreement.csv", encoding="utf-8")))
    assert [(r["point_id"], r["first"], r["second"], r["agree"]) for r in rows] == [("P-282", "yes", "yes", "1"), ("P-312", "yes", "no", "0")]
    ag = headline.people_agreement(rows)
    assert (ag["n"], ag["raw"], ag["kappa"]) == (2, 0.5, 0.0)
    assert headline.people_agreement_text(ag).startswith("Two people on the same 2 points")


def test_headline_carries_people_agreement(inputs):
    rows = [{"first": "yes", "second": "yes"}, {"first": "no", "second": "no"}, {"first": "yes", "second": "no"}]
    out, block = headline.build({**inputs, "people_agreement": rows})
    assert out["people_agreement"]["value"]["n"] == 3 and "Two people on the same 3 points" in block


def test_readme_spans_follow_the_labels():
    """F-2: the requirements matrix phrases outside the numbers block change with the labels, both ways."""
    text = ("a <!-- auto:core5-precision -->precision from people pending<!-- /auto:core5-precision --> b "
            "<!-- auto:s7-human-points -->human points pending<!-- /auto:s7-human-points -->")
    pending = headline.readme_spans({"labels_person_points": {"value": 0}})
    assert headline.replace_auto(text, pending) == text
    human = headline.replace_auto(text, headline.readme_spans(
        {"labels_person_points": {"value": 82}, "human_v3_precision": {"value": {"k": 20, "n": 41, "status": "measured"}}}))
    assert "precision from people: 20 of 41 decided blind points inside the map (numbers block)" in human
    assert "82 sample points labelled blind by people" in human and "pending" not in human
    assert headline.replace_auto(human, pending) == text
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "<!-- auto:core5-precision -->" in readme and "<!-- auto:s7-human-points -->" in readme


def test_no_state_bound_label_text_in_the_hansen_page():
    """F-2: docs/hansen_comparison.md (copied into the report) is true before and after people's labels."""
    assert "no person label yet" not in (ROOT / "docs" / "hansen_comparison.md").read_text(encoding="utf-8")


def test_a_wrong_batch_key_stops_the_morning(tmp_path, capsys):
    """S24: the kit's batch_key.csv must be the one hashed in docs/runs.md (5 Dec 22:28); --any-key only for test kits."""
    kit = fake_kit(tmp_path)
    d = tmp_path / "sheets"
    d.mkdir()
    sheet(d / "batch3_A_asad.csv", [("R-001", "yes")], labeler="asad")
    rc = morning.main(["--dir", str(d), "--kit", str(kit), "--no-tests", "--no-deck"])
    assert rc == 1 and "batch_key.csv does not match the SHA-256" in capsys.readouterr().out
    assert morning.KEY_SHA256 in (ROOT / "docs" / "runs.md").read_text(encoding="utf-8")


def test_tally_prints_shared_point_agreement_and_early_loss(tmp_path, capsys):
    """S17: kappa on the shared random points of the first pass; the amendment-9 count of loss before summer 2018."""
    kit = fake_kit(tmp_path)
    a = sheet(tmp_path / "a.csv", [("R-001", "yes"), ("R-002", "yes"), ("R-004", "no")])
    b = sheet(tmp_path / "b.csv", [("R-002", "no"), ("R-003", "yes"), ("R-004", "no")])
    tally.main([str(ROOT), str(kit), f"asad={a}", f"azamat={b}"])
    out = capsys.readouterr().out
    assert "Inter-rater agreement on the 2 shared random points (first pass): raw agreement 0.50" in out
    assert "0 of 2 'yes' points: loss before summer 2018 not excluded by the reference imagery (amendment 9)" in out
