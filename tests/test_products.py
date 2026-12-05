"""Checks of the committed products in results/: rasters, vector formats, tables and their agreement.
No Earth Engine, no network. Regenerate the products with tools/export_products.py and tools/make_geotiff.py."""
import csv
import io
import json
import sqlite3
import zipfile
from collections import Counter
from pathlib import Path

import pyproj
import pytest
import rasterio
import shapefile
from shapely import wkb
from shapely.geometry import shape
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "results"
TO_UTM = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True).transform


def geojson():
    return json.loads((RES / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]


def expected_pixels():
    """v3 pixels per district: the sampling frame (labels/mask_sizes.csv) plus the tuning zone (validation.json sizes)."""
    with open(ROOT / "labels" / "mask_sizes.csv", encoding="utf-8") as f:
        frame = {r["district"]: int(r["v3_pixels"]) for r in csv.DictReader(f)}
    sizes = json.loads((RES / "validation.json").read_text(encoding="utf-8"))["sizes"]
    return {"Bostanlyk": frame["Bostanlyk"] + sizes["Bostanlyk TZ S1 v3"], "Zaamin": frame["Zaamin"]}


@pytest.mark.parametrize("kind", ["loss_year", "loss_cause"])
@pytest.mark.parametrize("district", ["Bostanlyk", "Zaamin"])
def test_geotiff_grid_and_pixel_count(kind, district):
    stats = json.loads((RES / "stats.json").read_text(encoding="utf-8"))
    unit_ha = {u["unit"]: u["loss_v3_raster_ha"] for u in stats["units"]}
    with rasterio.open(RES / f"{kind}_{district.lower()}_10m.tif") as src:
        assert src.crs.to_epsg() == 32642
        assert src.res == (10.0, 10.0)
        n = int((src.read(1) > 0).sum())
    assert n == expected_pixels()[district]
    assert round(n / 100, 1) == unit_ha[district]


def test_vector_attributes_and_cause_groups():
    feats = geojson()
    assert len(feats) == 226
    for f in feats:
        p = f["properties"]
        assert {"year", "area", "presumed_cause", "cause_group", "cause_label"} <= p.keys()
        assert p["presumed_cause"] in ("logging", "fire", "natural_degradation")
        if p["presumed_cause"] != "logging":
            assert p["cause_group"] == p["presumed_cause"]
    groups = Counter(f["properties"]["cause_group"] for f in feats)
    assert groups["construction"] + groups["other_human_clearing"] == sum(f["properties"]["presumed_cause"] == "logging" for f in feats)


def test_geopackage_matches_geojson():
    feats = geojson()
    con = sqlite3.connect(RES / "loss_patches.gpkg")
    assert con.execute("PRAGMA application_id").fetchone()[0] == 1196444487
    rows = con.execute("SELECT geom, id, area, cause_group FROM loss_patches").fetchall()
    con.close()
    assert len(rows) == len(feats)
    area = 0.0
    for blob, _, _, _ in rows:
        assert blob[:2] == b"GP"
        flags = blob[3]
        env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(flags >> 1) & 7]
        area += transform(TO_UTM, wkb.loads(blob[8 + env:])).area
    assert abs(area / 1e4 - sum(f["properties"]["area"] for f in feats)) < 0.05
    assert {r[1]: r[3] for r in rows} == {f["properties"]["id"]: f["properties"]["cause_group"] for f in feats}


def test_shapefile_rings_and_numeric_fields():
    z = zipfile.ZipFile(RES / "loss_patches_shp.zip")
    assert {"loss_patches.shp", "loss_patches.shx", "loss_patches.dbf", "loss_patches.prj"} <= set(z.namelist())
    r = shapefile.Reader(shp=io.BytesIO(z.read("loss_patches.shp")), shx=io.BytesIO(z.read("loss_patches.shx")),
                         dbf=io.BytesIO(z.read("loss_patches.dbf")), encoding="utf-8")
    recs = r.shapeRecords()
    area = sum(transform(TO_UTM, shape(sr.shape.__geo_interface__)).area for sr in recs) / 1e4
    total = sum(f["properties"]["area"] for f in geojson())
    assert abs(area - total) < 0.05  # holes stay holes: wrong ring order reads back as about 97.8 ha
    assert isinstance(recs[0].record["year"], int)
    assert {sr.record["cause_grp"] for sr in recs} <= {"construction", "other_human_clearing", "fire", "natural_degradation"}


def test_year_district_table_matches_stats():
    stats = json.loads((RES / "stats.json").read_text(encoding="utf-8"))
    with open(RES / "loss_by_year_district_cause.csv", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    by_year = Counter()
    for r in rows:
        if r["district"] == "All":
            by_year[int(r["year"])] += float(r["area_ha"])
    for y in stats["by_year"]:
        assert abs(by_year[y["year"]] - y["loss_ha"]) < 0.05
