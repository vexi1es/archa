"""The app's tours never show bracket text or unknown placeholders, and the false-alarm site is chosen by rule."""
import csv
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _sync():
    spec = importlib.util.spec_from_file_location("sync_tour", ROOT / "tools" / "sync_tour.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_tours_have_no_bracket_text_or_unknown_placeholders():
    sync = _sync()
    for name in ("tour.json", "tour_demo.json"):
        path = ROOT / "web" / "public" / name
        if not path.exists():
            continue
        tour = json.loads(path.read_text(encoding="utf-8"))
        assert sync.problems(tour) == [], name


def test_problems_catch_brackets_and_unknown_braces():
    sync = _sync()
    bad = {"steps": [{"id": "a", "url": "#/map", "caption": "[k] of [n]"}, {"id": "b", "url": "#/map", "caption": "{nope}"}]}
    assert len(sync.problems(bad)) == 2


def test_false_alarm_is_the_largest_site_a_person_called_no(tmp_path, monkeypatch):
    sys.path[:0] = [str(ROOT / "pipeline"), str(ROOT)]
    import server.app as app

    rows = [{"point_id": "P-1", "patch": "BOS-1", "patch_ha": "0.5", "person": "no"},
            {"point_id": "P-2", "patch": "BOS-2", "patch_ha": "2.0", "person": "no"},
            {"point_id": "P-3", "patch": "BOS-3", "patch_ha": "9.0", "person": "yes"},
            {"point_id": "P-4", "patch": "", "patch_ha": "", "person": "no"}]
    with open(tmp_path / "product_points.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    monkeypatch.setattr(app, "RESULTS", tmp_path)
    assert app.tour_state()["false_alarm"] == "BOS-2"
    (tmp_path / "product_points.csv").unlink()
    assert app.tour_state()["false_alarm"] is None
