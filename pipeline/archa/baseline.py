"""P0 baseline (SPEC §9.3, §9.4): forest 2018 and 2025 (stage A), NDVI change 2018 -> 2025,
and loss patches of at least 0.1 ha. Results go to Earth Engine assets.

This is the task's mandatory minimum and our baseline: every later improvement
is compared against exactly this map on the same validation points.
"""
import ee

from . import aoi, config
from .gee import composites


def fit_l1c_to_l2a(year=2023, scale=30):
    """Fit NDVI_L2A = a + b * NDVI_L1C on one summer over the tuning zone (SPEC §9.1, step 6).

    Top-of-atmosphere (L1C) NDVI runs lower than surface (L2A) NDVI, so on the
    L1C path the thresholds are converted, not copied.
    """
    zone = aoi.tuning_zone()
    l1c = composites.summer(zone, year, "L1C").select("ndvi").rename("x")
    l2a = composites.summer(zone, year, "L2A").select("ndvi").rename("y")
    fit = l1c.addBands(l2a).reduceRegion(ee.Reducer.linearFit(), zone, scale, maxPixels=1e9, tileScale=4).getInfo()
    return fit["offset"], fit["scale"]  # a, b


def thresholds(level, fit=None):
    """Forest and loss thresholds on the scale of the chosen processing level."""
    if level == "L2A" or fit is None:
        return config.FOREST_NDVI, config.LOSS_DNDVI
    a, b = fit
    return (config.FOREST_NDVI - a) / b, config.LOSS_DNDVI / b


def build(region, level, fit=None):
    """Return (p0 image with 8 bands, true-colour image with 6 bands), clipped to the region."""
    t_forest, t_loss = thresholds(level, fit)
    c18 = composites.summer(region, config.BASE_YEAR, level)
    c25 = composites.summer(region, config.END_YEAR, level)
    ok18 = c18.select("n_obs").gte(config.MIN_OBS)  # fewer than 3 clear views = no data, not "no forest"
    ok25 = c25.select("n_obs").gte(config.MIN_OBS)
    ndvi18 = c18.select("ndvi").updateMask(ok18)
    ndvi25 = c25.select("ndvi").updateMask(ok25)

    forest18 = ndvi18.gte(t_forest)
    forest25 = ndvi25.gte(t_forest)
    dndvi = ndvi25.subtract(ndvi18)  # masked unless both summers have enough clear views

    # Loss = forest in 2018 and NDVI dropped by at least |t_loss|; keep 8-connected patches of >= 10 pixels.
    loss_px = forest18.And(dndvi.lte(t_loss))
    size = loss_px.selfMask().connectedPixelCount(maxSize=config.MMU_PIXELS, eightConnected=True)
    loss = loss_px.And(size.unmask(0).gte(config.MMU_PIXELS)).updateMask(dndvi.mask())

    def scaled(img):
        return img.multiply(10000).round().toInt16()

    p0 = ee.Image.cat(
        [
            scaled(ndvi18).rename("ndvi_2018"),
            scaled(ndvi25).rename("ndvi_2025"),
            scaled(dndvi).rename("dndvi"),
            forest18.toInt16().rename("forest_2018"),
            forest25.toInt16().rename("forest_2025"),
            loss.toInt16().rename("loss"),
            c18.select("n_obs").toInt16().rename("n_obs_2018"),
            c25.select("n_obs").toInt16().rename("n_obs_2025"),
        ]
    ).clip(region)

    def rgb(c, year):
        return c.select(["B4", "B3", "B2"]).multiply(255 / 0.3).clamp(0, 255).toUint8().rename(
            [f"r_{year}", f"g_{year}", f"b_{year}"]
        )

    truecolor = rgb(c18, 2018).addBands(rgb(c25, 2025)).clip(region)  # one stretch for both years
    meta = {"level": level, "t_forest": t_forest, "t_loss": t_loss, "fit": list(fit) if fit else None}
    return p0, truecolor, meta


def ensure_folder():
    try:
        ee.data.createAsset({"type": "FOLDER"}, config.ASSET_ROOT)
    except ee.EEException as e:
        if "exists" not in str(e).lower():
            raise


def export(name, region, level, fit=None):
    """Queue two batch exports to assets; they run on Google's servers, not on this laptop."""
    ensure_folder()
    p0, truecolor, meta = build(region, level, fit)
    tasks = []
    for img, kind in ((p0, "p0"), (truecolor, "truecolor")):
        task = ee.batch.Export.image.toAsset(
            image=img.set(meta),
            description=f"archa_{kind}_{name}",
            assetId=f"{config.ASSET_ROOT}/{kind}_{name}",
            region=region,
            scale=config.SCALE,
            crs=config.CRS,
            maxPixels=1e13,
            pyramidingPolicy={".default": "sample"},
        )
        ee.data.setWorkloadTag(f"archa-{kind}-{name}")
        task.start()
        tasks.append((task.id, f"{kind}_{name}"))
    return tasks, meta
