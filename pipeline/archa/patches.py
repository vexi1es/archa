"""Loss patches and their yearly series (SPEC §9.4 "Dating, per patch", §9.5, §12.2).

Patches are vectorised from the frozen baseline loss mask inside Earth Engine.
For every patch we then sample the eight July–August composites (2018–2025)
and the context layers, so dating and causes can be computed locally.
"""
import ee

from . import config
from .gee import composites, data


def p0_asset(name):
    return ee.Image(f"{config.ASSET_ROOT}/p0_{name}")


def vectorize(name, region):
    """One polygon per 8-connected group of loss pixels, with its area in hectares (UTM 42N)."""
    loss = p0_asset(name).select("loss")
    fc = loss.selfMask().reduceToVectors(
        geometry=region,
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


def yearly_stack(region, level, years=range(config.BASE_YEAR, config.END_YEAR + 1)):
    """One image with ndvi, nbr, ndbi, bsi, brightness and nobs bands for every summer (suffix _YYYY)."""
    bands = []
    for y in years:
        c = composites.summer(region, y, level)
        bsi = c.expression(
            "((b11 + b4) - (b8 + b2)) / ((b11 + b4) + (b8 + b2))",
            {"b11": c.select("B11"), "b4": c.select("B4"), "b8": c.select("B8"), "b2": c.select("B2")},
        )
        ndbi = c.normalizedDifference(["B11", "B8"])
        brightness = c.select(["B2", "B3", "B4", "B8", "B11", "B12"]).reduce(ee.Reducer.mean())
        bands += [
            c.select("ndvi").rename(f"ndvi_{y}"),
            c.select("nbr").rename(f"nbr_{y}"),
            ndbi.rename(f"ndbi_{y}"),
            bsi.rename(f"bsi_{y}"),
            brightness.rename(f"bright_{y}"),
            c.select("n_obs").rename(f"nobs_{y}"),
        ]
    return ee.Image.cat(bands)


def context_stack():
    """Terrain, water distance and land-cover context for flags, causes and priority."""
    elev, slope, aspect = data.terrain()
    northness = aspect.multiply(3.141592653589793 / 180).cos().rename("northness")
    water = data.water(config.WATER_OCCURRENCE)
    dist_water = water.selfMask().fastDistanceTransform(256).sqrt().multiply(30).rename("dist_water_m")
    def dw_summer(year):
        return (
            ee.ImageCollection("GOOGLE/DYNAMICWORLD/V1")
            .filterDate(f"{year}-07-01", f"{year}-09-01")
            .select(["crops", "built", "grass", "trees"])
            .mean()
        )

    dw = dw_summer(config.BASE_YEAR)
    dw25 = dw_summer(config.END_YEAR)
    hansen = ee.Image("UMD/hansen/global_forest_change_2025_v1_13")
    hansen_loss = hansen.select("lossyear").unmask(0)
    hansen_recent = hansen_loss.gte(19).And(hansen.select("treecover2000").unmask(0).gte(10))
    return ee.Image.cat(
        [
            elev.rename("elev_m"),
            slope.rename("slope_deg"),
            northness,
            dist_water,
            dw.select("crops").rename("dw18_crops"),
            dw.select("built").rename("dw18_built"),
            dw.select("grass").rename("dw18_grass"),
            dw.select("trees").rename("dw18_trees"),
            dw25.select("built").rename("dw25_built"),
            hansen_recent.rename("hansen_overlap"),
            hansen_loss.updateMask(hansen_recent).rename("hansen_year"),
        ]
    )


def firms_by_window():
    """MODIS FIRMS fire days within ~1 km, per evidence window: 1 Jul of y-1 .. 31 Aug of y (bands fire_YYYY)."""
    bands = []
    for y in range(config.BASE_YEAR + 1, config.END_YEAR + 1):
        fires = ee.ImageCollection("FIRMS").filterDate(f"{y - 1}-07-01", f"{y}-09-01").select("T21")
        days = fires.map(lambda im: im.gt(0)).sum().unmask(0)
        bands.append(days.focalMax(1000, "circle", "meters").rename(f"fire_{y}"))
    return ee.Image.cat(bands)


def export_series(name, region, level):
    """Mean of every band per patch, written to an Earth Engine table asset."""
    fc = vectorize(name, region)
    stack = yearly_stack(region, level).addBands(context_stack()).addBands(firms_by_window())
    table = stack.reduceRegions(collection=fc, reducer=ee.Reducer.mean(), scale=config.SCALE, crs=config.CRS, tileScale=8)
    task = ee.batch.Export.table.toAsset(
        collection=table, description=f"archa_patches_{name}", assetId=f"{config.ASSET_ROOT}/patches_{name}"
    )
    ee.data.setWorkloadTag(f"archa-patches-{name}")
    task.start()
    return task.id
