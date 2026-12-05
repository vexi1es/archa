"""July–August composites and clear-observation counts (README, Method step 1)."""
import ee

from .. import config
from . import data, masks


def scenes(aoi, year, level):
    """Sentinel-2 scenes of one summer over the AOI, joined with Cloud Score+ by scene id.

    A scene without a Cloud Score+ match gets a masked cs_cdf band and drops out.
    """
    cid = data.S2_L2A if level == "L2A" else data.S2_L1C
    start, end = f"{year}-{config.SUMMER[0]}", f"{year}-{config.SUMMER[1]}"
    col = (
        ee.ImageCollection(cid)
        .filterBounds(aoi)
        .filterDate(start, end)
        .filter(ee.Filter.lte("CLOUDY_PIXEL_PERCENTAGE", config.CLOUDY_MAX))
    )
    return col.linkCollection(ee.ImageCollection(data.CLOUD_SCORE_PLUS), ["cs_cdf"])


def summer(aoi, year, level, bands=masks.BANDS):
    """Median of masked scenes, plus NDVI, NBR and n_obs (number of clear views per pixel)."""
    col = scenes(aoi, year, level).map(masks.make_masker(level, bands))
    med = col.median()
    ndvi = med.normalizedDifference(["B8", "B4"]).rename("ndvi")
    nbr = med.normalizedDifference(["B8", "B12"]).rename("nbr")
    n_obs = col.select("B4").count().unmask(0).rename("n_obs")
    return med.addBands([ndvi, nbr, n_obs])
