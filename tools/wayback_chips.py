"""Image chips for labelling from Esri World Imagery Wayback (high-resolution archive with capture dates).

For every point: the capture closest before 1 Sep 2018, one in the middle if there is one, and the latest
capture, each as a ~200 m window with the 30 x 30 m labelling block marked, side by side, with capture dates.

Usage: python tools/wayback_chips.py points.csv out_dir
points.csv needs columns id, lon, lat. The chips are for looking only: Esri imagery is not redistributed.
"""
import csv
import datetime as dt
import io
import json
import math
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from PIL import Image, ImageDraw, ImageFont

CONFIG = "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json"
ZOOM = 18
WINDOW_M = 200
BLOCK_M = 30
CUTOFF = dt.date(2018, 9, 1)
S = requests.Session()
S.headers["User-Agent"] = "archa-labelling-chips/1.0"


def get(url, **kw):
    for attempt in range(4):
        try:
            r = S.get(url, timeout=30, **kw)
            if r.status_code == 200:
                return r
            if r.status_code == 404:
                return None
        except requests.RequestException:
            pass
        time.sleep(1 + attempt)
    return None


TILEMAP = "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap"


def releases():
    """All Wayback releases, newest first, as (release date, release number, item)."""
    cfg = get(CONFIG).json()
    items = []
    for num, it in cfg.items():
        d = dt.date.fromisoformat(it["itemTitle"].split("Wayback ")[1].rstrip(")"))
        items.append((d, int(num), it))
    return sorted(items, key=lambda x: x[0], reverse=True)


def changed_releases(rels, lon, lat, z=17):
    """Releases whose imagery really changed at the point's tile, newest first.

    The Wayback tilemap answers, for a release, which earlier release its tile comes from ("select"),
    so we jump straight from change to change instead of querying every release.
    """
    x, y = (int(v) for v in tile_xy(lon, lat, z))
    idx = {num: i for i, (_, num, _) in enumerate(rels)}
    i, out, misses = 0, [], 0
    while i < len(rels):
        num = rels[i][1]
        r = get(f"{TILEMAP}/{num}/{z}/{y}/{x}")
        j = r.json() if r is not None else {}
        if not j.get("data") or not j["data"][0]:
            i += 1
            misses += 1
            if misses > 5:
                break
            continue
        sel = j["select"][0] if j.get("select") else num
        out.append(rels[idx.get(sel, i)])
        i = idx.get(sel, i) + 1
    return out


def capture(it, lon, lat):
    """Capture date, source and resolution of the imagery a release shows at the point.

    Older releases often describe their imagery only in the 1.2 m layer (6), newer ones also in 0.6 m (5).
    """
    for layer in (6, 5, 7):
        url = f"{it['metadataLayerUrl']}/{layer}/query"
        r = get(url, params={"geometry": f"{lon},{lat}", "geometryType": "esriGeometryPoint", "inSR": 4326,
                             "spatialRel": "esriSpatialRelIntersects", "outFields": "SRC_DATE2,NICE_DESC,SRC_RES",
                             "returnGeometry": "false", "f": "json"})
        try:
            f = r.json()["features"][0]["attributes"]
            d = dt.datetime.fromtimestamp(f["SRC_DATE2"] / 1000, dt.timezone.utc).date()
            return d, f.get("NICE_DESC") or "", f.get("SRC_RES")
        except Exception:
            continue
    return None


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def chip(it, lon, lat, z=ZOOM):
    """A WINDOW_M square around the point, with the labelling block drawn; None if tiles are missing."""
    x, y = tile_xy(lon, lat, z)
    mpp = 156543.03392 * math.cos(math.radians(lat)) / 2 ** z
    half = WINDOW_M / 2 / mpp
    x0, x1, y0, y1 = int((x * 256 - half) // 256), int((x * 256 + half) // 256), int((y * 256 - half) // 256), int((y * 256 + half) // 256)
    mosaic = Image.new("RGB", ((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256))
    for tx in range(x0, x1 + 1):
        for ty in range(y0, y1 + 1):
            r = get(it["itemURL"].format(level=z, row=ty, col=tx))
            if r is None:
                return None
            mosaic.paste(Image.open(io.BytesIO(r.content)).convert("RGB"), ((tx - x0) * 256, (ty - y0) * 256))
    cx, cy = x * 256 - x0 * 256, y * 256 - y0 * 256
    img = mosaic.crop((int(cx - half), int(cy - half), int(cx + half), int(cy + half)))
    if img.width < 500:
        img = img.resize((500, 500), Image.LANCZOS)
    s = img.width / (2 * half)
    d = ImageDraw.Draw(img)
    b = BLOCK_M / 2 / mpp * s
    c = img.width / 2
    d.rectangle([c - b, c - b, c + b, c + b], outline=(255, 235, 0), width=2)
    return img


def panel(img, title, font):
    out = Image.new("RGB", (img.width, img.height + 34), (20, 20, 20))
    out.paste(img, (0, 34))
    ImageDraw.Draw(out).text((8, 8), title, fill=(255, 255, 255), font=font)
    return out


def one(row, rels, out_dir, font):
    pid, lon, lat = row["id"], float(row["lon"]), float(row["lat"])
    caps = {}
    for d, num, it in changed_releases(rels, lon, lat):
        c = capture(it, lon, lat)
        if c and c[0] not in caps:
            caps[c[0]] = (c, it)
    if not caps:
        return pid, "no imagery metadata"
    dates = sorted(caps)
    before = [d for d in dates if d <= CUTOFF]
    first = before[-1] if before else dates[0]
    last = dates[-1]
    mids = [d for d in dates if first < d < last]
    picks = [first] + ([mids[len(mids) // 2]] if mids else []) + ([last] if last != first else [])
    panels = []
    for d in picks:
        (cd, desc, res), it = caps[d]
        img = chip(it, lon, lat) or chip(it, lon, lat, 17)
        if img is None:
            continue
        panels.append(panel(img, f"{cd.isoformat()}  {desc}  {res or ''} m".strip(), font))
    if not panels:
        return pid, "no tiles"
    w = sum(p.width for p in panels) + 10 * (len(panels) - 1)
    sheet = Image.new("RGB", (w, max(p.height for p in panels)), (0, 0, 0))
    xo = 0
    for p in panels:
        sheet.paste(p, (xo, 0))
        xo += p.width + 10
    sheet.save(out_dir / f"{pid}.png")
    return pid, " | ".join(caps[d][0][0].isoformat() for d in picks)


def main():
    pts, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    rels = releases()
    try:
        font = ImageFont.truetype("arial.ttf", 18)
    except OSError:
        font = ImageFont.load_default()
    rows = list(csv.DictReader(open(pts, encoding="utf-8")))
    with ThreadPoolExecutor(8) as ex:
        results = list(ex.map(lambda r: one(r, rels, out_dir, font), rows))
    with open(out_dir / "captures.json", "w", encoding="utf-8") as f:
        json.dump(dict(results), f, indent=1)
    for pid, info in results:
        print(pid, info)


if __name__ == "__main__":
    main()
