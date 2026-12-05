"""District and protected-area outlines from the OpenStreetMap snapshot (ODbL)."""
import json

import ee

from . import config


def features():
    """All outlines from the snapshot, keyed by OSM relation id (e.g. "R2120216")."""
    fc = json.loads(config.AOI_FILE.read_text(encoding="utf-8"))
    return {f["properties"]["osm"]: f for f in fc["features"]}


def geometry(osm_id):
    """One outline as an Earth Engine geometry with planar edges, like in a GIS."""
    return ee.Geometry(features()[osm_id]["geometry"], None, False)


def district(name):
    """Outline of "Bostanlyk" or "Zaamin"."""
    by_name = {v: k for k, v in config.DISTRICTS.items()}
    return geometry(by_name[name])


def tuning_zone(buffer_m=0):
    """The tuning zone box (where training labels live), optionally buffered."""
    box = ee.Geometry.Rectangle(list(config.TUNING_BBOX), None, False)
    return box.buffer(buffer_m) if buffer_m else box
