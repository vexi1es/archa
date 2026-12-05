"""Map-independent validation sample (SPEC §10.3).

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


def write_outputs(points, counts_by_district, kml_path, csv_path, start_id=1, seed=42):
    """KML for labellers (point ids only, no strata) and a CSV with strata and weights for us.

    Zaamin comes first; inside each district the order is random, so a cut
    still leaves a probability sample (SPEC §10.3).
    """
    rng = random.Random(seed)
    ordered = []
    for name in ("Zaamin", "Bostanlyk"):
        part = [p for p in points if p["district"] == name]
        rng.shuffle(part)
        ordered += part
    for i, p in enumerate(ordered, start_id):
        p["point_id"] = f"P-{i:03d}"
        p["N_h_30m"] = counts_by_district[p["district"]].get(p["stratum"], 0)
    placemarks = "\n".join(
        f'    <Placemark><name>{p["point_id"]}</name><Point><coordinates>{p["lon"]},{p["lat"]},0</coordinates></Point></Placemark>'
        for p in ordered
    )
    kml_path.write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n  <Document>\n'
        f"    <name>Archa validation points</name>\n{placemarks}\n  </Document>\n</kml>\n",
        encoding="utf-8",
    )
    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["point_id", "district", "stratum", "lon", "lat", "N_h_30m"])
        w.writeheader()
        w.writerows(ordered)
    return ordered
