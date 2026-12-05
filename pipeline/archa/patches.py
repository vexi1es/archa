"""Loss patches and their yearly series (README, Method step 5 and Patch attributes).

Two steps, so the free Earth Engine quota (150 EECU-hours a month) is enough:

1. `export_series_raster`: the eight July–August composites (2018–2025) and the
   context layers are computed once, on a regular tile grid, at 20 m, and stored
   as one int16 image asset `series_<district>`.
2. `export_series`: loss patches are vectorised from the frozen baseline loss mask,
   and the mean of every band of the stored image is taken per patch.

An earlier version computed everything on the fly inside reduceRegions; on the
tuning zone it cost 24 EECU-hours, about 30 times the baseline, because the
composites were recomputed for every patch.
"""
import ee

from . import config
from .gee import composites, data

SERIES_SCALE = 20  # metres; patch means are still taken on the 10 m patch outlines
SERIES_BANDS = ["B2", "B3", "B4", "B8", "B11", "B12"]  # B3 and B11 are also needed by the snow mask
YEARS = range(config.BASE_YEAR, config.END_YEAR + 1)


def p0_asset(name):
    return ee.Image(f"{config.ASSET_ROOT}/p0_{name}")


def loss_mask(name, kind, source=None):
    """The loss map that is vectorised: the baseline, or the improved version v2 (improved.py)."""
    if kind == "baseline":
        return p0_asset(name).select("loss")
    from . import improved

    if kind == "v3":
        return improved.mask_v3(name, source)

    dw = stored_series(source or name).select(["dw18_trees", "dw18_crops"], ["trees", "crops"])
    return improved.mask(name, dw)


def vectorize(name, region, kind="improved", source=None):
    """One polygon per 8-connected group of loss pixels, with its area in hectares (UTM 42N).

    The P0 asset is already clipped to the district, so the box of the region is
    enough here (clipping vectors to the district outline failed in Earth Engine).
    """
    loss = loss_mask(name, kind, source).toInt()
    fc = loss.selfMask().reduceToVectors(
        geometry=region.bounds(1),
        crs=config.CRS,
        scale=config.SCALE,
        geometryType="polygon",
        eightConnected=True,
        labelProperty="loss",
        maxPixels=1e13,
        tileScale=8,
    )

    def with_area(f):
        g = f.geometry()
        area_ha = g.area(1, config.CRS).divide(10000)
        perimeter_m = g.perimeter(1, config.CRS)
        return f.set({"area": area_ha, "perimeter_m": perimeter_m, "district": name.capitalize()}).setGeometry(
            g.transform("EPSG:4326", 0.1)
        )

    return fc.map(with_area)


def yearly_bands(region, level):
    """(name, image, factor) for ndvi, nbr, ndbi, bsi, brightness and nobs of every summer."""
    out = []
    for y in YEARS:
        c = composites.summer(region, y, level, SERIES_BANDS)
        bsi = c.expression(
            "((b11 + b4) - (b8 + b2)) / ((b11 + b4) + (b8 + b2))",
            {"b11": c.select("B11"), "b4": c.select("B4"), "b8": c.select("B8"), "b2": c.select("B2")},
        )
        out += [
            (f"ndvi_{y}", c.select("ndvi"), 10000),
            (f"nbr_{y}", c.select("nbr"), 10000),
            (f"ndbi_{y}", c.normalizedDifference(["B11", "B8"]), 10000),
            (f"bsi_{y}", bsi, 10000),
            (f"bright_{y}", c.select(["B2", "B3", "B4", "B8", "B11", "B12"]).reduce(ee.Reducer.mean()), 10000),
            (f"nobs_{y}", c.select("n_obs"), 1),
        ]
    return out


def context_bands():
    """(name, image, factor) for terrain, water distance, land cover, Hansen and FIRMS."""
    elev, slope, aspect = data.terrain()
    northness = aspect.multiply(3.141592653589793 / 180).cos()
    water = data.water(config.WATER_OCCURRENCE)
    # distance in 30 m pixels, computed on a 30 m grid so the factor 30 is right
    dist_water = water.selfMask().reproject(config.CRS, None, 30).fastDistanceTransform(256).sqrt().multiply(30)

    def dw_summer(year):
        return (
            ee.ImageCollection("GOOGLE/DYNAMICWORLD/V1")
            .filterDate(f"{year}-07-01", f"{year}-09-01")
            .select(["crops", "built", "grass", "trees"])
            .mean()
        )

    dw, dw25 = dw_summer(config.BASE_YEAR), dw_summer(config.END_YEAR)
    hansen = ee.Image("UMD/hansen/global_forest_change_2025_v1_13")
    hansen_loss = hansen.select("lossyear").unmask(0)
    hansen_recent = hansen_loss.gte(19).And(hansen.select("treecover2000").unmask(0).gte(10))
    out = [
        ("elev_m", elev, 1),
        ("slope_deg", slope, 100),
        ("northness", northness, 10000),
        ("dist_water_m", dist_water.min(32000), 1),
        ("dw18_crops", dw.select("crops"), 10000),
        ("dw18_built", dw.select("built"), 10000),
        ("dw18_grass", dw.select("grass"), 10000),
        ("dw18_trees", dw.select("trees"), 10000),
        ("dw25_built", dw25.select("built"), 10000),
        ("hansen_overlap", hansen_recent, 10000),
        ("hansen_year", hansen_loss.updateMask(hansen_recent), 1),
    ]
    # MODIS FIRMS fire days within ~1 km, per evidence window 1 Jul of y-1 .. 31 Aug of y.
    # The 1 km neighbourhood is taken on a 1 km grid; at 10-20 m it would be very expensive.
    for y in range(config.BASE_YEAR + 1, config.END_YEAR + 1):
        fires = ee.ImageCollection("FIRMS").filterDate(f"{y - 1}-07-01", f"{y}-09-01").select("T21")
        days = fires.map(lambda im: im.gt(0)).sum().unmask(0).reproject(config.CRS, None, 1000)
        out.append((f"fire_{y}", days.focalMax(1, "circle", "pixels"), 1))
    return out


def series_layout(region, level):
    return yearly_bands(region, level) + context_bands()


def export_series_raster(name, region, level):
    """Step 1: store the yearly composites and context as one int16 image (values times their factor)."""
    layout = series_layout(region, level)
    img = ee.Image.cat([im.multiply(f).round().toInt16().rename(n) for n, im, f in layout]).clip(region)
    task = ee.batch.Export.image.toAsset(
        image=img.set({"factors": ",".join(f"{n}:{f}" for n, _, f in layout), "scale_m": SERIES_SCALE, "level": level}),
        description=f"archa_series_{name}",
        assetId=f"{config.ASSET_ROOT}/series_{name}",
        region=region,
        scale=SERIES_SCALE,
        crs=config.CRS,
        maxPixels=1e13,
        pyramidingPolicy={".default": "sample"},
    )
    ee.data.setWorkloadTag(f"archa-series-{name}")
    task.start()
    return task.id


def stored_series(source):
    """The stored series image of a district, back in its natural units (float)."""
    img = ee.Image(f"{config.ASSET_ROOT}/series_{source}")
    pairs = [p.split(":") for p in ee.String(img.get("factors")).getInfo().split(",")]
    names = [n for n, _ in pairs]
    factors = [float(f) for _, f in pairs]
    return img.select(names).toFloat().divide(ee.Image.constant(factors).rename(names))


def export_series(name, region, source=None, kind="improved", suffix=""):
    """Step 2: mean of every stored band per patch, written to the table asset patches<suffix>_<name>."""
    fc = vectorize(name, region, kind, source).map(lambda f: f.set("loss_version", kind))
    table = stored_series(source or name).reduceRegions(
        collection=fc, reducer=ee.Reducer.mean(), scale=config.SCALE, crs=config.CRS, tileScale=4
    )
    task = ee.batch.Export.table.toAsset(
        collection=table, description=f"archa_patches{suffix}_{name}", assetId=f"{config.ASSET_ROOT}/patches{suffix}_{name}"
    )
    ee.data.setWorkloadTag(f"archa-patches-{name}")
    task.start()
    return task.id


def export_improved_raster(name, region, source=None):
    """The improved loss map v2 as a 10 m uint8 asset improved_<name> (for map tiles and GeoTIFF export)."""
    from . import improved

    dw = stored_series(source or name).select(["dw18_trees", "dw18_crops"], ["trees", "crops"])
    img = improved.mask(name, dw).toUint8()
    task = ee.batch.Export.image.toAsset(
        image=img.set({"rule": "improved v2, docs/runs.md 5 Dec 18:22"}),
        description=f"archa_improved_{name}",
        assetId=f"{config.ASSET_ROOT}/improved_{name}",
        region=region,
        scale=config.SCALE,
        crs=config.CRS,
        maxPixels=1e13,
        pyramidingPolicy={".default": "max"},
    )
    ee.data.setWorkloadTag(f"archa-improved-{name}")
    task.start()
    return task.id


def export_v3_raster(name, region, source=None):
    """The strict loss map v3 as a 10 m uint8 asset loss_v3_<name> (map tiles, GeoTIFF export, statistics)."""
    from . import improved

    img = improved.mask_v3(name, source).toUint8()
    task = ee.batch.Export.image.toAsset(
        image=img.set({"rule": "v3, docs/runs.md 5 Dec 19:00"}),
        description=f"archa_loss_v3_{name}",
        assetId=f"{config.ASSET_ROOT}/loss_v3_{name}",
        region=region,
        scale=config.SCALE,
        crs=config.CRS,
        maxPixels=1e13,
        pyramidingPolicy={".default": "max"},
    )
    ee.data.setWorkloadTag(f"archa-loss-v3-{name}")
    task.start()
    return task.id
