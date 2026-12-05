"""Blind batch for the human check of the product map (v3). No Earth Engine, no network.

    python make_blind_batch.py <repo root> <out dir>

What it does
1. Rasterises the v3 patches (results/loss_patches.geojson) on the 10 m UTM 42N grid of the product and
   checks the pixel counts against results/stats.json and labels/mask_sizes.csv.
2. Draws the new sample S8: random 10 m pixels of v3 inside the tuning box plus 500 m (the part of the
   product that the S7 frame left out), at least 100 m apart and 100 m from every earlier sample point.
   This is the design of S7 (sampling.draw_improved), applied to the complement of its frame.
3. Builds one shuffled batch with neutral ids R-001.. :
     - every earlier sample point that lies inside v3 (S7 and the S6 points with v3 = 1),
     - the S8 points,
     - the S6 points inside v2 only (controls: the labeller cannot assume that every point is a loss).
4. Splits the batch for two and for three labellers, with a shared part for person-to-person agreement.

Files for labellers: for_labellers/*.kml and *.csv (ids R-xxx only).
Files they must not open before they finish: batch_key.csv, validation_loss_v3_tz_strata.csv, validation_loss_v3_tz.kml.
"""
import csv
import json
import math
import random
import sys
from pathlib import Path

import pyproj
from shapely.geometry import Point, Polygon, shape
from shapely.ops import transform
from shapely.prepared import prep

TUNING_BBOX = (69.85, 41.45, 70.15, 41.70)  # config.TUNING_BBOX: W, S, E, N
BUFFER_M = 500      # config.TRAIN_BUFFER_M
MIN_DIST_M = 100    # sampling.draw_improved
PX = 10             # config.SCALE, metres
N_S8, SEED_S8, START_ID = 30, 8, 312
SEED_BATCH = 2026
BLOCK_M = 30        # labelling block, the same as in tools/wayback_chips.py
SHARED = {2: {"in_v3": 8, "s8": 8, "control": 4}, 3: {"in_v3": 5, "s8": 5, "control": 2}}
FIELDS = ["point_id", "class_2025", "class_2018", "sublabel", "crown_cover", "loss_2018_2025", "loss_year", "loss_cause",
          "imagery_source", "imagery_dates", "confidence", "labeler", "comment"]

TO_UTM = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True).transform
TO_LL = pyproj.Transformer.from_crs("EPSG:32642", "EPSG:4326", always_xy=True).transform


def rows(path):
    with open(path, encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh))


def dist_m(a, b):  # the same formula as sampling._distance_m
    dy = (a[1] - b[1]) * 111_320
    dx = (a[0] - b[0]) * 111_320 * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot(dx, dy)


def pixels(geom_utm):
    """Centres of the 10 m grid cells whose centre lies inside the polygon."""
    g = prep(geom_utm)
    x0, y0, x1, y1 = geom_utm.bounds
    out = []
    i0, i1 = math.floor(x0 / PX), math.ceil(x1 / PX)
    j0, j1 = math.floor(y0 / PX), math.ceil(y1 / PX)
    for i in range(i0, i1):
        for j in range(j0, j1):
            c = (i * PX + PX / 2, j * PX + PX / 2)
            if g.contains(Point(c)):
                out.append(c)
    return out


def zone_utm():
    """The tuning box (edges along meridians and parallels, as in aoi.tuning_zone) buffered by 500 m."""
    w, s, e, n = TUNING_BBOX
    k = 200
    ring = ([(w + (e - w) * t / k, s) for t in range(k)] + [(e, s + (n - s) * t / k) for t in range(k)]
            + [(e - (e - w) * t / k, n) for t in range(k)] + [(w, n - (n - s) * t / k) for t in range(k)])
    return transform(TO_UTM, Polygon(ring)).buffer(BUFFER_M, 32)


def block(lon, lat):
    dlat = BLOCK_M / 2 / 111_050
    dlon = BLOCK_M / 2 / (111_320 * math.cos(math.radians(lat)))
    ring = [(lon - dlon, lat - dlat), (lon + dlon, lat - dlat), (lon + dlon, lat + dlat), (lon - dlon, lat + dlat), (lon - dlon, lat - dlat)]
    return " ".join(f"{x:.7f},{y:.7f},0" for x, y in ring)


def kml(title, pts):
    """Each point with the outline of its 30 x 30 m block."""
    style = ('    <Style id="b"><IconStyle><scale>0.6</scale></IconStyle><LineStyle><color>ff00ebff</color><width>2</width></LineStyle>'
             '<PolyStyle><fill>0</fill></PolyStyle></Style>')
    marks = [(f'    <Placemark><name>{name}</name><styleUrl>#b</styleUrl><MultiGeometry><Point><coordinates>{lon},{lat},0</coordinates></Point>'
              f'<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>{block(lon, lat)}</coordinates></LinearRing>'
              f'</outerBoundaryIs></Polygon></MultiGeometry></Placemark>') for name, lon, lat in pts]
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n  <Document>\n'
            f"    <name>{title}</name>\n{style}\n" + "\n".join(marks) + "\n  </Document>\n</kml>\n")


def main():
    repo, out = Path(sys.argv[1]), Path(sys.argv[2])
    labels = repo / "labels"
    feats = json.loads((repo / "results" / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    zone = zone_utm()
    zone_p = prep(zone)

    # 1. product pixels
    px_all, px_zone = {"Bostanlyk": 0, "Zaamin": 0}, []
    for f in feats:
        p = f["properties"]
        cells = pixels(transform(TO_UTM, shape(f["geometry"])))
        px_all[p["district"]] += len(cells)
        if abs(len(cells) - round(float(p["area"]) * 100)) > 0:
            print(f"  note: {p['id']} has {len(cells)} pixels, area attribute {p['area']} ha")
        if p["district"] == "Bostanlyk":
            px_zone += [(c, p["id"], float(p["area"])) for c in cells if zone_p.contains(Point(c))]
    frame = {r["district"]: int(r["v3_pixels"]) for r in rows(labels / "mask_sizes.csv")}
    n_zone = len(px_zone)
    print(f"v3 pixels: Bostanlyk {px_all['Bostanlyk']}, Zaamin {px_all['Zaamin']} (expected 8832 and 489)")
    print(f"Bostanlyk: inside the tuning zone + 500 m {n_zone}, outside {px_all['Bostanlyk'] - n_zone}; "
          f"S7 frame in labels/mask_sizes.csv: {frame['Bostanlyk']}  -> difference {px_all['Bostanlyk'] - n_zone - frame['Bostanlyk']} pixels")

    # earlier sample points (validation and tuning)
    earlier = []
    for name in sorted(labels.glob("*_strata.csv")):
        if name.name.startswith("validation_loss_v3_tz"):
            continue  # the S8 file itself, once it is copied into labels/: a re-run must give the same points
        earlier += [(r["point_id"], float(r["lon"]), float(r["lat"])) for r in rows(name)]
    inside = [pid for pid, lon, lat in earlier if not pid.startswith("T-") and zone_p.contains(Point(TO_UTM(lon, lat)))]
    print(f"earlier validation points inside the zone (must be 0): {len(inside)} {inside[:5]}")

    # 2. S8
    cand = sorted(px_zone)
    rng = random.Random(SEED_S8)
    rng.shuffle(cand)
    s8, tried = [], 0
    for (x, y), patch, area in cand:
        if len(s8) >= N_S8:
            break
        tried += 1
        lon, lat = TO_LL(x, y)
        if all(dist_m((lon, lat), (q[1], q[2])) >= MIN_DIST_M for q in earlier) and all(dist_m((lon, lat), (q["lon"], q["lat"])) >= MIN_DIST_M for q in s8):
            s8.append({"lon": round(lon, 6), "lat": round(lat, 6), "patch": patch, "patch_ha": area})
    for i, q in enumerate(s8):
        q["point_id"] = f"P-{START_ID + i:03d}"
    print(f"S8: {len(s8)} points from {tried} candidates tried; distinct patches {len({q['patch'] for q in s8})}; "
          f"in patches of 1 ha or more: {sum(q['patch_ha'] >= 1 for q in s8)}")
    out.mkdir(parents=True, exist_ok=True)
    (out / "for_labellers").mkdir(exist_ok=True)
    with open(out / "validation_loss_v3_tz_strata.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["point_id", "district", "stratum", "lon", "lat", "N_h"])
        for q in s8:
            # district "Bostanlyk TZ" and stratum 7: if this file is added to score.read_design, the scorer treats the
            # points as their own "S1 v3" cell of size N_h and does not pool them with the S7 points of Bostanlyk
            w.writerow([q["point_id"], "Bostanlyk TZ", 7, q["lon"], q["lat"], n_zone])
    (out / "validation_loss_v3_tz.kml").write_text(kml("Archa validation points (S8)", [(q["point_id"], q["lon"], q["lat"]) for q in s8]), encoding="utf-8")

    # 3. batch
    maps = {r["point_id"]: r for r in rows(labels / "map_values.csv")}
    s7 = rows(labels / "validation_loss_v3_strata.csv")
    s6 = rows(labels / "validation_loss_extra_strata.csv")
    batch = [{"point_id": r["point_id"], "lon": float(r["lon"]), "lat": float(r["lat"]), "group": "in_v3", "sample": "S7", "district": r["district"]} for r in s7]
    for r in s6:
        m = maps.get(r["point_id"], {})
        if m.get("v3") == "1":
            batch.append({"point_id": r["point_id"], "lon": float(r["lon"]), "lat": float(r["lat"]), "group": "in_v3", "sample": "S6", "district": r["district"]})
        elif m.get("v2") == "1":
            batch.append({"point_id": r["point_id"], "lon": float(r["lon"]), "lat": float(r["lat"]), "group": "control", "sample": "S6", "district": r["district"]})
    batch += [{"point_id": q["point_id"], "lon": q["lon"], "lat": q["lat"], "group": "s8", "sample": "S8", "district": "Bostanlyk"} for q in s8]
    rng = random.Random(SEED_BATCH)
    batch.sort(key=lambda b: b["point_id"])
    rng.shuffle(batch)
    for i, b in enumerate(batch, 1):
        b["r_id"] = f"R-{i:03d}"
    counts = {g: sum(b["group"] == g for b in batch) for g in ("in_v3", "s8", "control")}
    print(f"batch: {len(batch)} points = {counts['in_v3']} inside v3 (earlier samples) + {counts['s8']} S8 + {counts['control']} controls (v2 only)")

    # 4. splits
    for k in (2, 3):
        names = "ABC"[:k]
        rng = random.Random(SEED_BATCH + k)
        shared = []
        for g, n in SHARED[k].items():
            part = [b for b in batch if b["group"] == g]
            shared += rng.sample(part, min(n, len(part)))
        shared_ids = {b["r_id"] for b in shared}
        own = [b for b in batch if b["r_id"] not in shared_ids]
        rng.shuffle(own)
        for idx, name in enumerate(names):
            mine = shared + own[idx::k]
            rng2 = random.Random(SEED_BATCH + 10 * k + idx)
            rng2.shuffle(mine)
            for b in mine:
                b.setdefault(f"split{k}", [])
                b[f"split{k}"].append(name)
            stem = out / "for_labellers" / f"batch{k}_{name}"
            stem.with_suffix(".kml").write_text(kml(f"Archa points, batch {name}", [(b["r_id"], b["lon"], b["lat"]) for b in mine]), encoding="utf-8")
            with open(stem.with_suffix(".csv"), "w", encoding="utf-8-sig", newline="") as fh:
                w = csv.DictWriter(fh, fieldnames=FIELDS)
                w.writeheader()
                for b in mine:
                    w.writerow({"point_id": b["r_id"]})
            print(f"  split for {k} labellers, {name}: {len(mine)} points ({len(shared)} shared)")
    with open(out / "batch_key.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["r_id", "point_id", "group", "sample", "district", "lon", "lat", "split2", "split3"])
        for b in batch:
            w.writerow([b["r_id"], b["point_id"], b["group"], b["sample"], b["district"], b["lon"], b["lat"], "".join(b["split2"]), "".join(b["split3"])])
    print("written to", out)


if __name__ == "__main__":
    main()
