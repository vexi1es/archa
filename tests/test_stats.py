"""stats.analysed_share: the districts' shares weighted by their outline area, not a plain mean."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

from shapely.geometry import box, shape  # noqa: E402

from archa import aoi, config, stats  # noqa: E402


def test_weighted_by_area():
    # two squares, the second three times the area of the first
    a, b = box(69.0, 41.0, 69.1, 41.1), box(69.2, 41.0, 69.2 + 0.1 * 3 ** 0.5, 41.0 + 0.1 * 3 ** 0.5)
    d = [{"unit": "A", "analysed_share": 1.0}, {"unit": "B", "analysed_share": 0.6}]
    v = stats.analysed_share(d, {"A": a, "B": b})
    assert abs(v - (1.0 * 1 + 0.6 * 3) / 4) < 0.01
    assert stats.analysed_share([], {}) is None


def test_committed_summary_is_the_weighted_share():
    s = json.loads((ROOT / "results" / "stats.json").read_text(encoding="utf-8"))
    d = [u for u in s["units"] if u["unit_type"] == "district"]
    outlines = {name: shape(aoi.features()[osm]["geometry"]) for osm, name in config.DISTRICTS.items() if osm in aoi.features()}
    assert round(stats.analysed_share(d, outlines), 4) == s["summary"]["analysed_share"] == 0.9826
