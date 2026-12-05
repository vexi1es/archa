"""Local processing of loss patches (SPEC §9.4 dating, §9.5 causes, §9.11 priority, §12.2 fields).

Input: the per-patch table exported from Earth Engine (`archa patches`), one feature per
patch with yearly means (ndvi_YYYY, nbr_YYYY, ndbi_YYYY, bsi_YYYY, bright_YYYY, nobs_YYYY),
context (terrain, water distance, Dynamic World, Hansen) and FIRMS fire days per window.
Output: results/loss_patches.geojson, results/patch_series.csv, results/loss_by_year_unit.csv.

Thresholds were set on surface reflectance (L2A); our series is top-of-atmosphere (L1C),
so NDVI thresholds are divided by the fitted slope b (config.L1C_TO_L2A).
"""
import csv
import json
import math
import statistics

import ee
from shapely.geometry import shape

from . import aoi, config
from .causes import add_cause_fields

YEARS = list(range(config.BASE_YEAR, config.END_YEAR + 1))
B = config.L1C_TO_L2A[1]
T_LOSS = config.LOSS_DNDVI / B  # sharp drop threshold on the L1C scale
DELTA = 0.1 / B  # "stays below the pre-break mean by 0.1"
SIGMA_FLOOR = 0.03 / B
SEN_SLOPE = -0.02 / B  # per year, gradual decline


# ---------- reading ----------

def download(asset_id):
    """All features of an Earth Engine table asset, page by page (GeoJSON, EPSG:4326)."""
    feats, token = [], None
    while True:
        params = {"assetId": asset_id, "pageSize": 1000}  # earthengine-api >= 1.x takes assetId
        if token:
            params["pageToken"] = token
        page = ee.data.listFeatures(params)
        feats += page.get("features", [])
        token = page.get("nextPageToken") or page.get("next_page_token")
        if not token:
            return feats


def series(props, band):
    """{year: value} for one band, None where the summer had fewer than 3 clear views."""
    out = {}
    for y in YEARS:
        v, n = props.get(f"{band}_{y}"), props.get(f"nobs_{y}")
        out[y] = v if (v is not None and n is not None and n >= config.MIN_OBS) else None
    return out


# ---------- dating ----------

def date_patch(ndvi):
    """Break year t*, its confidence and persistence (SPEC §9.4).

    t* is the summer with the largest NDVI drop after which NDVI stays below the
    pre-break mean by DELTA. year = t* means the change became visible between
    the composites of summers t*-1 and t*.
    """
    valid = [y for y in YEARS if ndvi.get(y) is not None]
    best = None
    for prev_y, t in zip(valid, valid[1:]):  # consecutive valid summers; a cloudy summer widens the window
        pre = [ndvi[y] for y in valid if y < t]
        post = [ndvi[y] for y in valid if y >= t]
        drop = ndvi[t] - ndvi[prev_y]
        stays = statistics.mean(post) < statistics.mean(pre) - DELTA
        key = (stays, -drop)
        if best is None or key > best["key"]:
            best = {"key": key, "t": t, "prev": prev_y, "drop": drop, "pre": pre}
    if best is None:
        return None
    t, drop, pre = best["t"], best["drop"], best["pre"]
    pre_mean = statistics.mean(pre)
    if len(pre) > 1:
        med = statistics.median(pre)
        sigma = max(1.4826 * statistics.median([abs(v - med) for v in pre]), SIGMA_FLOOR)
    else:
        sigma = SIGMA_FLOOR
    year_conf = min(1.0, abs(drop) / sigma / 5)
    held = [ndvi[y] for y in YEARS if y >= t and ndvi[y] is not None]
    below = sum(1 for v in held if v < pre_mean - DELTA)
    persistence = "confirmed" if below >= 2 else "unconfirmed"  # the drop held in at least two summers (t* included)
    return {"year": t, "prev": best["prev"], "drop": drop, "pre_mean": pre_mean,
            "year_conf": round(year_conf, 2), "persistence": persistence}


def sens_slope(values):
    """Median of all pairwise slopes (y_j - y_i) / (j - i) over valid years."""
    pts = [(y, v) for y, v in values.items() if v is not None]
    slopes = [(b[1] - a[1]) / (b[0] - a[0]) for i, a in enumerate(pts) for b in pts[i + 1:]]
    return (statistics.median(slopes), len(pts)) if slopes else (None, len(pts))


# ---------- causes and flags ----------

def cause_patch(p, dating, ndvi, nbr, ndbi, bsi, bright):
    """presumed_cause, cause_conf, cause_detail and the checklist of tested conditions (SPEC §9.5)."""
    t = dating["year"]

    t0 = dating["prev"]  # last valid summer before the break

    def delta(s, a, b):
        return None if s.get(a) is None or s.get(b) is None else s[b] - s[a]

    d_nbr = delta(nbr, t, t0)  # NBR_before - NBR_after
    d_bright = delta(bright, t0, t)
    d_bsi = delta(bsi, t0, t)
    d_ndbi = delta(ndbi, t0, config.END_YEAR)
    fire_days = p.get(f"fire_{t}") or 0
    sharp = dating["drop"] <= T_LOSS
    slope, n_years = sens_slope(ndvi)
    area_m2 = p["area"] * 10000
    compact = 4 * math.pi * area_m2 / (p["perimeter_m"] ** 2) if p.get("perimeter_m") else None
    dw_built_rise = (p.get("dw25_built") or 0) - (p.get("dw18_built") or 0)

    checks = [
        ("dNBR >= 0.27", d_nbr is not None and d_nbr >= 0.27, d_nbr),
        ("FIRMS fire within 1 km in the evidence window", fire_days > 0, fire_days),
        ("dNBR >= 0.44 and darker surface", d_nbr is not None and d_nbr >= 0.44 and (d_bright or 0) < 0, d_nbr),
        ("Sharp one-off NDVI drop", sharp, dating["drop"]),
        ("Brighter surface after the drop", (d_bright or 0) > 0, d_bright),
        ("Compact shape (4πA/P² >= 0.3)", compact is not None and compact >= 0.3, compact),
        ("Gradual decline (Sen's slope <= -0.02/yr over >= 3 years)", slope is not None and slope <= SEN_SLOPE and n_years >= 3 and not sharp, slope),
        ("Built-up rise (ΔNDBI >= 0.1 or ΔDynamic World built >= 0.2)", (d_ndbi or 0) >= 0.1 or dw_built_rise >= 0.2, d_ndbi),
    ]
    c = {name: ok for name, ok, _ in checks}
    detail = None
    if c["dNBR >= 0.27"] and c["FIRMS fire within 1 km in the evidence window"]:
        cause, conf = "fire", "high"
    elif c["dNBR >= 0.44 and darker surface"]:
        cause, conf = "fire", "medium"
    elif sharp and c["Brighter surface after the drop"] and c["Compact shape (4πA/P² >= 0.3)"]:
        cause, conf = "logging", "high"
    elif sharp and (c["Brighter surface after the drop"] or c["Compact shape (4πA/P² >= 0.3)"]):
        cause, conf = "logging", "medium"
    elif c["Gradual decline (Sen's slope <= -0.02/yr over >= 3 years)"]:
        cause, conf = "natural_degradation", "high" if n_years >= 5 else "medium"
    elif sharp:
        cause, conf = "logging", "low"
    else:
        cause, conf = "natural_degradation", "low"
    # Construction also needs an OSM road within 200 m (SPEC §9.5); without the road layer the rule does not fire.
    if cause == "logging" and c["Built-up rise (ΔNDBI >= 0.1 or ΔDynamic World built >= 0.2)"] and p.get("dist_road_m") is not None and p["dist_road_m"] <= 200:
        detail = "construction"
    if t == config.END_YEAR and conf == "high":
        conf = "medium"  # one summer only, persistence not testable
    checklist = [{"rule": name, "passed": bool(ok), "value": "—" if v is None else f"{v:.3f}" if isinstance(v, float) else str(v)} for name, ok, v in checks]
    evidence = {"d_nbr": d_nbr, "d_ndbi": d_ndbi, "d_brightness": d_bright, "d_bsi": d_bsi, "firms_count": int(round(fire_days))}
    return cause, conf, detail, checklist, evidence


def flags_patch(p, dating, ndvi, evidence):
    """Flags for likely false loss (decision D38); they never delete a patch."""
    flags = []
    t = dating["year"]
    no_nbr_drop = evidence["d_nbr"] is not None and evidence["d_nbr"] < 0.1
    no_bsi_rise = evidence["d_bsi"] is not None and evidence["d_bsi"] <= 0
    nxt = ndvi.get(t + 1)
    recovered = t <= 2024 and nxt is not None and nxt >= dating["pre_mean"] - DELTA / 2
    if (no_nbr_drop and no_bsi_rise) or recovered:
        flags.append("possible_grass_drought")
    if (p.get("dw18_crops") or 0) + (p.get("dw18_built") or 0) >= 0.5:
        flags.append("agri_settlement_context")
    if t == config.END_YEAR:
        # the drop shows only in the last summer: it cannot be confirmed yet, and summer 2025 followed
        # the greenest summer of the series (2024), so a dry season can look like loss (run log 5 Dec 18:45)
        flags.append("last_summer_only")
    return flags


# ---------- priority ----------

def priority(patches):
    """Points of SPEC §9.11, levels by rank (top 20 % High, next 30 % Medium), reasons as text."""
    for p in patches:
        pts, why = 0, []
        if p["protected_area"]:
            pts += 2
            why.append("protected area +2")
        if (p.get("slope_deg") or 0) >= 25:
            pts += 1
            why.append("slope ≥ 25° +1")
        if p.get("dist_water_m") is not None and p["dist_water_m"] <= 500:
            pts += 1
            why.append("near water +1")
        if p["year"] >= 2023:
            pts += 1
            why.append("year ≥ 2023 +1")
        if p["area"] >= 1:
            pts += 1
            why.append("area ≥ 1 ha +1")
        if p["cause_conf"] == "high":
            pts += 1
            why.append("high confidence +1")
        p["priority_score"], p["priority_reasons"] = pts, "; ".join(why) or "no extra points"
    ranked = sorted(patches, key=lambda p: (-p["priority_score"], -p["area"]))
    n = len(ranked)
    for i, p in enumerate(ranked):
        p["priority_level"] = "High" if i < 0.2 * n else "Medium" if i < 0.5 * n else "Low"


def default_order(patches):
    """Flagged patches last; inside each group by score, then area, then id (D38)."""
    return sorted(patches, key=lambda p: (bool(p["flags"]), -p["priority_score"], -p["area"], p["id"]))


# ---------- main ----------

def protected_lookup():
    feats = aoi.features()
    return [(config.PROTECTED[k], shape(f["geometry"])) for k, f in feats.items() if k in config.PROTECTED]


_ROADS = None


def road_distance():
    """Distance in metres from a geometry (EPSG:4326) to the nearest OpenStreetMap road (data/osm/roads.geojson,
    made by tools/osm_roads.py); None when the road file is missing."""
    global _ROADS
    if _ROADS is None:
        path = config.ROOT / "data" / "osm" / "roads.geojson"
        if not path.exists():
            _ROADS = False
        else:
            from pyproj import Transformer
            from shapely.ops import transform
            from shapely.strtree import STRtree

            to_utm = Transformer.from_crs("EPSG:4326", config.CRS, always_xy=True).transform
            lines = [transform(to_utm, shape(f["geometry"])) for f in json.loads(path.read_text(encoding="utf-8"))["features"]]
            _ROADS = (STRtree(lines), lines, lambda g: transform(to_utm, g))
    if not _ROADS:
        return lambda geom: None
    tree, lines, proj = _ROADS

    def dist(geom):
        g = proj(geom)
        i = tree.nearest(g)
        return round(float(g.distance(lines[i])), 1)

    return dist


def build(features, district_code):
    prot = protected_lookup()
    road_dist = road_distance()
    out, series_rows = [], []
    for f in features:
        p = f["properties"]
        ndvi, nbr, ndbi, bsi, bright = (series(p, b) for b in ("ndvi", "nbr", "ndbi", "bsi", "bright"))
        dating = date_patch(ndvi)
        if dating is None:
            continue
        geom = shape(f["geometry"])
        if p.get("dist_road_m") is None:
            p["dist_road_m"] = road_dist(geom)
        cause, conf, detail, checklist, ev = cause_patch(p, dating, ndvi, nbr, ndbi, bsi, bright)
        c = geom.representative_point()
        inside = [name for name, g in prot if g.contains(c)]
        rec = {
            "year": dating["year"],
            "area": round(p["area"], 4),
            "presumed_cause": cause,
            "district": p.get("district"),
            "protected_area": inside[0] if inside else None,
            "dist_road_m": p.get("dist_road_m"),
            "dist_water_m": None if p.get("dist_water_m") is None else round(p["dist_water_m"], 1),
            "elev_m": None if p.get("elev_m") is None else round(p["elev_m"]),
            "slope_deg": None if p.get("slope_deg") is None else round(p["slope_deg"], 1),
            "northness": None if p.get("northness") is None else round(p["northness"], 2),
            "year_window": f"{dating['prev']}-07..{dating['year']}-08",
            "year_conf": dating["year_conf"],
            "persistence": dating["persistence"],
            "month_window": None,
            "cause_detail": detail,
            "cause_conf": conf,
            "ndvi_before": round(ndvi[dating["prev"]], 3),
            "ndvi_after": None if ndvi.get(dating["year"]) is None else round(ndvi[dating["year"]], 3),
            "d_ndvi": round(dating["drop"], 3),
            "d_nbr": None if ev["d_nbr"] is None else round(ev["d_nbr"], 3),
            "d_ndbi": None if ev["d_ndbi"] is None else round(ev["d_ndbi"], 3),
            "d_brightness": None if ev["d_brightness"] is None else round(ev["d_brightness"], 4),
            "firms_count": ev["firms_count"],
            "firms_nearest_date": None,
            "hansen_overlap": round(p.get("hansen_overlap") or 0, 2),
            "hansen_year": None if not p.get("hansen_year") else 2000 + int(round(p["hansen_year"])),
            "n_obs_min": int(min(v for v in (p.get(f"nobs_{y}") for y in YEARS) if v is not None)),
            "method_version": "0.1.0",
        }
        rec["flags"] = flags_patch(p, dating, ndvi, ev)
        add_cause_fields(rec)  # derived cause_group and cause_label (causes.py); presumed_cause is unchanged
        rec["_lon"], rec["_lat"] = round(c.x, 6), round(c.y, 6)
        out.append({"geometry": f["geometry"], "properties": rec, "_checklist": checklist,
                    "_series": {y: {"ndvi": ndvi[y], "nbr": nbr[y]} for y in YEARS}})
    # ids by district, year and area
    out.sort(key=lambda o: (o["properties"]["year"], -o["properties"]["area"]))
    seq = {}
    for o in out:
        y = o["properties"]["year"]
        seq[y] = seq.get(y, 0) + 1
        o["properties"]["id"] = f"{district_code}-{y}-{seq[y]:04d}"
    return out


def write(results_dir, items):
    results_dir.mkdir(exist_ok=True)
    props = [o["properties"] for o in items]
    order = {p["id"]: i for i, p in enumerate(default_order(props))}
    items = sorted(items, key=lambda o: order[o["properties"]["id"]])
    fc = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": o["geometry"],
         "properties": {k: v for k, v in o["properties"].items() if not k.startswith("_")}} for o in items]}
    (results_dir / "loss_patches.geojson").write_text(json.dumps(fc, ensure_ascii=False), encoding="utf-8")
    details = {o["properties"]["id"]: {"series": [{"year": y, "ndvi": s["ndvi"], "nbr": s["nbr"]} for y, s in o["_series"].items()],
                                       "checklist": o["_checklist"], "lon": o["properties"]["_lon"], "lat": o["properties"]["_lat"]}
               for o in items}
    (results_dir / "patch_details.json").write_text(json.dumps(details, ensure_ascii=False), encoding="utf-8")
    with open(results_dir / "patch_series.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id"] + [f"ndvi_{y}" for y in YEARS] + [f"nbr_{y}" for y in YEARS])
        for o in items:
            s = o["_series"]
            w.writerow([o["properties"]["id"]] + [s[y]["ndvi"] for y in YEARS] + [s[y]["nbr"] for y in YEARS])
    return fc
