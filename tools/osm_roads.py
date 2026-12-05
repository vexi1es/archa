"""Download OpenStreetMap roads (highway=*) for both districts from the Overpass API into data/osm/roads.geojson.

OpenStreetMap data (c) OpenStreetMap contributors, ODbL. Used only for the construction hint of a patch
(`dist_road_m`, pipeline/archa/process.py).

The file used for the results is committed: data/osm/roads.geojson, downloaded on 5 Dec 2026 at 19:03 (UTC+5),
38,060 ways, SHA-256 3bd7e32fc8e6598e1c867477b5257096dc3a7684d1f721b0feeebd50c57bc6be. With it `archa process`
reproduces dist_road_m of all 226 patches exactly. Running this script without --date fetches today's OSM, which can
change dist_road_m, the construction cause and its share. --date asks Overpass for the OSM state at that moment
(attic data), for example --date 2026-12-05T14:03:00Z, the time the committed file was downloaded; that is close to the
committed file, not guaranteed to be byte-identical with it.

    python tools/osm_roads.py [out.geojson] [--date YYYY-MM-DDTHH:MM:SSZ]
"""
import argparse
import hashlib
import json
from pathlib import Path

import requests

BOXES = {"Bostanlyk": (41.20, 69.55, 42.32, 71.30), "Zaamin": (39.50, 67.88, 40.30, 68.70)}  # south, west, north, east
URL = "https://overpass-api.de/api/interpreter"


def main(argv=None):
    a = argparse.ArgumentParser(description="OpenStreetMap roads of both districts (Overpass API)")
    a.add_argument("out", nargs="?", type=Path, default=Path("data/osm/roads.geojson"))
    a.add_argument("--date", help="OSM state at this UTC time (Overpass attic data), e.g. 2026-12-05T14:03:00Z")
    args = a.parse_args(argv)
    parts = "".join(f'way["highway"]({s},{w},{n},{e});' for s, w, n, e in BOXES.values())
    date = f'[date:"{args.date}"]' if args.date else ""
    q = f"[out:json][timeout:180]{date};({parts});out geom;"
    r = requests.post(URL, data={"data": q}, timeout=240, headers={"User-Agent": "archa-hackathon/1.0"})
    r.raise_for_status()
    feats = []
    for el in r.json().get("elements", []):
        if el.get("type") == "way" and el.get("geometry"):
            coords = [[p["lon"], p["lat"]] for p in el["geometry"]]
            feats.append({"type": "Feature", "properties": {"id": el["id"], "highway": el.get("tags", {}).get("highway")},
                          "geometry": {"type": "LineString", "coordinates": coords}})
    out = args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"type": "FeatureCollection", "features": feats}), encoding="utf-8")
    print(len(feats), "roads ->", out, "sha256", hashlib.sha256(out.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
