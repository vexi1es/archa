"""One mask function for Sentinel-2 L1C and L2A scenes (README, Method step 1).

Every scene is masked before any compositing, so cloud remnants and mountain
shadows cannot turn into fake loss in the median.
"""
import math

import ee

from .. import config
from . import data

BANDS = ["B2", "B3", "B4", "B5", "B6", "B7", "B8", "B8A", "B11", "B12"]
DEG = math.pi / 180  # ee .cos() and .sin() take radians


def illumination(img, slope, aspect):
    """cos i = cos z * cos s + sin z * sin s * cos(az - aspect).

    z and az are the scene's mean solar zenith and azimuth; s and aspect come
    from the DEM. Low cos i means the slope faces away from the sun (shadow).
    """
    z = ee.Number(img.get("MEAN_SOLAR_ZENITH_ANGLE")).multiply(DEG)
    az = ee.Number(img.get("MEAN_SOLAR_AZIMUTH_ANGLE")).multiply(DEG)
    s = slope.multiply(DEG)
    a = aspect.multiply(DEG)
    return s.cos().multiply(ee.Image(z.cos())).add(
        s.sin().multiply(ee.Image(z.sin())).multiply(ee.Image(az).subtract(a).cos())
    )


def make_masker(level, bands=BANDS):
    """Return a function that masks one scene of the given level ("L1C" or "L2A"), keeping `bands`."""
    _, slope, aspect = data.terrain()
    water = data.water(config.WATER_OCCURRENCE)

    def mask(img):
        refl = img.select(bands).divide(10000)  # *_HARMONIZED collections: reflectance = DN / 10000
        clear = img.select("cs_cdf").gte(config.CS_CDF_MIN)  # Cloud Score+: clouds and their shadows
        ndsi = refl.normalizedDifference(["B3", "B11"])
        snow = ndsi.gt(config.NDSI_SNOW).And(refl.select("B8").gt(0.11)).And(refl.select("B3").gt(0.10))
        lit = illumination(img, slope, aspect).gte(config.COS_I_MIN)
        keep = clear.And(snow.Not()).And(water.Not()).And(lit)
        if level == "L2A":
            scl = img.select("SCL")
            keep = keep.And(scl.neq(0)).And(scl.neq(1)).And(scl.neq(11))  # no data, defective, snow
        return refl.updateMask(keep).copyProperties(img, ["system:time_start"])

    return mask
