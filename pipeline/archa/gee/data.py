"""Earth Engine dataset IDs (README, Data sources and licences) and small helpers that load them."""
import ee

S2_L2A = "COPERNICUS/S2_SR_HARMONIZED"
S2_L1C = "COPERNICUS/S2_HARMONIZED"
CLOUD_SCORE_PLUS = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
DEM = "COPERNICUS/DEM/GLO30_2024_1"
DEM_OLD = "COPERNICUS/DEM/GLO30"
WATER = "JRC/GSW1_4/GlobalSurfaceWater"
WORLDCOVER_2021 = "ESA/WorldCover/v200"


def dem():
    """Copernicus GLO-30 elevation in metres, mosaicked with a fixed 30 m UTM projection.

    Terrain functions need a projection, and a mosaic has none until we set it.
    """
    try:
        col = ee.ImageCollection(DEM)
        col.limit(1).size().getInfo()
    except ee.EEException:
        col = ee.ImageCollection(DEM_OLD)
    return col.select("DEM").mosaic().setDefaultProjection("EPSG:32642", None, 30).rename("elev")


def terrain():
    """Elevation (m), slope and aspect (degrees)."""
    elev = dem()
    return elev, ee.Terrain.slope(elev), ee.Terrain.aspect(elev)


def water(threshold=50):
    """1 where JRC surface-water occurrence is above the threshold, else 0."""
    return ee.Image(WATER).select("occurrence").unmask(0).gt(threshold)


def worldcover_2021():
    """ESA WorldCover 2021 class codes (10 trees, 20 shrubs, 30 grass, ...)."""
    return ee.ImageCollection(WORLDCOVER_2021).first().select("Map")
