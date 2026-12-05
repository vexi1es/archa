"""Offline checks of the near-real-time alerts (pipeline/archa/alerts.py). Earth Engine and Telegram are mocked:
no test touches the network, and no test can send a message."""
import datetime as dt
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))

from archa import alerts, config  # noqa: E402

D = dt.date
SQUARE = {"type": "Polygon", "coordinates": [[[70.0, 41.6], [70.001, 41.6], [70.001, 41.601], [70.0, 41.601], [70.0, 41.6]]]}
FAR = {"type": "Polygon", "coordinates": [[[70.1, 41.5], [70.101, 41.5], [70.101, 41.501], [70.1, 41.501], [70.1, 41.5]]]}
NOPREV = lambda key, since, until: []  # no earlier clear acquisition
FAKE_ENV = {"TELEGRAM_BOT_TOKEN": "123:fake-token-for-tests", "TELEGRAM_CHAT_ID": "-100000"}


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


def feature(geom, area=0.5, drop=-0.3, valid=0.95):
    return {"type": "Feature", "geometry": geom, "properties": {"area_ha": area, "mean_drop": drop, "valid_share": valid}}


V3 = [("BOS-2025-0001", 2025, __import__("shapely.geometry", fromlist=["shape"]).shape(SQUARE))]


def stats(valid_px, domain_px=1000, covered_px=None):
    return lambda key, date, ref: {"domain_px": domain_px, "covered_px": domain_px if covered_px is None else covered_px,
                                   "valid_px": valid_px}


def test_thresholds_are_the_products_on_the_l1c_scale():
    t_forest, t_loss = alerts.thresholds()
    assert round(t_forest, 4) == 0.3845 and round(t_loss, 4) == -0.122  # docs/runs.md, 5 Dec 17:36


def test_reference_summer():
    assert alerts.reference_summer(D(2025, 8, 28)) == 2024
    assert alerts.reference_summer(D(2026, 7, 1)) == 2025
    assert alerts.reference_summer(D(2030, 7, 1)) == config.END_YEAR
    with pytest.raises(ValueError):
        alerts.reference_summer(D(2018, 7, 1))


def test_winter_is_no_assessment_without_any_earth_engine_call():
    rec = alerts.detect("bostanlyk", D(2026, 12, 5))  # the EE functions raise if called
    assert rec["status"] == "no_assessment" and "not 'no loss'" in rec["reason"]
    assert rec["n_new"] == 0 and rec["candidates"] == []


def test_cloudy_summer_scene_is_no_assessment_not_no_loss():
    rec = alerts.detect("bostanlyk", D(2025, 7, 9), stats_fn=stats(300), v3=V3, lister=NOPREV)
    assert rec["status"] == "no_assessment" and rec["valid_share"] == 0.3
    assert "snow or cloud" in rec["reason"]
    assert "No assessment" in alerts.message(rec)


def test_partial_footprint_counts_clear_share_inside_it():
    rec = alerts.detect("bostanlyk", D(2025, 7, 2), stats_fn=stats(330, 1000, 340), v3=V3,
                        vectors_fn=lambda *a: (0, []), lister=NOPREV)
    assert rec["status"] == "assessed" and rec["coverage"] == 0.34 and rec["valid_share"] > 0.9
    rec = alerts.detect("bostanlyk", D(2025, 7, 2), stats_fn=stats(100, 1000, 100), v3=V3, lister=NOPREV)
    assert rec["status"] == "no_assessment" and "covers only" in rec["reason"]


def test_candidates_split_new_and_known_v3():
    feats = [feature(SQUARE, 0.4), feature(FAR, 1.2), feature(FAR, 0.2)]
    rec = alerts.detect("bostanlyk", D(2025, 8, 28), stats_fn=stats(980), vectors_fn=lambda *a: (3, feats), v3=V3, lister=NOPREV)
    assert rec["status"] == "assessed" and rec["n_new"] == 2 and rec["n_known_v3"] == 1
    assert [c["id"] for c in rec["candidates"]] == ["ALR-BOS-20250828-0001", "ALR-BOS-20250828-0002"]
    assert rec["candidates"][0]["area_ha"] == 1.2  # largest first
    assert rec["known_v3"][0]["v3_ids"] == ["BOS-2025-0001"]
    assert all(c["status"] == "requires_review" for c in rec["candidates"])
    msg = alerts.message(rec)
    assert "Bostanlyk" in msg and "2025-08-28" in msg and "New candidate sites: 2" in msg
    assert alerts.DISCLAIMER in msg and "browser.dataspace.copernicus.eu" in msg


def test_message_lists_at_most_three():
    feats = [feature(FAR, 0.1 * i) for i in range(1, 7)]
    rec = alerts.detect("zaamin", D(2025, 7, 19), stats_fn=stats(990), vectors_fn=lambda *a: (6, feats), v3=[], lister=NOPREV)
    msg = alerts.message(rec)
    assert "New candidate sites: 6" in msg and "3. " in msg and "4. " not in msg


def test_check_uses_and_updates_the_state(tmp_path):
    state = tmp_path / "alerts_state.json"
    state.write_text(json.dumps({"bostanlyk": {"last_acquisition": "2026-11-20"}}))
    seen = {}

    def lister(key, since, until):
        seen[key] = since
        return [{"date": "2026-11-25", "tiles": ["42TWL"], "cloudy_pct": [3.0], "cloud_score_plus": True,
                 "coverage": 1.0, "valid_share": 0.2}]

    rows = alerts.check(["bostanlyk", "zaamin"], D(2026, 12, 5), state_path=state, lister=lister)
    assert seen["bostanlyk"] == D(2026, 11, 20)
    assert seen["zaamin"] == D(2026, 12, 5) - dt.timedelta(days=alerts.LOOKBACK_DAYS)
    assert all(r["status"] == "no_assessment" and "June-September" in r["reason"] for r in rows)
    assert json.loads(state.read_text())["bostanlyk"]["last_acquisition"] == "2026-11-25"


def assessed_record():
    return alerts.detect("bostanlyk", D(2025, 8, 28), stats_fn=stats(980), vectors_fn=lambda *a: (1, [feature(FAR)]), v3=V3, lister=NOPREV)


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
    assert data["chat_id"] == FAKE_ENV["TELEGRAM_CHAT_ID"] and alerts.DISCLAIMER in data["text"]
    assert doc["delivery"][0] == {"district": "Bostanlyk", "date": "2025-08-28", "channel": "telegram", "sent": True, "detail": "HTTP 200"}
    text = (tmp_path / "latest.json").read_text(encoding="utf-8")
    assert FAKE_ENV["TELEGRAM_BOT_TOKEN"] not in text and FAKE_ENV["TELEGRAM_CHAT_ID"] not in text


def test_latest_json_schema_and_geojson(tmp_path):
    doc = alerts.notify([assessed_record()], "replay", out_dir=tmp_path, stem="replay_test")
    assert doc["schema"] == alerts.SCHEMA and doc["disclaimer"] == alerts.DISCLAIMER
    a = doc["acquisitions"][0]
    assert {"district", "date", "status", "reason", "valid_share", "coverage", "reference_summer", "n_new", "n_known_v3",
            "candidates", "known_v3", "geojson"} <= a.keys()
    c = a["candidates"][0]
    assert {"id", "area_ha", "lon", "lat", "mean_drop", "valid_share", "status", "links"} <= c.keys() and "geometry" not in c
    gj = json.loads((tmp_path / "candidates_bostanlyk_2025-08-28.geojson").read_text(encoding="utf-8"))
    assert gj["features"][0]["properties"]["id"] == c["id"] and gj["features"][0]["properties"]["kind"] == "new"
    assert (tmp_path / "replay_test.json").exists()


def test_cli_notify_with_env_file_but_without_send_stays_offline(tmp_path, monkeypatch, capsys):
    """The morning command differs from tonight's only by --send: without it, nothing can reach the network."""
    import importlib.util

    spec = importlib.util.spec_from_file_location("watch", Path(__file__).resolve().parents[1] / "tools" / "watch_new_scenes.py")
    watch = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(watch)
    monkeypatch.setattr(alerts, "OUT_DIR", tmp_path)
    alerts.notify([assessed_record()], "replay", out_dir=tmp_path)
    env_file = tmp_path / ".env"
    env_file.write_text("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=%s\n" % (FAKE_ENV["TELEGRAM_BOT_TOKEN"], FAKE_ENV["TELEGRAM_CHAT_ID"]))
    for k in FAKE_ENV:  # registered with monkeypatch, so the values loaded from the file are removed after the test
        monkeypatch.setenv(k, "placeholder")
    monkeypatch.setattr(sys, "argv", ["watch", "notify", "--env-file", str(env_file)])
    watch.main()  # requests.post is patched to fail the test if called
    doc = json.loads((tmp_path / "latest.json").read_text(encoding="utf-8"))
    assert doc["delivery"][0]["channel"] == "dry_run"
    out = capsys.readouterr().out
    assert FAKE_ENV["TELEGRAM_BOT_TOKEN"] not in out and FAKE_ENV["TELEGRAM_CHAT_ID"] not in out


def test_scene_offset_is_passed_to_the_vectorisation():
    seen = {}

    def vectors(key, date, ref, offset, prev):
        seen["offset"] = offset
        return 0, []

    st = lambda key, date, ref: {"domain_px": 1000, "covered_px": 1000, "valid_px": 990, "median_drop": -0.0996}
    rec = alerts.detect("bostanlyk", D(2025, 8, 28), stats_fn=st, vectors_fn=vectors, v3=V3, lister=NOPREV)
    assert seen["offset"] == -0.0996 and rec["scene_offset"] == -0.0996 and rec["n_new"] == 0


def test_previous_clear_acquisition_confirms_sites():
    def lister(key, since, until):
        assert since >= D(2025, 7, 31) and until == D(2025, 8, 27)
        return [{"date": "2025-08-18", "valid_share": 0.97, "coverage": 1.0},
                {"date": "2025-08-21", "valid_share": 1.0, "coverage": 0.33},  # partial footprint: skipped
                {"date": "2025-08-23", "valid_share": 0.43, "coverage": 1.0}]  # cloudy: skipped

    seen = {}

    def vectors(key, date, ref, offset, prev):
        seen["prev"] = prev
        return 2, [feature(FAR, 0.2) | {"properties": {"area_ha": 0.2, "repeat_share": 0.8}},
                   feature(FAR, 3.0) | {"properties": {"area_ha": 3.0, "repeat_share": 0.1}}]

    st = lambda key, date, ref: {"domain_px": 1000, "covered_px": 1000, "valid_px": 990, "median_drop": -0.05}
    rec = alerts.detect("bostanlyk", D(2025, 8, 28), stats_fn=st, vectors_fn=vectors, v3=[], lister=lister)
    assert seen["prev"] == (D(2025, 8, 18), -0.05) and rec["confirm_date"] == "2025-08-18"
    assert rec["n_new_confirmed"] == 1 and rec["candidates"][0]["confirmed"] and rec["candidates"][0]["area_ha"] == 0.2
    msg = alerts.message(rec)
    assert "previous clear acquisition (2025-08-18): 1 sites" in msg and "(seen again)" in msg
