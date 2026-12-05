"""Near-real-time alerts on new Sentinel-2 acquisitions (docs/alerts.md).

The frozen product (loss map v3) answers "what was lost between summer 2018 and summer 2025". This module
watches new Sentinel-2 L1C acquisitions and lists candidate sites where forest of the last product summer
lost NDVI in one new scene. It reuses the product's masks, thresholds, assets and minimum mapping unit and
never changes the product.

- check:  acquisitions newer than the state file, with the share of forest-2018 pixels that are clear
          (Cloud Score+, snow, terrain shadow and water masks of gee/masks.py), on a 100 m grid;
- detect: candidate polygons for one acquisition (10 m, the product's thresholds and 0.1 ha MMU);
- notify: a short message, sent to Telegram only when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set,
          otherwise printed (dry run); results/alerts/latest.json is always written.

Season and quality guard: outside June-September, or when less than VALID_MIN of the forest pixels are
clear, the answer is "no assessment (snow or cloud)", never "no loss".
"""
import datetime as dt
import json
import os

from . import config

SCHEMA = "archa-alerts/1"
STATE_FILE = config.DATA / "alerts_state.json"  # git-ignored (data/*)
OUT_DIR = config.ROOT / "results" / "alerts"
V3_PATCHES = config.ROOT / "results" / "loss_patches.geojson"  # the frozen map, 226 patches

DISTRICTS = {"bostanlyk": "Bostanlyk", "zaamin": "Zaamin"}  # key = asset suffix (p0_<key>, series_<key>)
CODES = {"bostanlyk": "BOS", "zaamin": "ZAA"}

# Assessment window: 1 June .. 15 August. Before: snow and leaf-out; after: late-summer browning. The 2025-08-28
# replay flagged 621 ha (1,917 sites) in one scene, the 2025-07-19 replay 72 ha (docs/alerts.md).
SEASON = ((6, 1), (8, 15))
TREE_MIN = 0.5  # a site is on tree land when >= half its pixels are product tree land (_tree_land)
MIN_ALERT_HA = 0.5  # size floor for an alert (the product's 0.1 ha MMU still shapes the sites)
VALID_MIN = 0.5  # at least half of the forest pixels inside the footprint must be clear, else "no assessment"
COVER_MIN = 0.2  # the acquisition footprint must hold at least this share of the district's forest
LOOKBACK_DAYS = 30  # first run without a state file looks this far back
CHECK_SCALE = 100  # m; the same grid as level.clear_share
REPEAT_MIN = 0.5  # a site is "seen again" when >= half its pixels also dropped in the previous clear acquisition
CONFIRM_WINDOW_DAYS = 20  # look this far back for that previous clear acquisition
CONFIRM_COVER_MIN = 0.9  # and take only one that covers (almost) all of the district's forest
CHECK_BATCH = 4  # acquisition days per Earth Engine request
# Reference NDVI for the drop: "multiyear" = per-pixel median of the product's July-August composites from 2018 to
# the last summer before the scene; "last" = that last summer alone. Chosen after the 2025-08-28 replay (docs/alerts.md):
# against summer 2024 alone, the greenest summer of the series, a normal dry August flagged 772 ha.
REFERENCE = os.environ.get("ARCHA_ALERTS_REFERENCE", "multiyear")
DETECT_SCALE = config.SCALE  # 10 m, the product grid
STATS_SCALE = 20  # m; valid share of the forest domain (the series grid)
CONTEXT_BUFFER_M = 100  # valid share around each candidate (cloud-edge check)
MAX_FEATURES = 3000
SCENE_BANDS = ["B3", "B4", "B8", "B11"]  # NDVI (B4, B8) and the snow test (B3, B8, B11)
SETTLEMENT = {"radius_m": 100, "dw_built": 0.15}  # = improved.V3_SETTLEMENT
DISCLAIMER = "Candidates from a single acquisition, not validated"  # single-date mode
AI_PREVIEW_NOTE = ("AI-read preview of Sentinel-2 true-colour thumbnails (reference summer composite and the alert date), "
                   "written by an AI model; not validation")
DISCLAIMER_TWO = "Candidates seen on two acquisitions, none validated"  # default (two-date confirmation)
HANSEN = "UMD/hansen/global_forest_change_2025_v1_13"
WORLDCOVER_2020 = "ESA/WorldCover/v100"


# ---------- rules (pure, tested offline) ----------

def thresholds():
    """(forest NDVI, loss ΔNDVI) on the L1C scale: the product's L2A thresholds through the fitted line (docs/runs.md 17:36)."""
    a, b = config.L1C_TO_L2A
    return (config.FOREST_NDVI - a) / b, config.LOSS_DNDVI / b


def reference_summer(date):
    """The product summer composite a scene is compared with: the last product summer before the scene's summer.

    A 2025 scene is compared with summer 2024; any scene from 2026 on with summer 2025 (the last product summer).
    """
    year = date.year
    if date.month < SEASON[0][0]:
        year -= 1  # spring scenes belong to the previous summer's window
    ref = min(year - 1, config.END_YEAR)
    if ref < config.BASE_YEAR:
        raise ValueError(f"no product summer before {date}: the series starts in {config.BASE_YEAR}")
    return ref


def guard(date, valid_share, coverage=None):
    """None when the acquisition can be assessed, else the reason for "no assessment" (never "no loss").

    valid_share: clear forest pixels / forest pixels inside the acquisition footprint;
    coverage: forest pixels inside the footprint / all forest pixels of the district.
    """
    if not in_season(date):
        return ("season: outside 1 June - 15 August (snow, leaf-off or late-summer browning): "
                "no assessment, not 'no loss'")
    if coverage is not None and coverage < COVER_MIN:
        return (f"the acquisition covers only {coverage:.0%} of the district's forest (limit {COVER_MIN:.0%}): "
                "no assessment, not 'no loss'")
    if valid_share is None:
        return "no Cloud Score+ mask for this acquisition yet: no assessment, not 'no loss'"
    if valid_share < VALID_MIN:
        return (f"snow or cloud: only {valid_share:.0%} of forest pixels clear (limit {VALID_MIN:.0%}): "
                "no assessment, not 'no loss'")
    return None


def in_season(date):
    (m0, d0), (m1, d1) = SEASON
    return (m0, d0) <= (date.month, date.day) <= (m1, d1)


def parse_date(text):
    return dt.date.fromisoformat(text)


def links(lat, lon, date):
    """Copernicus Browser on that acquisition (true colour), and an OpenStreetMap pin."""
    d = date.isoformat()
    return {
        "scene": (f"https://browser.dataspace.copernicus.eu/?zoom=15&lat={lat:.5f}&lng={lon:.5f}&datasetId=S2_L1C_CDAS"
                  f"&fromTime={d}T00%3A00%3A00.000Z&toTime={d}T23%3A59%3A59.999Z&layerId=1_TRUE_COLOR"),
        "map": f"https://www.openstreetmap.org/?mlat={lat:.5f}&mlon={lon:.5f}#map=16/{lat:.5f}/{lon:.5f}",
    }


def load_v3(district_name, path=V3_PATCHES):
    """(id, year, shapely geometry) of the frozen v3 patches of one district."""
    from shapely.geometry import shape

    fc = json.loads(path.read_text(encoding="utf-8"))
    return [(f["properties"]["id"], f["properties"]["year"], shape(f["geometry"]))
            for f in fc["features"] if f["properties"].get("district") == district_name]


def classify(features, key, date, v3):
    """Split raw candidate polygons into new sites and sites that touch a frozen v3 patch.

    features: GeoJSON features (EPSG:4326) with properties area_ha, mean_drop, valid_share.
    Returns (new, known): lists of candidate dicts, repeated sites first, then by area, largest first.
    """
    from shapely.geometry import shape
    from shapely.strtree import STRtree

    tree = STRtree([g for _, _, g in v3]) if v3 else None
    new, known = [], []
    for f in features:
        g = shape(f["geometry"])
        p = f.get("properties", {})
        c = g.representative_point()
        hits = []
        if tree is not None:
            hits = [v3[int(i)] for i in tree.query(g) if v3[int(i)][2].intersects(g)]
        rec = {
            "area_ha": round(float(p.get("area_ha", 0.0)), 3),
            "lon": round(c.x, 6),
            "lat": round(c.y, 6),
            "mean_drop": None if p.get("mean_drop") is None else round(float(p["mean_drop"]), 3),
            "valid_share": None if p.get("valid_share") is None else round(float(p["valid_share"]), 3),
            "repeat_share": None if p.get("repeat_share") is None else round(float(p["repeat_share"]), 3),
            "tree_share": None if p.get("tree_share") is None else round(float(p["tree_share"]), 3),
            "status": "requires_review",
            "links": links(c.y, c.x, date),
            "geometry": f["geometry"],
        }
        rec["confirmed"] = rec["repeat_share"] is not None and rec["repeat_share"] >= REPEAT_MIN
        share = 1.0 if rec["tree_share"] is None else rec["tree_share"]
        rec["on_tree_land"] = share >= TREE_MIN
        rec["tree_area_ha"] = round(rec["area_ha"] * share, 3)
        if hits:
            rec["v3_ids"] = sorted(h[0] for h in hits)
            rec["v3_years"] = sorted({h[1] for h in hits})
            known.append(rec)
        else:
            new.append(rec)
    new.sort(key=lambda r: (not r["confirmed"], -r["area_ha"]))  # repeated sites first, then by area
    known.sort(key=lambda r: (not r["confirmed"], -r["area_ha"]))
    stamp = date.strftime("%Y%m%d")
    for i, r in enumerate(new, 1):
        r["id"] = f"ALR-{CODES[key]}-{stamp}-{i:04d}"
    for i, r in enumerate(known, 1):
        r["id"] = f"KNOWN-{CODES[key]}-{stamp}-{i:04d}"
    return new, known


def method():
    t_forest, t_loss = thresholds()
    return {
        "level": config.LEVEL,
        "forest_ndvi_l1c": round(t_forest, 4),
        "loss_dndvi_l1c": round(t_loss, 4),
        "mmu_ha": config.MMU_PIXELS * config.SCALE ** 2 / 10000,
        "season": "%02d-%02d..%02d-%02d" % (SEASON[0] + SEASON[1]),
        "min_alert_ha": MIN_ALERT_HA,
        "confirmation": ("default: a site counts only if >= 50 % of its pixels are candidate pixels in the previous "
                         "clear acquisition too (same season, <= 20 days before, >= 90 % of the forest in its footprint)"),
        "valid_min": VALID_MIN,
        "reference": (f"{REFERENCE}: per-pixel median of the product's July-August NDVI composites from 2018 to the last "
                      "summer before the scene (series_<district> asset, >= 3 clear views)" if REFERENCE == "multiyear" else
                      f"{REFERENCE}: the product's July-August NDVI composite of the last summer before the scene"),
        "domain": ("candidate pixels: forest 2018 (P0) AND above the forest threshold in the last product summer before "
                   "the scene (2024 for a 2025 scene); the guard and the scene offset use that AND product tree land"),
        "scene_offset": ("median NDVI change (scene - reference) over the clear forest domain, 20 m; subtracted from "
                         "every pixel before the thresholds (haze, phenology)"),
        "candidate": ("domain AND (scene NDVI - reference NDVI - scene offset) <= loss threshold AND that drop / reference "
                      "NDVI <= -25 % (the product's relative-drop rule) AND scene NDVI below the forest threshold, "
                      ">= 0.1 ha, 8-connected, 10 m"),
        "masks": "Cloud Score+ cs_cdf >= 0.60, snow (NDSI > 0.4), terrain self-shadow (cos i < 0.25), JRC water (gee/masks.py)",
        "known": "a candidate that intersects a patch of the frozen v3 map is listed as known, not new",
        "tree_land": ("default: a site counts only if >= 50 % of its pixels are product tree land (v3 tree prior: Hansen "
                      "treecover2000 >= 30 % OR WorldCover 2020 trees OR Dynamic World 2018 P(trees) >= 0.5; not cropland; "
                      "outside 2018 settlements (mean Dynamic World 2018 P(built) within 100 m below 0.15); "
                      "not a v3 loss pixel); the size floor applies to that part"),
    }


# ---------- Earth Engine (mocked in tests) ----------

def _region(key):
    from . import aoi

    return aoi.district(DISTRICTS[key])


def _scenes(region, start, end):
    """L1C scenes over the region joined with Cloud Score+ (same join as gee/composites.scenes, no summer filter)."""
    import ee

    from .gee import data

    col = ee.ImageCollection(data.S2_L1C).filterBounds(region).filterDate(start, end)
    return col.linkCollection(ee.ImageCollection(data.CLOUD_SCORE_PLUS), ["cs_cdf"])


def _masked_mosaic(region, date):
    """All tiles of one acquisition day, masked by the product's own masker (gee/masks.make_masker), as one image."""
    import ee

    from .gee import masks

    d = ee.Date(date.isoformat())
    return _scenes(region, d, d.advance(1, "day")).map(masks.make_masker(config.LEVEL, SCENE_BANDS)).mosaic()


def _footprint(region, date):
    """1 where the acquisition has data at all (raw L1C, before any mask), else 0."""
    import ee

    from .gee import data

    d = ee.Date(date.isoformat())
    col = ee.ImageCollection(data.S2_L1C).filterBounds(region).filterDate(d, d.advance(1, "day"))
    return col.select("B4").mosaic().mask().gt(0).unmask(0)


def _forest18(key):
    import ee

    return ee.Image(f"{config.ASSET_ROOT}/p0_{key}").select("forest_2018").eq(1)


def list_acquisitions_ee(key, since, until):
    """Acquisition days over a district in (since, until], with tiles, tile cloud %, Cloud Score+ availability and
    the share of forest-2018 pixels that are clear (100 m grid). One metadata call and one reduction call."""
    import ee

    from .gee import data

    region = _region(key)
    start, end = (since + dt.timedelta(days=1)).isoformat(), (until + dt.timedelta(days=1)).isoformat()
    col = ee.ImageCollection(data.S2_L1C).filterBounds(region).filterDate(start, end)
    cs = ee.ImageCollection(data.CLOUD_SCORE_PLUS).filterBounds(region).filterDate(start, end)
    meta = ee.Dictionary({
        "t": col.aggregate_array("system:time_start"),
        "tile": col.aggregate_array("MGRS_TILE"),
        "cloud": col.aggregate_array("CLOUDY_PIXEL_PERCENTAGE"),
        "id": col.aggregate_array("system:index"),
        "cs": cs.aggregate_array("system:index"),
    }).getInfo()
    days = {}
    cs_ids = set(meta["cs"])
    for t, tile, cloud, sid in zip(meta["t"], meta["tile"], meta["cloud"], meta["id"]):
        d = dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc).date()
        rec = days.setdefault(d, {"tiles": [], "cloudy_pct": [], "cs_tiles": 0})
        rec["tiles"].append(tile)
        rec["cloudy_pct"].append(round(cloud, 1))
        rec["cs_tiles"] += sid in cs_ids
    if not days:
        return []
    forest = _forest18(key).selfMask()
    shares, dates = {}, sorted(days)
    for i in range(0, len(dates), CHECK_BATCH):  # Earth Engine limits concurrent aggregations per request
        batch = {}
        for d in dates[i:i + CHECK_BATCH]:
            valid = _masked_mosaic(region, d).select("B4").mask().gt(0).unmask(0).rename("valid")
            img = valid.addBands(_footprint(region, d).rename("cover")).updateMask(forest)
            batch[d.isoformat()] = img.reduceRegion(ee.Reducer.mean(), region, CHECK_SCALE, config.CRS,
                                                    maxPixels=1e10, tileScale=4)
        shares.update(ee.Dictionary(batch).getInfo())
    out = []
    for d in sorted(days):
        rec = days[d]
        r = shares.get(d.isoformat()) or {}
        cover, valid = r.get("cover"), r.get("valid")
        share = None if (not cover or valid is None or not rec["cs_tiles"]) else min(1.0, valid / cover)
        out.append({"date": d.isoformat(), "tiles": sorted(set(rec["tiles"])), "cloudy_pct": rec["cloudy_pct"],
                    "cloud_score_plus": rec["cs_tiles"] > 0,
                    "coverage": None if cover is None else round(cover, 3),
                    "valid_share": None if share is None else round(share, 3)})
    return out


def _tree_land(key, s):
    """1 on tree-covered land as the product (v3 rule, improved.mask_v3) defines it: trees in 2018 by the strict prior
    (Hansen treecover2000 >= 30 % OR WorldCover 2020 trees OR Dynamic World 2018 P(trees) >= 0.5), not cropland,
    outside 2018 settlements (mean Dynamic World 2018 P(built) within 100 m below 0.15); and not inside an existing
    v3 loss pixel (loss_v3_<district> asset)."""
    import ee

    from . import improved

    tc2000 = ee.Image(HANSEN).select("treecover2000").unmask(0)
    wc20 = ee.ImageCollection(WORLDCOVER_2020).first().select("Map")
    trees = (tc2000.gte(improved.V3_TREES["hansen_tc2000"]).Or(wc20.eq(10))
             .Or(s.select("dw18_trees").divide(10000).gte(improved.V3_TREES["dw_trees"])))
    crop = wc20.eq(40).Or(s.select("dw18_crops").divide(10000).gte(improved.DW_CROPS))
    settlement = (s.select("dw18_built").divide(10000).reproject(config.CRS, None, 20)
                  .focalMean(SETTLEMENT["radius_m"], "circle", "meters").gte(SETTLEMENT["dw_built"]))
    v3 = ee.Image(f"{config.ASSET_ROOT}/loss_v3_{key}").unmask(0).gt(0)
    return trees.And(crop.Not()).And(settlement.Not()).And(v3.Not()).unmask(0).rename("tree")


def _domain_and_drop(key, region, date, ref_year, loose=False):
    """(domain, drop, ndvi, valid, covered, tree) for one acquisition.

    domain: forest 2018 (P0) AND above the forest threshold in the last product summer before the scene, AND, unless
    loose, product tree land (_tree_land). Candidate pixels are always cut from the forest part alone so the funnel can
    count the tree-land step; `tree` is returned for that per-site share."""
    import ee

    from . import improved

    t_forest, _ = thresholds()
    p0 = ee.Image(f"{config.ASSET_ROOT}/p0_{key}")
    s = ee.Image(f"{config.ASSET_ROOT}/series_{key}")
    def summer(y):
        return s.select(f"ndvi_{y}").divide(10000).updateMask(s.select(f"nobs_{y}").gte(config.MIN_OBS))

    last = summer(ref_year)  # still forest in the last product summer
    if REFERENCE == "multiyear":  # per-pixel median of the product summers BASE_YEAR..ref_year
        ref = ee.ImageCollection([summer(y).rename("ndvi") for y in range(config.BASE_YEAR, ref_year + 1)]).median()
    else:
        ref = last
    forest = p0.select("forest_2018").eq(1).And(last.gte(t_forest)).unmask(0)
    tree = _tree_land(key, s)
    domain = forest if loose else forest.And(tree)  # the guard and the scene offset are computed on this
    scene = _masked_mosaic(region, date)
    ndvi = scene.normalizedDifference(["B8", "B4"]).rename("ndvi")
    drop = ndvi.subtract(ref).rename("drop")
    valid = scene.select("B4").mask().gt(0).unmask(0).And(domain)
    covered = _footprint(region, date).And(domain)
    return domain, drop, ndvi, valid, covered, tree, forest


def detect_stats_ee(key, date, ref_year, loose=False):
    """Forest-domain pixels, those inside the acquisition footprint and the clear ones (20 m grid): the quality guard."""
    import ee

    region = _region(key)
    domain, drop, _, valid, covered, _, _ = _domain_and_drop(key, region, date, ref_year, loose)
    counts = ee.Image.cat(domain.rename("domain"), covered.rename("covered"), valid.rename("valid")).reduceRegion(
        ee.Reducer.sum(), region, STATS_SCALE, config.CRS, maxPixels=1e10, tileScale=4)
    median = drop.updateMask(valid).reduceRegion(ee.Reducer.median(), region, STATS_SCALE, config.CRS,
                                                 maxPixels=1e10, tileScale=4)
    r = ee.Dictionary({"c": counts, "m": median}).getInfo()
    return {"domain_px": r["c"].get("domain") or 0, "covered_px": r["c"].get("covered") or 0,
            "valid_px": r["c"].get("valid") or 0, "median_drop": r["m"].get("drop")}


def _candidate_pixels(key, region, date, ref_year, offset, loose=False):
    """(candidate 0/1 on the forest part, offset-corrected drop, domain, valid, tree) before the minimum mapping unit."""
    from . import improved

    t_forest, t_loss = thresholds()
    domain, drop, ndvi, valid, _, tree, forest = _domain_and_drop(key, region, date, ref_year, loose)
    corrected = drop.subtract(offset).rename("drop")
    ref = ndvi.subtract(drop)  # = reference NDVI
    rel = corrected.divide(ref.max(0.01)).lte(improved.REL_DROP)  # the product's relative-drop rule (<= -25 %)
    cand = forest.And(corrected.lte(t_loss)).And(rel).And(ndvi.lt(t_forest)).unmask(0)
    return cand, corrected, domain, valid, tree


def detect_vectors_ee(key, date, ref_year, offset=0.0, prev=None, loose=False):
    """Candidate polygons (GeoJSON, EPSG:4326) with area_ha, mean_drop, valid_share and repeat_share.

    offset: the scene's median NDVI change over the clear forest domain; it is subtracted from every pixel, so a
    hazy scene or a late-summer scene that is greener or browner as a whole does not turn into loss.
    prev: (date, offset) of the previous clear acquisition; repeat_share = share of the polygon's pixels that are
    candidate pixels in that acquisition too (None when there is no previous acquisition).
    """
    import ee

    region = _region(key)
    cand, drop, domain, valid, tree = _candidate_pixels(key, region, date, ref_year, offset, loose)
    cand = cand.reproject(config.CRS, None, DETECT_SCALE)
    size = cand.selfMask().connectedPixelCount(maxSize=config.MMU_PIXELS, eightConnected=True)
    cand = cand.And(size.unmask(0).gte(config.MMU_PIXELS)).selfMask().rename("cand")
    # clear share of the forest domain within CONTEXT_BUFFER_M of each pixel (20 m grid), averaged per polygon:
    # a candidate next to masked cloud or snow is suspicious (cloud edge)
    ring = (valid.updateMask(domain).reproject(config.CRS, None, STATS_SCALE)
            .focalMean(CONTEXT_BUFFER_M, "circle", "meters").rename("ring"))
    bands, names = [drop, ring, tree], ["drop", "ring", "tree"]
    if prev:
        rep = _candidate_pixels(key, region, prev[0], ref_year, prev[1], loose)[0]
        bands.append(rep.rename("rep"))
        names.append("rep")
    vec = cand.addBands(bands).reduceToVectors(
        geometry=region, crs=config.CRS, scale=DETECT_SCALE, geometryType="polygon", eightConnected=True,
        labelProperty="label", reducer=ee.Reducer.mean().forEach(names), maxPixels=1e10, tileScale=4)

    def attrs(f):
        g = f.geometry()
        return ee.Feature(g.transform("EPSG:4326", 0.1), {
            "area_ha": g.area(1, config.CRS).divide(10000), "mean_drop": f.get("drop"), "valid_share": f.get("ring"),
            "repeat_share": f.get("rep") if prev else None, "tree_share": f.get("tree")})

    feats = vec.limit(MAX_FEATURES).map(attrs).getInfo()["features"]
    return len(feats), feats  # len == MAX_FEATURES means the list may be truncated


# ---------- commands ----------

def load_state(path=STATE_FILE):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def save_state(state, path=STATE_FILE):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, indent=2), encoding="utf-8")


def check(keys, today, since=None, state_path=STATE_FILE, save=True, lister=None):
    """Acquisitions newer than the state file (or `since`), each with its guard verdict. Updates the state."""
    lister = lister or list_acquisitions_ee
    state = load_state(state_path)
    out = []
    for key in keys:
        last = since or (parse_date(state[key]["last_acquisition"]) if key in state
                         else today - dt.timedelta(days=LOOKBACK_DAYS))
        acqs = lister(key, last, today)
        for a in acqs:
            reason = guard(parse_date(a["date"]), a["valid_share"], a.get("coverage"))
            a.update({"district": DISTRICTS[key], "key": key, "assessable": reason is None,
                      "status": "assessable" if reason is None else "no_assessment", "reason": reason})
        out += acqs
        if save:
            newest = max([a["date"] for a in acqs], default=None)
            if newest:
                state[key] = {"last_acquisition": newest, "checked_at": today.isoformat()}
            else:
                state.setdefault(key, {"last_acquisition": last.isoformat()})["checked_at"] = today.isoformat()
    if save:
        save_state(state, state_path)
    return out


def previous_clear(key, date, lister=None):
    """The latest assessable acquisition of the same season in the CONFIRM_WINDOW_DAYS before `date` that covers
    nearly all of the district's forest, or None."""
    lister = lister or list_acquisitions_ee
    start = max(date - dt.timedelta(days=CONFIRM_WINDOW_DAYS + 1), dt.date(date.year, *SEASON[0]) - dt.timedelta(days=1))
    for a in reversed(lister(key, start, date - dt.timedelta(days=1))):
        d = parse_date(a["date"])
        if guard(d, a["valid_share"], a.get("coverage")) is None and (a.get("coverage") or 0) >= CONFIRM_COVER_MIN:
            return d
    return None


STAGES = ("single_date", "two_dates", "tree_land", "alert")


def _stage(c, two_dates, min_ha, tree=True):
    """'alert' when the site passes every active filter, else the last step it passed (STAGES order)."""
    last = "single_date"
    if two_dates:
        if not c["confirmed"]:
            return last
        last = "two_dates"
    if tree:
        if not c["on_tree_land"]:
            return last
        last = "tree_land"
    area = c["tree_area_ha"] if tree else c["area_ha"]
    return "alert" if area >= min_ha else last


def _count(items):
    return {"n": len(items), "area_ha": round(sum(c["area_ha"] for c in items), 2)}


def detect(key, date, stats_fn=None, vectors_fn=None, v3=None, two_dates=True, lister=None, confirm_date=None,
           min_ha=None, loose=False):
    """One acquisition, one district: an acquisition record (schema in docs/alerts.md).

    Default (two_dates=True): a site counts only if it is also detected on the previous clear acquisition
    (previous_clear, or confirm_date); without one the answer is "no assessment". Then the size floor min_ha.
    Then (unless loose) product tree land: >= half of the site's pixels on _tree_land, and the size floor applies
    to the tree-land part of the site. The record keeps the counts of each step in `funnel`; `candidates` holds the
    alerts only. loose=True: forest by NDVI alone, no tree-land step (the first version of this module).
    """
    kw = {"loose": True} if loose else {}
    stats_fn = stats_fn or detect_stats_ee
    vectors_fn = vectors_fn or detect_vectors_ee
    min_ha = MIN_ALERT_HA if min_ha is None else min_ha
    ref_year = reference_summer(date)
    rec = {"district": DISTRICTS[key], "key": key, "date": date.isoformat(), "reference_summer": ref_year,
           "mode": "two_dates" if two_dates else "single_date", "min_alert_ha": min_ha,
           "land": "forest_ndvi" if loose else "product_tree_land",
           "valid_share": None, "status": "no_assessment", "reason": None, "confirm_date": None,
           "n_new": 0, "n_known_v3": 0, "n_raw": 0, "truncated": False, "funnel": None,
           "candidates": [], "known_v3": []}
    if not in_season(date):  # no Earth Engine call outside the season
        rec["reason"] = guard(date, None)
        return rec
    st = stats_fn(key, date, ref_year, **kw)
    covered = st.get("covered_px", st["domain_px"])
    share = min(1.0, st["valid_px"] / covered) if covered else 0.0
    coverage = covered / st["domain_px"] if st["domain_px"] else 0.0
    rec["valid_share"] = round(share, 3)
    rec["coverage"] = round(coverage, 3)
    rec["domain_ha"] = round(st["domain_px"] * STATS_SCALE ** 2 / 10000, 1)
    rec["reason"] = guard(date, share, coverage)
    if rec["reason"]:
        return rec
    offset = st.get("median_drop") or 0.0
    rec["scene_offset"] = round(offset, 4)
    prev = None
    if two_dates:
        d2 = confirm_date or previous_clear(key, date, lister)
        if d2 is None:
            rec["reason"] = (f"no earlier clear acquisition within {CONFIRM_WINDOW_DAYS} days in the season to confirm "
                             "the drop: no assessment, not 'no loss'")
            return rec
        st2 = stats_fn(key, d2, ref_year, **kw)
        prev = (d2, st2.get("median_drop") or 0.0)
        rec["confirm_date"] = d2.isoformat()
        rec["confirm_scene_offset"] = round(prev[1], 4)
    n, feats = vectors_fn(key, date, ref_year, offset, prev, **kw)
    new, known = classify(feats, key, date, v3 if v3 is not None else load_v3(DISTRICTS[key]))
    for c in new + known:
        c["stage"] = _stage(c, two_dates, min_ha, not loose)
    reached = {st: [c for c in new if STAGES.index(c["stage"]) >= STAGES.index(st)] for st in STAGES}
    alerts = reached["alert"]
    alerts_known = [c for c in known if c["stage"] == "alert"]
    alerts.sort(key=lambda c: -c["area_ha"])
    alerts_known.sort(key=lambda c: -c["area_ha"])
    rec.update({
        "status": "assessed", "n_raw": n, "truncated": n >= MAX_FEATURES,
        "funnel": {"single_date": _count(new), "two_dates": _count(reached["two_dates"]) if two_dates else None,
                   "tree_land": None if loose else _count(reached["tree_land"]),
                   "size_floor": _count(alerts),
                   "known_v3": {"single_date": _count(known), "alerts": _count(alerts_known)}},
        "n_new": len(alerts), "new_area_ha": _count(alerts)["area_ha"], "n_known_v3": len(alerts_known),
        "candidates": alerts, "known_v3": alerts_known, "_sites": new + known})
    return rec


def reference_label(ref_year):
    if REFERENCE == "multiyear" and ref_year > config.BASE_YEAR:
        return f"median of summers {config.BASE_YEAR}-{ref_year}"
    return f"summer {ref_year}"


def message(rec, top=5):
    """Plain-text alert for one acquisition record: honest totals, then the `top` largest alerts."""
    head = f"Archa forest alert: {rec['district']}, Sentinel-2 acquisition {rec['date']}"
    if rec["status"] != "assessed":
        return f"{head}\nNo assessment: {rec['reason']}."
    f = rec["funnel"]
    floor = f"{rec['min_alert_ha']:g} ha"
    lines = [head, f"Forest NDVI drop vs {reference_label(rec['reference_summer'])}; scene covers "
                   f"{rec.get('coverage', 1):.0%} of the forest, {rec['valid_share']:.0%} of it clear."]
    if f["two_dates"] is not None:
        seen = (f"{f['two_dates']['n']} candidates on two dates ({rec['confirm_date']} and {rec['date']}; "
                f"{f['single_date']['n']} on this date alone)")
        before_tree = f["two_dates"]["n"]
    else:
        seen = f"{f['single_date']['n']} candidates on this single date"
        before_tree = f["single_date"]["n"]
    if f.get("tree_land") is not None:
        other = before_tree - f["tree_land"]["n"]
        if not f["size_floor"]["n"]:
            small = f["tree_land"]["n"]
            lines.append(f"No new candidates on tree-covered land; {other} changes on other land ignored"
                         + (f", {small} on tree land smaller than {floor}" if small else "")
                         + f". Before the tree-land step: {seen}.")
        else:
            lines.append(f"{seen}; {f['tree_land']['n']} on tree-covered land, {f['size_floor']['n']} of them above "
                         f"{floor}; {other} changes on other land ignored; none validated.")
    else:
        lines.append(f"{seen}, {f['size_floor']['n']} above {floor}; none validated.")
    for i, c in enumerate(rec["candidates"][:top], 1):
        lines.append(f"{i}. {c['area_ha']:.2f} ha at {c['lat']:.5f}, {c['lon']:.5f}: {c['links']['scene']}")
    if rec["n_known_v3"]:
        lines.append(f"Also {rec['n_known_v3']} such site(s) touch patches already in the loss map v3.")
    lines.append((DISCLAIMER_TWO if rec["mode"] == "two_dates" else DISCLAIMER) + ".")
    return "\n".join(lines)


def telegram_config(env=None):
    env = os.environ if env is None else env
    token, chat = env.get("TELEGRAM_BOT_TOKEN"), env.get("TELEGRAM_CHAT_ID")
    return (token, chat) if token and chat else None


def send_telegram(text, token, chat_id, post=None):
    """POST to the Telegram Bot API sendMessage. Returns (ok, detail); the token never appears in the detail."""
    if post is None:
        import requests

        post = requests.post
    try:
        r = post(f"https://api.telegram.org/bot{token}/sendMessage",
                 data={"chat_id": chat_id, "text": text, "disable_web_page_preview": "true"}, timeout=20)
        ok = r.status_code == 200 and r.json().get("ok", False)
        return ok, f"HTTP {r.status_code}"
    except Exception as e:  # network error: report it, keep the JSON
        return False, type(e).__name__


def strip_geometry(rec):
    """Acquisition record for latest.json: candidates without polygons (those go to the GeoJSON file)."""
    out = {k: v for k, v in rec.items() if not k.startswith("_")}
    for k in ("candidates", "known_v3"):
        out[k] = [{kk: vv for kk, vv in c.items() if kk != "geometry"} for c in rec.get(k, [])]
    return out


def geojson(rec):
    """All sites of the acquisition (every stage), so a map can show the narrowing single date -> two dates -> floor."""
    feats = []
    for c in rec.get("_sites") or rec.get("candidates", []) + rec.get("known_v3", []):
        if c.get("geometry") is None:
            continue
        props = {k: v for k, v in c.items() if k not in ("geometry", "links")}
        props.update({"kind": "known_v3" if c.get("v3_ids") else "new", "district": rec["district"],
                      "date": rec["date"], "scene_link": c["links"]["scene"]})
        feats.append({"type": "Feature", "geometry": round_coords(c["geometry"]), "properties": props})
    return {"type": "FeatureCollection", "features": feats}


def round_coords(geom, nd=6):
    """GeoJSON geometry with coordinates rounded to nd decimals (6 = 0.1 m), to keep the files small."""
    def rnd(x):
        return round(x, nd) if isinstance(x, float) else [rnd(v) for v in x]

    return {**geom, "coordinates": rnd(geom["coordinates"])}


def notify(records, mode, out_dir=None, send=False, env=None, post=None, now=None, stem=None):
    """Build messages, write latest.json, and send to Telegram ONLY when send=True (CLI flag --send) and both
    TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set. Without send=True it is always a dry run (printed), even
    when the variables are present: sending is opt-in. The module never reads a .env file.

    Messages are sent only for assessed acquisitions; "no assessment" records are kept in the JSON and printed.
    """
    out_dir = out_dir or OUT_DIR
    cfg = telegram_config(env) if send else None
    if send and cfg is None:
        print("--send given but TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set: dry run")
    now = now or dt.datetime.now(dt.timezone.utc)
    out_dir.mkdir(parents=True, exist_ok=True)
    msgs, delivery = [], []
    for rec in records:
        text = message(rec)
        gj_name = None
        if rec["status"] == "assessed":
            gj_name = f"candidates_{rec['key']}_{rec['date']}.geojson"
            if rec.get("_sites") is not None:  # fresh detection; a re-notify from latest.json keeps the file
                (out_dir / gj_name).write_text(json.dumps(geojson(rec), ensure_ascii=False), encoding="utf-8")
        rec["geojson"] = gj_name and f"results/alerts/{gj_name}"
        if cfg and rec["status"] == "assessed":
            ok, detail = send_telegram(text, cfg[0], cfg[1], post)
            delivery.append({"district": rec["district"], "date": rec["date"], "channel": "telegram", "sent": ok, "detail": detail})
        else:
            print(text, "\n")
            delivery.append({"district": rec["district"], "date": rec["date"], "channel": "dry_run", "sent": False,
                             "detail": "printed only" if rec["status"] == "assessed" else "no assessment: not sent"})
        msgs.append(text)
    doc = {
        "schema": SCHEMA,
        "generated_at": now.isoformat(timespec="seconds"),
        "mode": mode,
        "disclaimer": DISCLAIMER_TWO if all(r.get("mode", "two_dates") == "two_dates" for r in records) else DISCLAIMER,
        "method": method(),
        "acquisitions": [strip_geometry(r) for r in records],
        "messages": msgs,
        "delivery": delivery,
    }
    text = json.dumps(doc, ensure_ascii=False, indent=2)
    (out_dir / "latest.json").write_text(text, encoding="utf-8")
    if stem:
        (out_dir / f"{stem}.json").write_text(text, encoding="utf-8")
    return doc
