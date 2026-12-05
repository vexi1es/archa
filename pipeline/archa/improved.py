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
