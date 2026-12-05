"""Project settings in one place: paths, dates and thresholds (README, parameter table)."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
AOI_FILE = DATA / "aoi" / "osm_aoi_2026-12-05.geojson"
LABELS = ROOT / "labels"

EE_PROJECT = os.environ.get("EE_PROJECT", "mythical-harbor-455404-b7")
ASSET_ROOT = f"projects/{EE_PROJECT}/assets/archa"

CRS = "EPSG:32642"  # UTM 42N: every area is computed in this projection
SCALE = 10  # metres; 1 pixel = 0.01 ha

BASE_YEAR, END_YEAR = 2018, 2025
SUMMER = ("07-01", "09-01")  # 1 July .. 31 August (end date is exclusive)

CLOUDY_MAX = 70  # tile-level scene filter, %; pixel masks decide the rest
CS_CDF_MIN = 0.60  # Cloud Score+ clear threshold
MIN_OBS = 3  # clear observations per pixel per summer, else "no data"
COS_I_MIN = 0.25  # terrain self-shadow: cos i below this is masked
NDSI_SNOW = 0.4  # snow: NDSI > 0.4 and B8 > 0.11 and B3 > 0.10 (Hall et al. 2002)
WATER_OCCURRENCE = 50  # JRC occurrence > 50 % is water

LEVEL = "L1C"  # decided 5 Dec 17:40 (docs/runs.md): summer-2018 L2A covers only ~7 % of either district
L1C_TO_L2A = (-0.02261362953053927, 1.229274031418401)  # NDVI_L2A = a + b * NDVI_L1C, fitted 5 Dec 17:36

FOREST_NDVI = 0.45  # stage A forest threshold on the L2A scale
FOREST_NDVI_SENSITIVITY = (0.35, 0.45, 0.55)
LOSS_DNDVI = -0.15  # baseline loss threshold on the L2A scale
MMU_PIXELS = 10  # 0.1 ha, 8-connected

TUNING_BBOX = (69.85, 41.45, 70.15, 41.70)  # W, S, E, N: Chimgan - Beldersay - Charvak
TRAIN_BUFFER_M = 500  # validation points stay this far from training points

DISTRICTS = {"R2120216": "Bostanlyk", "R7587152": "Zaamin"}
PROTECTED = {
    "R2973056": "Ugam-Chatkal National Park",
    "R2973255": "Ugam-Chatkal Reserve",
    "R15635713": "Chatkal Reserve",
    "R8792200": "Zaamin National Park",
    "R8792201": "Zaamin State Reserve",
}
