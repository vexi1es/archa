"""Map-independent validation sample (README, Validation design; docs/scoring_plan.md).

Strata do not depend on our maps: district x elevation band x WorldCover 2021 group.
So the points can be labelled before our loss map exists, and they score any
version of it fairly (Stehman 2014 weights come from the stratum pixel counts).
"""
import csv
import math
import random

import ee

from . import aoi, config
from .gee import data

ELEV_BANDS = (1200, 2200)  # < 1200, 1200-2200, >= 2200 m
GROUPS = {1: "tree", 2: "shrub_or_grass", 3: "other"}
STRATA = [g * 10 + b for g in (1, 2, 3) for b in (0, 1, 2)]  # 10, 11, 12, 20, ... 32


def strata_image():
    """Stratum code = 10 * WorldCover group + elevation band."""
    elev = data.dem()
    band = ee.Image(0).where(elev.gte(ELEV_BANDS[0]), 1).where(elev.gte(ELEV_BANDS[1]), 2)
    group = data.worldcover_2021().remap([10, 20, 30], [1, 2, 2], 3)
    return group.multiply(10).add(band).rename("stratum").toInt()


def frame(name):
    """Sampling frame of a district; Bostanlyk excludes the tuning zone plus 500 m."""
    region = aoi.district(name)
    if name == "Bostanlyk":
        region = region.difference(aoi.tuning_zone(config.TRAIN_BUFFER_M), 1)
    return region


def _distance_m(a, b):
    dy = (a[1] - b[1]) * 111_320
    dx = (a[0] - b[0]) * 111_320 * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot(dx, dy)


def draw(name, per_stratum, seed=42, min_dist_m=100):
    """Random points per stratum (at least min_dist_m apart) and the stratum pixel counts."""
    region = frame(name)
    img = strata_image()
    fc = img.stratifiedSample(
        numPoints=0,
        classBand="stratum",
        region=region,
        scale=config.SCALE,
        seed=seed,
        classValues=STRATA,
        classPoints=[per_stratum * 3] * len(STRATA),
        geometries=True,
        tileScale=8,
    )
    hist = img.reduceRegion(ee.Reducer.frequencyHistogram(), region, 30, maxPixels=1e11, tileScale=8).get("stratum")
    fc = fc.getInfo()
    counts = {int(k): int(v) for k, v in ee.Dictionary(hist).getInfo().items()}
    picked, by_stratum = [], {s: 0 for s in STRATA}
    for f in fc["features"]:
        s = int(f["properties"]["stratum"])
        lon, lat = f["geometry"]["coordinates"]
        if by_stratum[s] >= per_stratum:
            continue
        if all(_distance_m((lon, lat), (p["lon"], p["lat"])) >= min_dist_m for p in picked):
            picked.append({"district": name, "stratum": s, "lon": round(lon, 6), "lat": round(lat, 6)})
            by_stratum[s] += 1
    return picked, counts


LOSS_STRATA = {1: "S1 our loss", 2: "S2 Hansen loss we missed", 3: "S3 near-miss", 4: "S4 stable woody", 5: "S5 non-woody in frame"}


def loss_strata_image(name, t_loss, t_near, t_frame_ndvi):
    """Loss-sample strata from the frozen baseline (docs/scoring_plan.md); each pixel takes the first stratum that fits.

    Frame = potential woody land: NDVI 2018 above the permissive threshold, or Hansen tree cover 2000 >= 10 %,
    or WorldCover 2020/2021 trees or shrubs. No-data pixels are outside the frame.
    """
    p0 = ee.Image(f"{config.ASSET_ROOT}/p0_{name}")
    ndvi18 = p0.select("ndvi_2018").divide(10000)
    dndvi = p0.select("dndvi").divide(10000)
    forest18 = p0.select("forest_2018")
    loss = p0.select("loss")
    hansen = ee.Image("UMD/hansen/global_forest_change_2025_v1_13")
    tc2000 = hansen.select("treecover2000").unmask(0)
    hansen_loss = hansen.select("lossyear").unmask(0).gte(19).And(tc2000.gte(10))
    wc20 = ee.ImageCollection("ESA/WorldCover/v100").first().select("Map")
    wc21 = data.worldcover_2021()
    woody_wc = wc20.eq(10).Or(wc20.eq(20)).Or(wc21.eq(10)).Or(wc21.eq(20))
    frame = ndvi18.gte(t_frame_ndvi).Or(tc2000.gte(10)).Or(woody_wc).And(dndvi.mask())
    near = dndvi.gt(t_loss).And(dndvi.lte(t_near))
    s = (
        ee.Image(5)
        .where(forest18.eq(1), 4)
        .where(near, 3)
        .where(hansen_loss, 2)
        .where(loss.eq(1), 1)
        .updateMask(frame)
        .rename("stratum")
        .toInt()
    )
    return s


def draw_loss(name, region, per_stratum, thresholds, seed=7, min_dist_m=100):
    """Random points per loss stratum (dict stratum -> n), at least min_dist_m apart, plus pixel counts at 10 m."""
    img = loss_strata_image(name, *thresholds)
    values = sorted(per_stratum)
    fc = img.stratifiedSample(
        numPoints=0,
        classBand="stratum",
        region=region,
        scale=config.SCALE,
        seed=seed,
        classValues=values,
        classPoints=[per_stratum[v] * 3 for v in values],
        geometries=True,
        tileScale=16,
    ).getInfo()
    hist = img.reduceRegion(ee.Reducer.frequencyHistogram(), region, config.SCALE, maxPixels=1e12, tileScale=16).get("stratum")
    counts = {int(k): int(v) for k, v in ee.Dictionary(hist).getInfo().items()}
    picked, by_stratum = [], {v: 0 for v in values}
    for f in fc["features"]:
        s = int(f["properties"]["stratum"])
        lon, lat = f["geometry"]["coordinates"]
        if by_stratum[s] >= per_stratum[s]:
            continue
        if all(_distance_m((lon, lat), (p["lon"], p["lat"])) >= min_dist_m for p in picked):
            picked.append({"district": name.capitalize(), "stratum": s, "lon": round(lon, 6), "lat": round(lat, 6)})
            by_stratum[s] += 1
    return picked, counts


def write_outputs(points, counts_by_district, kml_path, csv_path, start_id=1, seed=42, prefix="P", title="Archa validation points"):
    """KML for labellers (point ids only, no strata) and a CSV with strata and weights for us.

    Zaamin comes first; inside each district the order is random, so a cut
    still leaves a probability sample.
    """
    rng = random.Random(seed)
    ordered = []
    names = ["Zaamin", "Bostanlyk"] + sorted({p["district"] for p in points} - {"Zaamin", "Bostanlyk"})
    for name in names:
        part = [p for p in points if p["district"] == name]
        rng.shuffle(part)
        ordered += part
    for i, p in enumerate(ordered, start_id):
        p["point_id"] = f"{prefix}-{i:03d}"
        p["N_h"] = counts_by_district[p["district"]].get(p["stratum"], 0)
    placemarks = "\n".join(
        f'    <Placemark><name>{p["point_id"]}</name><Point><coordinates>{p["lon"]},{p["lat"]},0</coordinates></Point></Placemark>'
        for p in ordered
    )
    kml_path.write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n  <Document>\n'
        f"    <name>{title}</name>\n{placemarks}\n  </Document>\n</kml>\n",
        encoding="utf-8",
    )
    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["point_id", "district", "stratum", "lon", "lat", "N_h"])
        w.writeheader()
        w.writerows(ordered)
    return ordered


def draw_improved(name, region, n, existing=(), seed=11, min_dist_m=100, version="v2", stratum=6):
    """Supplementary sample S6 = improved loss (v2), a sub-stratum of S1 (pixel count at 10 m as N_h).

    The original S1 points that fall inside S6 stay random within it, so S1 splits into
    S1 ∩ S6 and S1 \ S6 at scoring time with known sizes.
    """
    from . import improved

    img = (improved.mask_v3(name) if version == "v3" else improved.mask(name)).selfMask().toInt()
    fc = img.stratifiedSample(
        numPoints=0, classBand="improved", region=region, scale=config.SCALE, seed=seed,
        classValues=[1], classPoints=[n * 3], geometries=True, tileScale=16,
    ).getInfo()
    total = img.reduceRegion(ee.Reducer.count(), region, config.SCALE, maxPixels=1e12, tileScale=16).get("improved")
    count = int(ee.Number(total).getInfo())
    picked = []
    for f in fc["features"]:
        lon, lat = f["geometry"]["coordinates"]
        if len(picked) >= n:
            break
        if all(_distance_m((lon, lat), (p["lon"], p["lat"])) >= min_dist_m for p in list(existing) + picked):
            picked.append({"district": name.capitalize(), "stratum": stratum, "lon": round(lon, 6), "lat": round(lat, 6)})
    return picked, {stratum: count}
