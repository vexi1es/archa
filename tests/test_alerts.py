"""Offline checks of the near-real-time alerts (pipeline/archa/alerts.py). Earth Engine and Telegram are mocked:
no test touches the network, and no test can send a message."""
import datetime as dt
import json
import sys
from pathlib import Path

import pytest
from shapely.geometry import shape

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))

from archa import alerts, config  # noqa: E402

D = dt.date
SQUARE = {"type": "Polygon", "coordinates": [[[70.0, 41.6], [70.001, 41.6], [70.001, 41.601], [70.0, 41.601], [70.0, 41.6]]]}
FAR = {"type": "Polygon", "coordinates": [[[70.1, 41.5], [70.101, 41.5], [70.101, 41.501], [70.1, 41.501], [70.1, 41.5]]]}
NOPREV = lambda key, since, until: []  # noqa: E731  no earlier clear acquisition
FAKE_ENV = {"TELEGRAM_BOT_TOKEN": "123:fake-token-for-tests", "TELEGRAM_CHAT_ID": "-100000"}
V3 = [("BOS-2025-0001", 2025, shape(SQUARE))]


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Any real Earth Engine or HTTP call fails the test."""
    def boom(*a, **k):
        raise AssertionError("network call in an offline test")

    monkeypatch.setattr(alerts, "detect_stats_ee", boom)
    monkeypatch.setattr(alerts, "detect_vectors_ee", boom)
    monkeypatch.setattr(alerts, "list_acquisitions_ee", boom)
    import requests

    monkeypatch.setattr(requests, "post", boom)
    for k in FAKE_ENV:
        monkeypatch.delenv(k, raising=False)


def feature(geom, area=0.5, repeat=None, tree=1.0, drop=-0.3, valid=0.95):
    return {"type": "Feature", "geometry": geom, "properties": {"area_ha": area, "mean_drop": drop, "valid_share": valid,
                                                                "repeat_share": repeat, "tree_share": tree}}


def stats(valid_px, domain_px=1000, covered_px=None, median=-0.01):
    return lambda key, date, ref: {"domain_px": domain_px, "covered_px": domain_px if covered_px is None else covered_px,
                                   "valid_px": valid_px, "median_drop": median}


def vectors(feats):
    return lambda key, date, ref, offset, prev: (len(feats), feats)


def test_thresholds_are_the_products_on_the_l1c_scale():
    t_forest, t_loss = alerts.thresholds()
    assert round(t_forest, 4) == 0.3845 and round(t_loss, 4) == -0.122  # docs/runs.md, 5 Dec 17:36


def test_reference_summer():
    assert alerts.reference_summer(D(2025, 8, 28)) == 2024
    assert alerts.reference_summer(D(2026, 7, 1)) == 2025
    assert alerts.reference_summer(D(2030, 7, 1)) == config.END_YEAR
    with pytest.raises(ValueError):
        alerts.reference_summer(D(2018, 7, 1))


@pytest.mark.parametrize("day,ok", [(D(2025, 5, 31), False), (D(2025, 6, 1), True), (D(2025, 8, 15), True),
                                    (D(2025, 8, 16), False), (D(2025, 8, 28), False), (D(2026, 12, 5), False)])
def test_season_window_is_1_june_to_15_august(day, ok):
    assert alerts.in_season(day) is ok
    assert (alerts.guard(day, 1.0, 1.0) is None) is ok


def test_out_of_season_is_no_assessment_without_any_earth_engine_call():
    for day in (D(2026, 12, 5), D(2025, 8, 28)):
        rec = alerts.detect("bostanlyk", day)  # the EE functions raise if called
        assert rec["status"] == "no_assessment" and rec["reason"].startswith("season") and "not 'no loss'" in rec["reason"]
        assert rec["n_new"] == 0 and rec["candidates"] == []


def test_cloudy_scene_is_no_assessment_not_no_loss():
    rec = alerts.detect("bostanlyk", D(2025, 7, 9), stats_fn=stats(300), v3=V3, lister=NOPREV)
    assert rec["status"] == "no_assessment" and rec["valid_share"] == 0.3 and "snow or cloud" in rec["reason"]
    assert "No assessment" in alerts.message(rec)


def test_partial_footprint_counts_clear_share_inside_it():
    rec = alerts.detect("bostanlyk", D(2025, 7, 2), stats_fn=stats(330, 1000, 340), vectors_fn=vectors([]), v3=V3,
                        two_dates=False)
    assert rec["status"] == "assessed" and rec["coverage"] == 0.34 and rec["valid_share"] > 0.9
    rec = alerts.detect("bostanlyk", D(2025, 7, 2), stats_fn=stats(100, 1000, 100), v3=V3, two_dates=False)
    assert rec["status"] == "no_assessment" and "covers only" in rec["reason"]


def test_two_dates_without_a_previous_clear_acquisition_is_no_assessment():
    rec = alerts.detect("bostanlyk", D(2025, 7, 19), stats_fn=stats(990), v3=V3, lister=NOPREV)
    assert rec["status"] == "no_assessment" and "no earlier clear acquisition" in rec["reason"]


def test_previous_clear_acquisition_is_the_latest_full_clear_one():
    def lister(key, since, until):
        assert since >= D(2025, 5, 31) and until == D(2025, 7, 18)
        return [{"date": "2025-07-12", "valid_share": 1.0, "coverage": 0.33},
                {"date": "2025-07-14", "valid_share": 0.67, "coverage": 1.0},
                {"date": "2025-07-17", "valid_share": 1.0, "coverage": 0.34},  # partial footprint: skipped
                {"date": "2025-07-18", "valid_share": 0.2, "coverage": 1.0}]  # cloudy: skipped

    assert alerts.previous_clear("bostanlyk", D(2025, 7, 19), lister) == D(2025, 7, 14)


def funnel_record(**kw):
    feats = [feature(FAR, 3.0, repeat=0.9),             # alert
             feature(FAR, 1.0, repeat=0.6, tree=0.8),   # alert: 0.8 ha on tree land
             feature(FAR, 1.0, repeat=0.9, tree=0.4),   # two dates, mostly off tree land (meadow, field)
             feature(FAR, 0.8, repeat=0.9, tree=0.5),   # tree land, but only 0.4 ha of it: below the floor
             feature(FAR, 5.0, repeat=0.1),             # single date only
             feature(SQUARE, 1.2, repeat=0.7)]          # touches v3, confirmed, above the floor
    seen = {}

    def vec(key, date, ref, offset, prev, **k):
        seen["prev"], seen["kw"] = prev, k
        return len(feats), feats

    st = stats(990, median=-0.02)
    rec = alerts.detect("bostanlyk", D(2025, 7, 19), stats_fn=lambda *a, **k: st(*a), vectors_fn=vec, v3=V3,
                        confirm_date=D(2025, 7, 14), **kw)
    return rec, seen


def test_funnel_single_date_to_two_dates_to_size_floor():
    rec, seen = funnel_record()
    assert seen["prev"] == (D(2025, 7, 14), -0.02) and rec["confirm_date"] == "2025-07-14"
    assert seen["kw"] == {} and rec["land"] == "product_tree_land"
    f = rec["funnel"]
    assert (f["single_date"]["n"], f["two_dates"]["n"], f["tree_land"]["n"], f["size_floor"]["n"]) == (5, 4, 3, 2)
    assert f["size_floor"]["area_ha"] == 4.0 and f["known_v3"]["alerts"]["n"] == 1
    assert [c["area_ha"] for c in rec["candidates"]] == [3.0, 1.0] and rec["n_new"] == 2 and rec["n_known_v3"] == 1
    assert rec["candidates"][1]["tree_area_ha"] == 0.8
    assert all(c["status"] == "requires_review" and c["stage"] == "alert" for c in rec["candidates"])
    stages = sorted(c["stage"] for c in rec["_sites"])
    assert stages == ["alert", "alert", "alert", "single_date", "tree_land", "two_dates"]
    msg = alerts.message(rec)
    assert "4 candidates on two dates" in msg and "3 on tree-covered land, 2 of them above 0.5 ha" in msg
    assert "1 changes on other land ignored" in msg


def test_single_date_mode_and_configurable_floor():
    rec, seen = funnel_record(two_dates=False, min_ha=0.25)
    assert seen["prev"] is None and rec["confirm_date"] is None and rec["mode"] == "single_date"
    f = rec["funnel"]
    assert f["two_dates"] is None and (f["single_date"]["n"], f["tree_land"]["n"], f["size_floor"]["n"]) == (5, 4, 4)
    assert alerts.DISCLAIMER in alerts.message(rec)
    assert alerts.DISCLAIMER in alerts.message(rec)


def test_loose_mode_skips_the_tree_land_step():
    rec, seen = funnel_record(loose=True)
    assert seen["kw"] == {"loose": True} and rec["land"] == "forest_ndvi"
    f = rec["funnel"]
    assert f["tree_land"] is None and (f["single_date"]["n"], f["two_dates"]["n"], f["size_floor"]["n"]) == (5, 4, 4)


def test_nothing_on_tree_land_is_said_plainly():
    feats = [feature(FAR, 2.0, repeat=0.9, tree=0.1), feature(FAR, 1.0, repeat=0.9, tree=0.0),
             feature(FAR, 0.3, repeat=0.9, tree=1.0), feature(FAR, 4.0, repeat=0.0, tree=1.0)]
    rec = alerts.detect("bostanlyk", D(2025, 7, 19), stats_fn=stats(990), vectors_fn=vectors(feats), v3=[],
                        confirm_date=D(2025, 7, 14))
    assert rec["status"] == "assessed" and rec["candidates"] == []
    msg = alerts.message(rec)
    assert "No new candidates on tree-covered land; 2 changes on other land ignored, 1 on tree land smaller than 0.5 ha" in msg
    assert "1. " not in msg and "Before the tree-land step: 3 candidates on two dates" in msg


def test_message_has_honest_totals_and_the_five_largest():
    feats = [feature(FAR, 0.5 + i, repeat=0.9) for i in range(7)] + [feature(FAR, 9.0, repeat=0.0)]
    rec = alerts.detect("zaamin", D(2025, 7, 19), stats_fn=stats(990), vectors_fn=vectors(feats), v3=[],
                        confirm_date=D(2025, 7, 17))
    msg = alerts.message(rec)
    assert ("7 candidates on two dates (2025-07-17 and 2025-07-19; 8 on this date alone); 7 on tree-covered land, "
            "7 of them above 0.5 ha; 0 changes on other land ignored; none validated.") in msg
    assert "1. 6.50 ha" in msg and "5. 2.50 ha" in msg and "6. " not in msg and "9.00" not in msg
    assert alerts.DISCLAIMER_TWO in msg and "browser.dataspace.copernicus.eu" in msg


def test_check_uses_and_updates_the_state(tmp_path):
    state = tmp_path / "alerts_state.json"
    state.write_text(json.dumps({"bostanlyk": {"last_acquisition": "2026-11-20"}}))
    seen = {}

    def lister(key, since, until):
        seen[key] = since
        return [{"date": "2026-11-25", "tiles": ["42TWL"], "cloudy_pct": [3.0], "cloud_score_plus": True,
                 "coverage": 1.0, "valid_share": 0.8}]

    rows = alerts.check(["bostanlyk", "zaamin"], D(2026, 12, 5), state_path=state, lister=lister)
    assert seen["bostanlyk"] == D(2026, 11, 20)
    assert seen["zaamin"] == D(2026, 12, 5) - dt.timedelta(days=alerts.LOOKBACK_DAYS)
    assert all(r["status"] == "no_assessment" and r["reason"].startswith("season") for r in rows)
    assert json.loads(state.read_text())["bostanlyk"]["last_acquisition"] == "2026-11-25"


def assessed_record():
    return funnel_record()[0]


def test_notify_without_send_never_posts_even_with_variables(tmp_path):
    calls = []
    doc = alerts.notify([assessed_record()], "replay", out_dir=tmp_path, env=FAKE_ENV, post=lambda *a, **k: calls.append(a))
    assert calls == []  # sending is opt-in: --send
    assert doc["delivery"][0]["channel"] == "dry_run" and doc["delivery"][0]["sent"] is False
    assert (tmp_path / "latest.json").exists()


def test_notify_with_send_but_no_variables_is_a_dry_run(tmp_path):
    calls = []
    doc = alerts.notify([assessed_record()], "live", out_dir=tmp_path, send=True, env={}, post=lambda *a, **k: calls.append(a))
    assert calls == [] and doc["delivery"][0]["channel"] == "dry_run"


def test_notify_with_send_posts_to_the_bot_api_and_keeps_the_token_out_of_the_json(tmp_path):
    calls = []

    class Resp:
        status_code = 200

        def json(self):
            return {"ok": True}

    def post(url, data, timeout):
        calls.append((url, data))
        return Resp()

    no_assessment = alerts.detect("bostanlyk", D(2026, 12, 5))
    doc = alerts.notify([assessed_record(), no_assessment], "live", out_dir=tmp_path, send=True, env=FAKE_ENV, post=post)
    assert len(calls) == 1  # "no assessment" is recorded, not sent
    url, data = calls[0]
    assert url.startswith("https://api.telegram.org/bot") and url.endswith("/sendMessage")
    assert data["chat_id"] == FAKE_ENV["TELEGRAM_CHAT_ID"] and alerts.DISCLAIMER_TWO in data["text"]
    assert doc["delivery"][0] == {"district": "Bostanlyk", "date": "2025-07-19", "channel": "telegram", "sent": True, "detail": "HTTP 200"}
    text = (tmp_path / "latest.json").read_text(encoding="utf-8")
    assert FAKE_ENV["TELEGRAM_BOT_TOKEN"] not in text and FAKE_ENV["TELEGRAM_CHAT_ID"] not in text


def test_latest_json_schema_and_geojson_with_every_stage(tmp_path):
    doc = alerts.notify([assessed_record()], "replay", out_dir=tmp_path, stem="replay_test")
    assert doc["schema"] == alerts.SCHEMA and doc["disclaimer"] == alerts.DISCLAIMER_TWO
    assert doc["method"]["season"] == "06-01..08-15" and doc["method"]["min_alert_ha"] == 0.5
    a = doc["acquisitions"][0]
    assert {"district", "date", "status", "reason", "mode", "land", "funnel", "min_alert_ha", "confirm_date", "valid_share",
            "coverage", "reference_summer", "n_new", "n_known_v3", "candidates", "known_v3", "geojson"} <= a.keys()
    assert "_sites" not in a
    c = a["candidates"][0]
    assert {"id", "area_ha", "lon", "lat", "mean_drop", "valid_share", "repeat_share", "confirmed", "tree_share",
            "on_tree_land", "tree_area_ha", "stage", "status",
            "links"} <= c.keys() and "geometry" not in c
    gj = json.loads((tmp_path / "candidates_bostanlyk_2025-07-19.geojson").read_text(encoding="utf-8"))
    assert len(gj["features"]) == 6
    assert {f["properties"]["stage"] for f in gj["features"]} == {"alert", "tree_land", "two_dates", "single_date"}
    assert (tmp_path / "replay_test.json").exists()


def test_cli_notify_with_env_file_but_without_send_stays_offline(tmp_path, monkeypatch, capsys):
    """The morning command differs from tonight's only by --send: without it, nothing can reach the network.
    Re-notifying from latest.json keeps the GeoJSON with every stage."""
    import importlib.util

    spec = importlib.util.spec_from_file_location("watch", Path(__file__).resolve().parents[1] / "tools" / "watch_new_scenes.py")
    watch = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(watch)
    monkeypatch.setattr(alerts, "OUT_DIR", tmp_path)
    monkeypatch.setattr(watch, "ROOT", tmp_path.parent)
    rec = assessed_record()
    alerts.notify([rec], "replay", out_dir=tmp_path)
    gj = tmp_path / "candidates_bostanlyk_2025-07-19.geojson"
    before = gj.read_text(encoding="utf-8")
    doc = json.loads((tmp_path / "latest.json").read_text(encoding="utf-8"))
    doc["acquisitions"][0]["geojson"] = f"{tmp_path.name}/{gj.name}"  # relative to watch.ROOT
    (tmp_path / "latest.json").write_text(json.dumps(doc), encoding="utf-8")
    env_file = tmp_path / ".env"
    env_file.write_text("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=%s\n" % (FAKE_ENV["TELEGRAM_BOT_TOKEN"], FAKE_ENV["TELEGRAM_CHAT_ID"]))
    for k in FAKE_ENV:  # registered with monkeypatch, so the values loaded from the file are removed after the test
        monkeypatch.setenv(k, "placeholder")
    monkeypatch.setattr(sys, "argv", ["watch", "notify", "--env-file", str(env_file)])
    watch.main()  # requests.post is patched to fail the test if called
    doc = json.loads((tmp_path / "latest.json").read_text(encoding="utf-8"))
    assert doc["delivery"][0]["channel"] == "dry_run"
    assert gj.read_text(encoding="utf-8") == before
    out = capsys.readouterr().out
    assert FAKE_ENV["TELEGRAM_BOT_TOKEN"] not in out and FAKE_ENV["TELEGRAM_CHAT_ID"] not in out
    assert "none validated" in out


def test_preview_notes_are_attached_and_labelled_not_validation(tmp_path, monkeypatch):
    import importlib.util

    spec = importlib.util.spec_from_file_location("watch", Path(__file__).resolve().parents[1] / "tools" / "watch_new_scenes.py")
    watch = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(watch)
    monkeypatch.setattr(alerts, "OUT_DIR", tmp_path)
    monkeypatch.setattr(watch, "ROOT", tmp_path)
    rec = assessed_record()
    alerts.notify([rec], "replay", out_dir=tmp_path)
    cid = rec["candidates"][0]["id"]
    (tmp_path / "notes.json").write_text(json.dumps({"note": "x", "notes": {cid: "field"}}), encoding="utf-8")
    monkeypatch.setattr(sys, "argv", ["watch", "preview", "--notes", "notes.json"])
    watch.main()
    doc = json.loads((tmp_path / "latest.json").read_text(encoding="utf-8"))
    assert doc["ai_preview"]["note"] == alerts.AI_PREVIEW_NOTE and "not validation" in alerts.AI_PREVIEW_NOTE
    assert doc["acquisitions"][0]["candidates"][0]["ai_preview"] == "field"
