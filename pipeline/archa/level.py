"""L2A or L1C for every year? (rule and result: docs/runs.md, 5 Dec 17:40)

For July–August 2018 we compare, per district, the share of pixels with at least
3 clear observations. L2A is used only if its share reaches 95 % of the L1C share
in both districts; otherwise all years use L1C so the series stays comparable.
"""
import ee

from . import aoi, config
from .gee import composites


def clear_share(region, level, year=config.BASE_YEAR, scale=100):
    """Share of the region with >= MIN_OBS clear views (estimated on a 100 m grid)."""
    n_obs = composites.summer(region, year, level).select("n_obs")
    ok = n_obs.gte(config.MIN_OBS)
    return ok.reduceRegion(ee.Reducer.mean(), region, scale, maxPixels=1e10, tileScale=4).get("n_obs")


def decide():
    """Return ("L2A" or "L1C", per-district numbers)."""
    stats = {}
    for name in config.DISTRICTS.values():
        region = aoi.district(name)
        stats[name] = ee.Dictionary(
            {
                "scenes_L2A": composites.scenes(region, config.BASE_YEAR, "L2A").size(),
                "scenes_L1C": composites.scenes(region, config.BASE_YEAR, "L1C").size(),
                "share_L2A": clear_share(region, "L2A"),
                "share_L1C": clear_share(region, "L1C"),
            }
        ).getInfo()
    use_l2a = all(s["share_L2A"] >= 0.95 * s["share_L1C"] for s in stats.values())
    return ("L2A" if use_l2a else "L1C"), stats
