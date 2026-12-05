"""Reproduction path: the Earth Engine commands exist (no account needed to list them), the committed OSM road file is
the one behind dist_road_m, and the raster scripts read what is committed next to them."""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
ROADS_SHA256 = "3bd7e32fc8e6598e1c867477b5257096dc3a7684d1f721b0feeebd50c57bc6be"  # tools/osm_roads.py, 5 Dec 19:03


def cli(*args):
    env = {**os.environ, "PYTHONPATH": str(ROOT / "pipeline")}
    return subprocess.run([sys.executable, "-W", "ignore", "-m", "archa.cli", *args], cwd=ROOT, env=env,
                          capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)


def test_reproduction_commands_exist_without_earth_engine():
    out = cli("--help")
    assert out.returncode == 0
    for cmd in ("level", "baseline", "patches", "v2-export", "v3-export", "wait", "process", "score"):
        assert cmd in out.stdout, cmd
    w = cli("wait", "--help")
    assert w.returncode == 0 and "--prefix" in w.stdout and "--timeout-h" in w.stdout


def test_committed_roads_reproduce_dist_road_m():
    from shapely.geometry import shape

    from archa import process

    path = ROOT / "data" / "osm" / "roads.geojson"
    assert hashlib.sha256(path.read_bytes()).hexdigest() == ROADS_SHA256
    dist = process.road_distance()
    feats = json.loads((ROOT / "results" / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    off = [f["properties"].get("id") for f in feats
           if abs(dist(shape(f["geometry"])) - f["properties"]["dist_road_m"]) > 0.05]
    assert len(feats) == 226 and off == []


def test_raster_scripts_find_their_inputs():
    here = ROOT / "tools" / "ee_exports"
    usage = json.loads((here / "ee_usage.json").read_text(encoding="utf-8"))
    names = {t["description"] for t in usage["tasks"]}
    for d in ("archa_p0_bostanlyk", "archa_p0_zaamin", "archa_series_bostanlyk", "archa_loss_v3_zaamin"):
        assert d in names, d  # write_readme.py prices the rebuild from these tasks
    assert (here / "probe.log").read_text(encoding="utf-8").startswith("probe tile")
    pytest.importorskip("scipy")  # write_readme.py needs it (requirements.txt)
