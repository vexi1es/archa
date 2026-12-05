"""Download OpenStreetMap roads (highway=*) for both districts from the Overpass API into data/osm/roads.geojson.

OpenStreetMap data (c) OpenStreetMap contributors, ODbL. Used only for the construction hint of a patch (SPEC §9.5).
"""
import json
import sys
from pathlib import Path

import requests

BOXES = {"Bostanlyk": (41.20, 69.55, 42.32, 71.30), "Zaamin": (39.50, 67.88, 40.30, 68.70)}  # south, west, north, east
URL = "https://overpass-api.de/api/interpreter"


def main(out=Path("data/osm/roads.geojson")):
    parts = "".join(f'way["highway"]({s},{w},{n},{e});' for s, w, n, e in BOXES.values())
    q = f"[out:json][timeout:180];({parts});out geom;"
    r = requests.post(URL, data={"data": q}, timeout=240, headers={"User-Agent": "archa-hackathon/1.0"})
    r.raise_for_status()
    feats = []
    for el in r.json().get("elements", []):
        if el.get("type") == "way" and el.get("geometry"):
            coords = [[p["lon"], p["lat"]] for p in el["geometry"]]
            feats.append({"type": "Feature", "properties": {"id": el["id"], "highway": el.get("tags", {}).get("highway")},
                          "geometry": {"type": "LineString", "coordinates": coords}})
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"type": "FeatureCollection", "features": feats}), encoding="utf-8")
    print(len(feats), "roads ->", out)


if __name__ == "__main__":
    main(*(Path(a) for a in sys.argv[1:]))
