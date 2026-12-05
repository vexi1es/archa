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
        area_ha = f.geometry().area(1, config.CRS).divide(10000)
        return f.set({"area": area_ha, "district": name.capitalize()})

    return fc.map(with_area)


def yearly_stack(region, level, years=range(config.BASE_YEAR, config.END_YEAR + 1)):
    """One image with ndvi_YYYY, nbr_YYYY, bsi_YYYY and nobs_YYYY bands for every summer."""
    bands = []
    for y in years:
        c = composites.summer(region, y, level)
        bsi = c.expression(
            "((b11 + b4) - (b8 + b2)) / ((b11 + b4) + (b8 + b2))",
            {"b11": c.select("B11"), "b4": c.select("B4"), "b8": c.select("B8"), "b2": c.select("B2")},
        )
        bands += [
            c.select("ndvi").rename(f"ndvi_{y}"),
            c.select("nbr").rename(f"nbr_{y}"),
            bsi.rename(f"bsi_{y}"),
            c.select("n_obs").rename(f"nobs_{y}"),
        ]
    return ee.Image.cat(bands)


def context_stack():
    """Terrain, water distance and land-cover context for flags, causes and priority."""
    elev, slope, aspect = data.terrain()
    northness = aspect.multiply(3.141592653589793 / 180).cos().rename("northness")
    water = data.water(config.WATER_OCCURRENCE)
    dist_water = water.selfMask().fastDistanceTransform(256).sqrt().multiply(30).rename("dist_water_m")
    dw = (
        ee.ImageCollection("GOOGLE/DYNAMICWORLD/V1")
        .filterDate(f"{config.BASE_YEAR}-07-01", f"{config.BASE_YEAR}-09-01")
        .select(["crops", "built", "grass", "trees"])
        .mean()
    )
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
            hansen_recent.rename("hansen_overlap"),
            hansen_loss.updateMask(hansen_recent).rename("hansen_year"),
        ]
    )


def firms_count(fc, region):
    """MODIS FIRMS fire detections (all years) within 1 km of each patch, 2018-07-01 .. 2025-08-31."""
    fires = (
        ee.ImageCollection("FIRMS")
        .filterDate(f"{config.BASE_YEAR}-07-01", f"{config.END_YEAR}-09-01")
        .select("T21")
        .map(lambda im: im.gt(0).selfMask().set("system:time_start", im.get("system:time_start")))
    )
    count = fires.count().unmask(0).rename("firms_1km")
    return count.focalMax(1000, "circle", "meters").rename("firms_1km")


def export_series(name, region, level):
    """Mean of every band per patch, written to an Earth Engine table asset."""
    fc = vectorize(name, region)
    stack = yearly_stack(region, level).addBands(context_stack()).addBands(firms_count(fc, region))
    table = stack.reduceRegions(collection=fc, reducer=ee.Reducer.mean(), scale=config.SCALE, crs=config.CRS, tileScale=8)
    task = ee.batch.Export.table.toAsset(
        collection=table, description=f"archa_patches_{name}", assetId=f"{config.ASSET_ROOT}/patches_{name}"
    )
    ee.data.setWorkloadTag(f"archa-patches-{name}")
    task.start()
    return task.id
