"""The improved loss version, written down before any validation label was read (docs/runs.md).

v1 (written at the baseline freeze): baseline loss and a relative drop, ΔNDVI / NDVI_2018 <= -25 %.
v2 (5 Dec 18:30, replaces v1, still before any label was read): v1, on land that was woody in 2018,
and not on cropland; the 0.1 ha minimum mapping unit is applied again after the cut.

Why v2: inside both districts 84-90 % of the baseline loss area lies on WorldCover grassland or
cropland, because summer NDVI >= 0.45 also takes green meadows and fields for forest.

- woody 2018: Dynamic World July-August 2018 mean P(trees) >= 0.3, or Hansen treecover2000 >= 10 %,
  or ESA WorldCover 2020 class 10 (trees) or 20 (shrubland);
- cropland: WorldCover 2020 class 40, or Dynamic World July-August 2018 mean P(crops) >= 0.5.

Dynamic World is averaged on a 20 m grid, the same grid as the stored series image.
"""
import ee

from . import config

REL_DROP = -0.25
DW_TREES, DW_CROPS = 0.3, 0.5


def dw_2018():
    """Dynamic World July-August 2018 mean probabilities of trees and crops on a 20 m grid."""
    return (
        ee.ImageCollection("GOOGLE/DYNAMICWORLD/V1")
        .filterDate(f"{config.BASE_YEAR}-07-01", f"{config.BASE_YEAR}-09-01")
        .select(["trees", "crops"])
        .mean()
        .reproject(config.CRS, None, 20)
    )


def priors(dw=None):
    """(woody_2018, cropland) as 0/1 images."""
    dw = dw if dw is not None else dw_2018()
    tc2000 = ee.Image("UMD/hansen/global_forest_change_2025_v1_13").select("treecover2000").unmask(0)
    wc20 = ee.ImageCollection("ESA/WorldCover/v100").first().select("Map")
    woody = dw.select("trees").gte(DW_TREES).Or(tc2000.gte(10)).Or(wc20.eq(10)).Or(wc20.eq(20))
    crop = wc20.eq(40).Or(dw.select("crops").gte(DW_CROPS))
    return woody, crop


def mask(name, dw=None):
    """Improved loss (v2) for a district or the tuning zone: 1 where it holds, 0 elsewhere, masked outside data."""
    p0 = ee.Image(f"{config.ASSET_ROOT}/p0_{name}")
    base = p0.select("loss").eq(1)
    rel = p0.select("dndvi").divide(p0.select("ndvi_2018").max(1)).lte(REL_DROP)
    woody, crop = priors(dw)
    keep = base.And(rel).And(woody).And(crop.Not()).reproject(config.CRS, None, config.SCALE)
    # the same minimum mapping unit as the baseline (0.1 ha, 8-connected), applied again after the cut
    size = keep.selfMask().connectedPixelCount(maxSize=config.MMU_PIXELS, eightConnected=True)
    return keep.And(size.unmask(0).gte(config.MMU_PIXELS)).updateMask(p0.select("dndvi").mask()).rename("improved")


# ---------- v3 (5 Dec 19:00, after v2 failed its first check; written before any v3 point was drawn) ----------
#
# Forest loss = forest in summer 2018 and no longer forest in summers 2024 AND 2025, i.e. the drop has held
# for two summers (a single dry summer cannot pass), on land that had trees in 2018 by a strict prior
# (trees, not shrubs or grass), outside cropland and outside settlements of 2018. The 0.1 ha minimum mapping
# unit is applied after the cut. Drops seen only in 2025 stay on a watch list (the v2 flag last_summer_only).

V3_TREES = {"hansen_tc2000": 30, "dw_trees": 0.5}  # or WorldCover 2020 class 10
V3_SETTLEMENT = {"radius_m": 100, "dw_built": 0.15}


def mask_v3(name, source=None):
    """Strict loss v3 for a district (series_<source> holds the 20 m yearly NDVI and Dynamic World bands)."""
    p0 = ee.Image(f"{config.ASSET_ROOT}/p0_{name}")
    s = ee.Image(f"{config.ASSET_ROOT}/series_{source or name}")
    a, b = config.L1C_TO_L2A
    t_forest = (config.FOREST_NDVI - a) / b  # 0.45 on L2A, converted to L1C
    t_loss = config.LOSS_DNDVI / b  # -0.15 on L2A, converted to L1C
    base = p0.select("loss").eq(1)  # forest 2018 and ΔNDVI 2018->2025 <= t_loss (10 m)
    rel = p0.select("dndvi").divide(p0.select("ndvi_2018").max(1)).lte(REL_DROP)
    not_forest25 = p0.select("forest_2025").eq(0)
    ndvi18 = s.select("ndvi_2018").divide(10000)
    ndvi24 = s.select("ndvi_2024").divide(10000)
    held24 = ndvi24.lt(t_forest).And(ndvi24.subtract(ndvi18).lte(t_loss)).And(s.select("nobs_2024").gte(config.MIN_OBS))
    tc2000 = ee.Image("UMD/hansen/global_forest_change_2025_v1_13").select("treecover2000").unmask(0)
    wc20 = ee.ImageCollection("ESA/WorldCover/v100").first().select("Map")
    dw_trees = s.select("dw18_trees").divide(10000)
    dw_crops = s.select("dw18_crops").divide(10000)
    dw_built = s.select("dw18_built").divide(10000)
    trees = tc2000.gte(V3_TREES["hansen_tc2000"]).Or(wc20.eq(10)).Or(dw_trees.gte(V3_TREES["dw_trees"]))
    crop = wc20.eq(40).Or(dw_crops.gte(DW_CROPS))
    settlement = dw_built.reproject(config.CRS, None, 20).focalMean(V3_SETTLEMENT["radius_m"], "circle", "meters").gte(V3_SETTLEMENT["dw_built"])
    keep = (base.And(rel).And(not_forest25).And(held24).And(trees).And(crop.Not()).And(settlement.Not())
            .unmask(0).reproject(config.CRS, None, config.SCALE))
    size = keep.selfMask().connectedPixelCount(maxSize=config.MMU_PIXELS, eightConnected=True)
    return keep.And(size.unmask(0).gte(config.MMU_PIXELS)).updateMask(p0.select("dndvi").mask()).rename("improved")
