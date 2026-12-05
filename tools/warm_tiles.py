"""Fill the app's tile cache for an offline demo: every tour view, the largest sites and both district overviews,
for every layer the map offers, plus the terrain tiles of the 3D view.

Runs without the web server: it renders through the same code as `server/app.py` (Earth Engine map tiles of the
stored assets, the same versions and cache folders) and writes into ARCHA_TILE_CACHE. Tiles already on disk are
skipped, so a second run resumes where the first stopped.

    $env:ARCHA_TILE_CACHE="D:/Hackathon/UzSpace/tile_cache"; python tools/warm_tiles.py --plan      # counts only
    $env:ARCHA_TILE_CACHE="D:/Hackathon/UzSpace/tile_cache"; python tools/warm_tiles.py --log warm.log

Order of work (most needed first): tour views, district overviews, the largest sites (true colour, then the loss
map, then the other overlays), terrain. --cap stops the plan at that many tiles (default 25,000). The run stops
after repeated Earth Engine errors or any quota message.
"""
import argparse
import json
import math
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import parse_qs

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "pipeline"), str(ROOT)]
os.chdir(ROOT)

import requests  # noqa: E402
from shapely.geometry import shape  # noqa: E402

import server.app as app  # noqa: E402

TRUECOLOR = ["truecolor_2018", "truecolor_2025"]
OVERLAYS = ["loss_v3", "forest_2018", "forest_2025", "dndvi_2018_2025", "loss_improved", "loss_2018_2025", "hansen_loss"]
ALL = TRUECOLOR + OVERLAYS
BOUNDS = (67.9, 39.5, 71.3, 42.3)  # the layers' bounds in /api/meta
VIEW = (1440, 900)  # pixels around a view centre (a large screen; smaller screens need fewer tiles)


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def view_tiles(lon, lat, z, w=VIEW[0], h=VIEW[1]):
    """Tiles under a w×h px view centred on lon/lat at integer zoom z (256 px tiles)."""
    x, y = tile_xy(lon, lat, z)
    dx, dy = w / 2 / 256, h / 2 / 256
    n = 2 ** z
    return [(z, i, j) for i in range(max(0, int(x - dx)), min(n - 1, int(x + dx)) + 1)
            for j in range(max(0, int(y - dy)), min(n - 1, int(y + dy)) + 1)]


def bbox_tiles(b, z):
    x0, y1 = tile_xy(b[0], b[1], z)
    x1, y0 = tile_xy(b[2], b[3], z)
    return [(z, i, j) for i in range(int(x0), int(x1) + 1) for j in range(int(y0), int(y1) + 1)]


def tour_views():
    """(lon, lat, zoom, layers, deep) for each tour step on the map page."""
    path = ROOT / "web" / "public" / "tour.json"
    if not path.exists():
        return []
    patches = {f["properties"]["id"]: f for f in app.patches_fc()["features"]}
    out = []
    for s in json.loads(path.read_text(encoding="utf-8")).get("steps", []):
        url = s.get("url", "")
        if not re.match(r"^#/?(map)?(\?|$)", url):
            continue
        q = {k: v[0] for k, v in parse_qs(url.split("?", 1)[1] if "?" in url else "").items()}
        pic = "truecolor_2018" if q.get("pic") == "2018" else "truecolor_2025"
        layers = {pic}
        if q.get("compare", "0") not in ("0", ""):
            layers |= set(TRUECOLOR)
        lay = q.get("layer", "none")
        if lay == "forest":
            lay = "forest_2018" if pic.endswith("2018") else "forest_2025"
        if lay in app.TILE_LAYERS:
            layers.add(lay)
        cam = [float(v) for v in q.get("cam", "").split(",") if v] if q.get("cam") else []
        if len(cam) >= 3:
            out.append((cam[0], cam[1], cam[2], layers, q.get("3d") == "1"))
        elif q.get("patch") in patches:
            c = shape(patches[q["patch"]]["geometry"]).centroid
            out.append((c.x, c.y, 15.5, layers, q.get("3d") == "1"))
        elif q.get("area", "").startswith("district:"):
            out.append((None, q["area"].split(":", 1)[1], 9.5, layers, False))
        else:
            out.append((None, None, 8.5, layers, False))
    return out


def plan(cap, n_sites):
    districts, _ = app.units()
    dboxes = {f["properties"]["name"]: shape(f["geometry"]).bounds for f in districts["features"]}
    feats = sorted(app.patches_fc()["features"], key=lambda f: -f["properties"]["area"])[:n_sites]
    centres = [shape(f["geometry"]).centroid for f in feats]
    jobs, seen = [], set()

    def add(layer, tiles):
        for t in tiles:
            k = (layer, *t)
            if k not in seen:
                seen.add(k)
                jobs.append(k)

    def add_view(lon, lat, zooms, layers):
        for z in zooms:
            for layer in layers:
                if layer == "terrain" and z > app.TERRAIN_MAXZOOM:
                    continue
                add(layer, view_tiles(lon, lat, z))

    groups = []
    # 1 tour views: the step's own zoom ±1 (flights pass through), 16 for close views; terrain when 3D
    for lon, lat, zoom, layers, deep in tour_views():
        if lon is None:
            boxes = [dboxes[lat]] if lat in dboxes else list(dboxes.values())
            for b in boxes:
                for z in range(8, 13):
                    for layer in layers:
                        add(layer, bbox_tiles(b, z))
            continue
        zs = range(max(8, math.floor(zoom) - 2), min(16, math.ceil(zoom) + 1) + 1)
        add_view(lon, lat, zs, sorted(layers) + (["terrain"] if deep else []))
        if deep:  # a pitched camera sees far towards the horizon at lower zooms
            for z in range(max(8, math.floor(zoom) - 4), math.floor(zoom) + 1):
                for layer in sorted(layers) + ["terrain"]:
                    if layer == "terrain" and z > app.TERRAIN_MAXZOOM:
                        continue
                    add(layer, view_tiles(lon, lat, z, 3000, 3000))
    groups.append(("tour views", len(jobs)))
    # 2 district overviews, z8–12, every layer
    for b in dboxes.values():
        for z in range(8, 13):
            for layer in ALL:
                add(layer, bbox_tiles(b, z))
    groups.append(("district overviews z8-12", len(jobs)))
    # 2b the layers' whole bounds at overview zooms (the map between and around the districts)
    for z in range(6, 10):
        for layer in ALL:
            add(layer, bbox_tiles(BOUNDS, z))
    groups.append(("layer bounds z6-9", len(jobs)))
    # 2c relief for the whole map at overview zooms (the 2D hillshade under everything): terrain only, no Earth Engine
    for z in range(5, 12):
        add("terrain", bbox_tiles(BOUNDS, z))
    for z in range(5, 11):  # and a wider frame, so a wide overview never ends in a flat band
        add("terrain", bbox_tiles((65.5, 38.0, 74.5, 44.0), z))
    groups.append(("terrain over the layer bounds z5-11", len(jobs)))
    # 3 largest sites: true colour z13–16, the loss map z13–15, terrain z11–15
    for c in centres:
        add_view(c.x, c.y, range(13, 17), TRUECOLOR)
    groups.append((f"{n_sites} sites true colour z13-16", len(jobs)))
    for c in centres:
        add_view(c.x, c.y, range(13, 16), ["loss_v3"])
    groups.append((f"{n_sites} sites loss map z13-15", len(jobs)))
    for c in centres:
        add_view(c.x, c.y, range(11, 16), ["terrain"])
    for b in dboxes.values():
        for z in range(8, 12):
            add("terrain", bbox_tiles(b, z))
    groups.append(("terrain (sites z11-15, districts z8-11)", len(jobs)))
    # 4 the other overlays at the sites
    for c in centres:
        add_view(c.x, c.y, range(13, 16), [l for l in OVERLAYS if l != "loss_v3"])
    groups.append((f"{n_sites} sites other overlays z13-15", len(jobs)))
    return jobs[:cap], groups


def cached_path(layer, z, x, y):
    folder = app.TILE_CACHE / app.TERRAIN_DIR if layer == "terrain" else app.tile_dir(layer, z)
    return folder / str(z) / str(x) / f"{y}.png"


class Stop(Exception):
    pass


errors = 0
err_lock = threading.Lock()


fail_log = []


def fetch(job):
    """One tile; never raises except Stop (any other trouble is a failed tile, retried on the next run)."""
    try:
        return _fetch(job)
    except Stop:
        raise
    except Exception as e:  # an Earth Engine map-id error, a disk error...
        return _failed(job, f"{type(e).__name__}: {str(e)[:200]}")


def _failed(job, msg):
    global errors
    with err_lock:
        errors += 1
        if len(fail_log) < 2000:
            fail_log.append(f"{job}: {msg}")
        if errors >= 25:
            raise Stop(f"25 failures in a row, last {job}: {msg}")
    return "fail", 0


def _fetch(job):
    global errors
    layer, z, x, y = job
    p = cached_path(layer, z, x, y)
    if p.exists():
        return "skip", 0
    if layer == "terrain":
        url = app.TERRAIN_URL.format(z=z, x=x, y=y)
    else:
        app._ee_down_until = 0.0  # the server's back-off is for page views; here every tile is retried
        url = app._tile_url(layer, z).format(z=z, x=x, y=y)
    for attempt in range(3):
        try:
            r = requests.get(url, timeout=30)
        except requests.RequestException as e:
            r, msg = None, str(e)
        # Earth Engine sends JPEG for fully opaque tiles, PNG otherwise; both are kept as is (browsers sniff the type)
        if r is not None and r.status_code == 200 and r.content[:3] in (b"\x89PN", b"\xff\xd8\xff"):
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(r.content)
            with err_lock:
                errors = max(0, errors - 1)
            return "ok", len(r.content)
        if r is not None:
            msg = f"HTTP {r.status_code}: {r.text[:200]!r}"
            if re.search(r"quota|rate limit|too many requests", r.text, re.I):
                raise Stop(f"quota message on {job}: {msg}")
            if layer != "terrain" and r.status_code in (400, 401, 403, 404):
                with app._lock:
                    app._map_urls.pop(app._url_key(layer, z), None)  # expired map id: ask for a fresh one
                    app._ee_down_until = 0.0
                url = app._tile_url(layer, z).format(z=z, x=x, y=y)
        time.sleep(2 * (attempt + 1))
    return _failed(job, msg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cap", type=int, default=25000)
    ap.add_argument("--sites", type=int, default=40)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--plan", action="store_true", help="print the plan and exit")
    ap.add_argument("--view", action="append", default=[], help="lon,lat,zoom: also this camera (every layer, z±1)")
    ap.add_argument("--only", default=None, help="only this layer, e.g. terrain (no Earth Engine at all)")
    ap.add_argument("--log", default=None)
    a = ap.parse_args()
    log = open(a.log, "a", encoding="utf-8") if a.log else None

    def say(*s):
        line = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in s)
        print(line, flush=True)
        if log:
            log.write(line + "\n")
            log.flush()

    jobs, groups = plan(a.cap, a.sites)
    for v in a.view:  # extra cameras (a candidate scene): every layer at the zooms a 1920 screen asks for
        lon, lat, zoom = (float(x) for x in v.split(","))
        for z in range(max(8, math.floor(zoom)), min(16, math.ceil(zoom) + 2) + 1):
            for layer in ALL + ["terrain"]:
                if layer == "terrain" and z > app.TERRAIN_MAXZOOM:
                    continue
                for t in view_tiles(lon, lat, z, 1920, 1080):
                    if (layer, *t) not in jobs:
                        jobs.append((layer, *t))
    say("cache", app.TILE_CACHE, "| planned", len(jobs), "tiles (cap", a.cap, ")")
    prev = 0
    for name, upto in groups:
        say(f"  {name}: {max(0, min(upto, a.cap) - prev)}")
        prev = min(upto, a.cap)
    todo = [j for j in jobs if not cached_path(*j).exists() and (a.only is None or j[0] in a.only.split(","))]
    say("already cached:", len(jobs) - len(todo), "| to fetch:", len(todo))
    if a.plan:
        return
    # map ids first, one layer at a time in this thread (a hanging Earth Engine call then shows here, not as a
    # silent stall of every worker waiting on the server module's lock)
    keys = sorted({(j[0], j[1] if app._any_zoom(j[0], j[1]) else -1) for j in todo if j[0] != "terrain"})
    for layer, kz in keys:  # none when --only terrain
        for attempt in range(3):
            try:
                app._ee_down_until = 0.0
                app._tile_url(layer, None if kz < 0 else kz)
                break
            except Exception as e:
                say("map id", layer, "failed:", str(e)[:200])
                time.sleep(10)
    say("map ids ready")
    done = {"ok": 0, "fail": 0, "skip": 0}
    nbytes = 0
    t0 = time.time()
    progress = {"n": 0, "at": time.time()}

    def watchdog():  # a heartbeat each minute; no tile for 6 minutes means a hang: exit so the run can resume
        last = -1
        while True:
            time.sleep(60)
            say(f"heartbeat: {progress['n']}/{len(todo)} done, ok {done['ok']} fail {done['fail']}")
            if progress["n"] == last and time.time() - progress["at"] > 360:
                say("STOPPED: no progress for 6 minutes (hang); run again to resume")
                os._exit(3)
            if progress["n"] != last:
                last, progress["at"] = progress["n"], time.time()

    threading.Thread(target=watchdog, daemon=True).start()
    try:
        with ThreadPoolExecutor(a.workers) as ex:
            futs = [ex.submit(fetch, j) for j in todo]
            for i, f in enumerate(as_completed(futs), 1):
                status, n = f.result()
                done[status] += 1
                nbytes += n
                progress["n"] = i
                if i % 500 == 0 or i == len(todo):
                    rate = i / max(1e-6, time.time() - t0)
                    say(f"{i}/{len(todo)} ok {done['ok']} fail {done['fail']} | {nbytes / 1e6:.1f} MB | {rate:.1f}/s"
                        f" | ~{(len(todo) - i) / max(rate, 1e-6) / 60:.0f} min left")
    except Stop as e:
        for line in fail_log[-20:]:
            say("  failed", line)
        say("STOPPED:", e)
        ex.shutdown(wait=False, cancel_futures=True)
        sys.exit(2)
    for line in fail_log[:20]:
        say("  failed", line)
    total = sum(1 for _ in app.TILE_CACHE.rglob("*.png"))
    size = sum(p.stat().st_size for p in app.TILE_CACHE.rglob("*.png"))
    say(f"DONE ok {done['ok']} fail {done['fail']} | cache now {total} tiles, {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
