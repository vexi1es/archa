"""Archa API: one FastAPI process on 127.0.0.1, files only, no database.

Run from the repository root:  python -m server            (or add --offline: cached tiles only, no Earth Engine)
Environment: ARCHA_OFFLINE=1 never calls Earth Engine; ARCHA_DATA_DIR moves data/ (default <repo>/data);
ARCHA_TILE_CACHE moves the tile cache (default <data>/tiles); ARCHA_PORT sets the port of `python -m server` (default 8010).
"""
import csv
import io
import json
import math
import mimetypes
import os
import subprocess
import threading
import time
import zipfile
from datetime import date
from pathlib import Path

import requests
import shapefile  # pyshp
from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from shapely.geometry import box, shape
from shapely.geometry.polygon import orient

from archa import config

ROOT = config.ROOT
RESULTS = Path(os.environ.get("ARCHA_RESULTS_DIR") or ROOT / "results")  # a fixture copy for tests only
DATA_DIR = Path(os.environ.get("ARCHA_DATA_DIR") or config.DATA)  # only aoi/ is read at run time
AOI_FILE = DATA_DIR / config.AOI_FILE.relative_to(config.DATA)
TILE_CACHE = Path(os.environ.get("ARCHA_TILE_CACHE") or DATA_DIR / "tiles")  # <layer>/<z>/<x>/<y>.png
WEB_DIST = ROOT / "web" / "dist"
OFFLINE = os.environ.get("ARCHA_OFFLINE") == "1"  # serve cached tiles only, never call Earth Engine
EE_RETRY_AFTER_S = 60  # after an Earth Engine failure, do not try again for this long

# Windows registries often map .mjs (the MapLibre worker) and even .js to text/plain; browsers then refuse the worker
for _ext in (".js", ".mjs"):
    mimetypes.add_type("text/javascript", _ext)
mimetypes.add_type("image/svg+xml", ".svg")

app = FastAPI(title="Archa API")


class _GzipText:
    """Gzip for the app, its sketches and the JSON (first paint); map tiles are PNG already and pass through."""

    def __init__(self, inner):
        from starlette.middleware.gzip import GZipMiddleware

        self.inner, self.gzip = inner, GZipMiddleware(inner, minimum_size=1024)

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "") if scope.get("type") == "http" else ""
        plain = path.startswith(("/tiles/", "/terrain/")) or path.endswith((".png", ".jpg", ".zip", ".tif"))
        await (self.inner if plain else self.gzip)(scope, receive, send)


app.add_middleware(_GzipText)

CAUSES = ("logging", "fire", "natural_degradation")
ATTRIBUTION = [
    "Contains modified Copernicus Sentinel data (2018–2025)",
    "District and protected-area outlines © OpenStreetMap contributors (ODbL)",
    "Hansen/UMD/Google/USGS/NASA, Global Forest Change 2000–2025 v1.13 (CC BY 4.0)",
    "Dynamic World V1 (Google, National Geographic Society, World Resources Institute), CC BY 4.0",
    "NASA FIRMS (MODIS)",
    "Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018",
    "JRC Global Surface Water (Copernicus/JRC)",
    "ESA WorldCover 10 m 2020 v100 © ESA WorldCover project, CC BY 4.0",
    "Cloud Score+ S2_HARMONIZED V1 (Google), CC BY 4.0",
]


# ---------- data loading ----------

def _read_json(name, default):
    p = RESULTS / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def patches_fc():
    return _read_json("loss_patches.geojson", {"type": "FeatureCollection", "features": []})


def units():
    """District and protected-area outlines with canonical English names."""
    fc = json.loads(AOI_FILE.read_text(encoding="utf-8"))
    d, p = [], []
    for f in fc["features"]:
        osm = f["properties"]["osm"]
        if osm in config.DISTRICTS:
            kind, name, target = "district", config.DISTRICTS[osm], d
        elif osm in config.PROTECTED:
            kind, name, target = "protected_area", config.PROTECTED[osm], p
        else:
            continue
        target.append({"type": "Feature", "geometry": f["geometry"],
                       "properties": {"name": name, "kind": kind, "osm_id": osm, "name_local": f["properties"]["name"]}})
    return {"type": "FeatureCollection", "features": d}, {"type": "FeatureCollection", "features": p}


def build_stamp():
    """The served build's own stamp (web/dist/build.json, written by the build); git HEAD only without a build."""
    stamp = WEB_DIST / "build.json"
    if stamp.exists():
        try:
            b = json.loads(stamp.read_text(encoding="utf-8"))
            from datetime import datetime

            when = b.get("built_at", "")
            try:  # the build writes UTC; show the laptop's local time
                when = datetime.fromisoformat(when.replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d %H:%M")
            except ValueError:
                when = when[:16].replace("T", " ")
            return {"commit": b.get("commit", "unknown"), "built_at": when}
        except ValueError:
            pass
    try:
        commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    except OSError:
        commit = "unknown"
    return {"commit": commit or "unknown", "built_at": date.today().isoformat()}


# ---------- tiles (Earth Engine map tiles, cached on disk for offline use) ----------

TILE_LAYERS = {
    "truecolor_2018": ("truecolor", ["r_2018", "g_2018", "b_2018"], {"min": 0, "max": 255}, "True colour, summer 2018"),
    "truecolor_2025": ("truecolor", ["r_2025", "g_2025", "b_2025"], {"min": 0, "max": 255}, "True colour, summer 2025"),
    "forest_2018": ("p0", ["forest_2018"], {"min": 0, "max": 1, "palette": ["00000000", "1D4738"]}, "Forest 2018"),
    "forest_2025": ("p0", ["forest_2025"], {"min": 0, "max": 1, "palette": ["00000000", "1D4738"]}, "Forest 2025"),
    "dndvi_2018_2025": ("p0", ["dndvi"], {"min": -3000, "max": 3000, "palette": ["B2182B", "F7F7F7", "1A9850"]}, "NDVI change 2018→2025"),
    "loss_v3": ("loss_v3", ["improved"], {"min": 0, "max": 1, "palette": ["00000000", "C8F36A"]}, "Forest loss 2018→2025, held two summers (product)"),
    "loss_improved": ("improved", ["improved"], {"min": 0, "max": 1, "palette": ["00000000", "E8A33D"]}, "Candidates on woody land (v2, mostly false alarms)"),
    "loss_2018_2025": ("p0", ["loss"], {"min": 0, "max": 1, "palette": ["00000000", "87938B"]}, "Loss 2018→2025, NDVI only (baseline)"),
    "hansen_loss": ("hansen", None, {"min": 0, "max": 1, "palette": ["00000000", "E8590C"]}, "Hansen loss 2019–2025"),
}
# How a layer is rendered. A tile's look depends on it, so a change here must bump TILE_VERSION: tiles of a new
# version go to their own cache folder (<layer>_v<n>) and their URL carries ?v=<n>, so old tiles are never reused.
#   truecolor: bicubic resampling of the 10 m pixels (no blocks when zoomed in), a light linear stretch
#   (6–232 of 0–255) and a mild unsharp mask; the picture stays the composite's own colours.
#   dndvi: bicubic (a continuous value). Masks (forest, loss, Hansen) stay nearest-neighbour: each block is a 10 m
#   (or 30 m) pixel of the product, and smoothing it would draw edges the data does not have.
#   The three funnel masks (NDVI baseline, v2 candidates, v3 loss) at overview zooms (z <= ANY_MAXZOOM): a screen
#   pixel is drawn when ANY 10 m cell inside it is flagged (max over the cells), the same rule for all three so the
#   comparison stays fair. Earth Engine's own pyramid samples one cell in many, which made the largest layer of the
#   funnel look the smallest. Closer in, every 10 m cell has its own pixel and nothing changes (version 1 tiles).
TILE_VERSION = {"truecolor_2018": 2, "truecolor_2025": 2, "dndvi_2018_2025": 2,
                "loss_2018_2025": 2, "loss_improved": 2, "loss_v3": 2}
TRUECOLOR_VIS = {"min": 6, "max": 232}
ANY_LAYERS = ("loss_2018_2025", "loss_improved", "loss_v3")
ANY_MAXZOOM = 11  # from z12 (25 m pixels) the sampled pyramid already shows the masks
ANY_MINZOOM = 9  # below, Earth Engine refuses the reduction (output too large): the sampled tiles stay
OVERVIEW_NOTE = "Overview zooms: a pixel is coloured when any 10 m cell inside it is flagged."


def _any_zoom(layer, z):
    return layer in ANY_LAYERS and z is not None and ANY_MINZOOM <= z <= ANY_MAXZOOM


def tile_dir(layer, z=None):
    v = TILE_VERSION.get(layer, 1)
    if layer in ANY_LAYERS and z is not None and not ANY_MINZOOM <= z <= ANY_MAXZOOM:
        v = 1  # close-in tiles of the funnel masks did not change
    return TILE_CACHE / (layer if v == 1 else f"{layer}_v{v}")


_map_urls = {}
_lock = threading.Lock()


def _ee_image(layer, z=None):
    import ee

    kind, bands, vis, _ = TILE_LAYERS[layer]
    if _any_zoom(layer, z):
        # max over the 10 m cells under each screen pixel of this zoom (web-mercator pixel size at 41° N)
        scale = 156543.03392 * math.cos(math.radians(41)) / 2 ** z
        names = [n for n in ("tuning", "bostanlyk", "zaamin") if ee.data.getInfo(f"{config.ASSET_ROOT}/{kind}_{n}")]
        parts = [ee.Image(f"{config.ASSET_ROOT}/{kind}_{n}").select(bands).unmask(0)
                 .reduceResolution(ee.Reducer.max(), False, 65536).reproject(crs="EPSG:3857", scale=scale) for n in names]
        return ee.ImageCollection(parts).max().selfMask(), vis
    if kind == "hansen":
        h = ee.Image("UMD/hansen/global_forest_change_2025_v1_13")
        img = h.select("lossyear").unmask(0).gte(19).And(h.select("treecover2000").unmask(0).gte(10))
        return img.selfMask(), vis
    names = [n for n in ("tuning", "bostanlyk", "zaamin") if ee.data.getInfo(f"{config.ASSET_ROOT}/{kind}_{n}")]
    parts = [ee.Image(f"{config.ASSET_ROOT}/{kind}_{n}").select(bands) for n in names]  # districts on top of the tuning zone
    smooth = "truecolor" if kind == "truecolor" else ("dndvi" if layer.startswith("dndvi") else None)
    if smooth == "truecolor":
        # 0,0,0 is "no picture" in the stored composite: transparent, not black; then bicubic in the asset's own grid
        parts = [p.updateMask(p.reduce(ee.Reducer.max()).gt(0)).resample("bicubic") for p in parts]
    elif smooth == "dndvi":
        parts = [p.resample("bicubic") for p in parts]
    img = ee.ImageCollection(parts).mosaic()
    if kind in ("improved", "loss_v3") or (kind == "p0" and layer.startswith(("forest", "loss"))):
        img = img.selfMask()
    if smooth == "truecolor":
        blur = img.convolve(ee.Kernel.gaussian(radius=3, sigma=1.5, units="pixels"))
        img = img.add(img.subtract(blur).multiply(0.5))  # mild unsharp mask at the screen pixel
        vis = {**vis, **TRUECOLOR_VIS}
    return img, vis


_ee_down_until = 0.0  # monotonic time until which Earth Engine is not tried again
_ee_state = "off" if OFFLINE else "not_tried"


def _url_key(layer, z=None):
    return f"{layer}@{z}" if _any_zoom(layer, z) else layer


def _tile_url(layer, z=None):
    """Tile URL template of a layer (overview zooms of the funnel masks have one map id per zoom)."""
    global _ee_down_until
    import ee

    key = _url_key(layer, z)
    with _lock:
        if time.monotonic() < _ee_down_until:  # requests that queued behind a failed attempt give up at once
            raise RuntimeError("Earth Engine is marked as down")
        if key not in _map_urls:
            try:
                ee.Initialize(project=config.EE_PROJECT)
                img, vis = _ee_image(layer, z if _any_zoom(layer, z) else None)
                _map_urls[key] = img.getMapId(vis)["tile_fetcher"].url_format
            except Exception:
                _ee_down_until = time.monotonic() + EE_RETRY_AFTER_S
                raise
        return _map_urls[key]


@app.get("/tiles/{layer}/{z}/{x}/{y}.png")
def tile(layer: str, z: int, x: int, y: int):
    """A cached tile if there is one; otherwise one from Earth Engine, saved for next time; otherwise an empty tile."""
    global _ee_down_until, _ee_state
    if layer not in TILE_LAYERS:
        raise HTTPException(404, "unknown layer")
    cached = tile_dir(layer, z) / str(z) / str(x) / f"{y}.png"
    if cached.exists():
        return FileResponse(cached, media_type="image/png", headers={"Cache-Control": "public, max-age=3600"})
    if OFFLINE or time.monotonic() < _ee_down_until:
        return Response(status_code=204)  # no cached tile and Earth Engine is off: an empty tile, at once
    try:
        r = None
        for _ in range(2):  # a map id expires after some hours: ask for a fresh one once
            r = requests.get(_tile_url(layer, z).format(z=z, x=x, y=y), timeout=20)
            if r.status_code == 200:
                break
            with _lock:
                _map_urls.pop(_url_key(layer, z), None)
        if r is None or r.status_code != 200:
            raise RuntimeError(f"Earth Engine tile status {r.status_code if r is not None else '?'}")
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(r.content)
        _ee_state = "ok"
        return Response(content=r.content, media_type="image/png")
    except Exception:
        _ee_down_until = time.monotonic() + EE_RETRY_AFTER_S  # one failure must not make every other tile wait
        _ee_state = "down"
        return Response(status_code=204)


# ---------- terrain (open AWS Terrain Tiles, Terrarium encoding), proxied and cached for offline use ----------

TERRAIN_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
TERRAIN_MAXZOOM = 15
TERRAIN_ATTRIBUTION = ("Terrain: Mapzen Terrain Tiles on AWS Open Data (SRTM and GMTED2010 courtesy of the U.S. Geological "
                       "Survey, ETOPO1 courtesy of NOAA)")
TERRAIN_DIR = "terrain_terrarium"
_terrain_down_until = 0.0


@app.get("/terrain/{z}/{x}/{y}.png")
def terrain(z: int, x: int, y: int):
    """Elevation tile for 3D view and hillshade: from the cache, else from AWS (saved), else empty (flat stays flat)."""
    global _terrain_down_until
    if not (0 <= z <= TERRAIN_MAXZOOM):
        raise HTTPException(404, "zoom out of range")
    cached = TILE_CACHE / TERRAIN_DIR / str(z) / str(x) / f"{y}.png"
    if cached.exists():
        return FileResponse(cached, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})
    if OFFLINE or time.monotonic() < _terrain_down_until:
        return Response(status_code=204)
    try:
        r = requests.get(TERRAIN_URL.format(z=z, x=x, y=y), timeout=10)
        if r.status_code != 200 or not r.content.startswith(b"\x89PNG"):
            raise RuntimeError(f"terrain tile status {r.status_code}")
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(r.content)
        return Response(content=r.content, media_type="image/png")
    except Exception:
        _terrain_down_until = time.monotonic() + EE_RETRY_AFTER_S
        return Response(status_code=204)


class TileList(BaseModel):
    layer: str
    tiles: list[list[int]]  # [[z, x, y], ...]


@app.post("/api/tiles/missing")
def tiles_missing(req: TileList):
    """How many of these tiles are not on disk, and whether the server can still fetch them (for the "not cached" note)."""
    if req.layer == "terrain":
        folder, live = TILE_CACHE / TERRAIN_DIR, not OFFLINE and time.monotonic() >= _terrain_down_until
    elif req.layer in TILE_LAYERS:
        folder, live = None, not OFFLINE and time.monotonic() >= _ee_down_until
    else:
        raise HTTPException(404, "unknown layer")
    tiles = [t for t in req.tiles[:400] if len(t) == 3]
    missing = sum(1 for z, x, y in tiles
                  if not ((folder or tile_dir(req.layer, z)) / str(z) / str(x) / f"{y}.png").exists())
    return {"layer": req.layer, "total": len(tiles), "missing": missing, "live": live}


# ---------- API ----------

@app.get("/api/health")
def health():
    cached = sum(1 for _ in TILE_CACHE.rglob("*.png")) if TILE_CACHE.exists() else 0
    return {"ok": True, "earth_engine": _ee_state, "cached_tiles": cached}


@app.get("/api/meta")
def meta():
    districts, protected = units()
    bounds = [67.9, 39.5, 71.3, 42.3]
    stats = _read_json("stats.json", {})
    return {
        "districts": districts,
        "protected_areas": protected,
        "years": {"base": config.BASE_YEAR, "loss": list(range(config.BASE_YEAR + 1, config.END_YEAR + 1))},
        "sensor": {"name": "Sentinel-2", "level": config.LEVEL, "window": "Jul–Aug", "area_crs": config.CRS,
                   "caption": f"Sentinel-2 {config.LEVEL}, Jul–Aug {config.BASE_YEAR} and {config.END_YEAR}, areas in {config.CRS}"},
        "layers": [
            {"id": k, "title": v[3] + (f". {OVERVIEW_NOTE}" if k in ANY_LAYERS else ""), "tiles": f"/tiles/{k}/{{z}}/{{x}}/{{y}}.png?v={TILE_VERSION.get(k, 1)}", "tileSize": 256, "minzoom": 5,
             "maxzoom": 16, "bounds": bounds, "legend_kind": "gradient" if k.startswith("dndvi") else "categorical",
             "legend": [], "attribution": ATTRIBUTION[0]}
            for k, v in TILE_LAYERS.items()
        ],
        "priority_rule": "Flagged patches last; then priority points (protected area +2, slope ≥ 25° +1, near water +1, year ≥ 2023 +1, area ≥ 1 ha +1, strong rule match +1), then area",
        "method_version": "v3",
        "build": build_stamp(),
        "attribution": ATTRIBUTION,
        "thresholds": stats.get("thresholds"),
        "terrain": {"tiles": "/terrain/{z}/{x}/{y}.png", "encoding": "terrarium", "tileSize": 256, "maxzoom": TERRAIN_MAXZOOM,
                    "attribution": TERRAIN_ATTRIBUTION},
        "hires": _hires(),
        "offline": OFFLINE,
    }


def _hires():
    """Optional high-resolution picture tab: only when both variables are set. Loaded by the browser, never cached here."""
    url, attribution = os.environ.get("ARCHA_HIRES_TILES"), os.environ.get("ARCHA_HIRES_ATTRIBUTION")
    if not url or not attribution:
        return None
    return {"tiles": url, "attribution": attribution, "maxzoom": int(os.environ.get("ARCHA_HIRES_MAXZOOM", "19"))}


@app.get("/api/validation-points")
def validation_points():
    """Every point of results/validation_points.csv as GeoJSON points (label, who labelled it, map values)."""
    path = RESULTS / "validation_points.csv"
    if not path.exists():
        return {"type": "FeatureCollection", "features": []}
    feats = []
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            try:
                lon, lat = float(r["lon"]), float(r["lat"])
            except (KeyError, ValueError):
                continue
            props = {k: v for k, v in r.items() if k not in ("lon", "lat")}
            props["id"] = r.get("point_id")
            feats.append({"type": "Feature", "properties": props, "geometry": {"type": "Point", "coordinates": [lon, lat]}})
    return {"type": "FeatureCollection", "features": feats}


@app.get("/api/places")
def places():
    """Place names for orientation (towns, villages, peaks, reservoirs inside the districts) from the shipped OSM
    snapshot data/aoi/osm_places_*.geojson; empty when the file is missing."""
    files = sorted((DATA_DIR / "aoi").glob("osm_places_*.geojson"))
    if not files:
        return {"type": "FeatureCollection", "features": []}
    return json.loads(files[-1].read_text(encoding="utf-8"))


@app.get("/api/tour/state")
def tour_state():
    """What the tour's variants depend on. `human`: people's labels are in (the Validation page's state B).
    `false_alarm`: the site for the false-alarm step, chosen by rule, never by hand: among the blind-batch points a
    PERSON labelled "no" (results/product_points.csv, column person, written by tools/tally_blind_batch.py via
    tools/morning_update.py), the site holding such a point with the largest area (ties: the smaller id); null if none."""
    human = False
    try:
        from server.downloads import people  # the same switch the Validation page uses

        human = people().get("state") == "human"
    except Exception:
        human = False
    best = None
    path = RESULTS / "product_points.csv"
    if path.exists():
        with open(path, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                if (r.get("person") or "").strip().lower() != "no" or not r.get("patch"):
                    continue
                try:
                    ha = float(r.get("patch_ha") or 0)
                except ValueError:
                    ha = 0.0
                cand = (-ha, r["patch"])
                if best is None or cand < best:
                    best = cand
    values = {}
    head = _read_json("headline.json", {})
    # every headline number that is set, as {headline.<key>} (its ready text); unset (pending) keys are absent
    for k, v in head.items():
        if isinstance(v, dict) and v.get("value") is not None and v.get("text"):
            values[f"headline.{k}"] = str(v["text"])
    # people's numbers (tools/headline.py writes them under "value"; null until the morning count)
    hp = (head.get("human_v3_points") or {}).get("value") or {}
    if hp.get("k") is not None and hp.get("n"):
        values["human.k"], values["human.n"] = str(hp["k"]), str(hp["n"])
        if hp.get("lo") is not None and hp.get("hi") is not None:
            values["human.ci"] = f"{float(hp['lo']):.2f}–{float(hp['hi']):.2f}"
    for tier, key in (("high", "ai_tier_person"), ("other", "ai_tier_low_person")):
        tv = (head.get(key) or {}).get("value") or {}
        if tv.get("k") is not None and tv.get("n"):
            values[f"human.tier_{tier}_k"], values[f"human.tier_{tier}_n"] = str(tv["k"]), str(tv["n"])
    alerts = _read_json("alerts/latest.json", {})
    n_new = sum(int(a.get("n_new") or 0) for a in alerts.get("acquisitions") or [] if a.get("district") == "Bostanlyk")
    if alerts:
        words = "zero one two three four five six seven eight nine ten eleven twelve".split()
        values["alerts.n_new"] = str(n_new)
        values["alerts.n_new_word"] = (words[n_new] if n_new < len(words) else str(n_new)).capitalize()
    # the result variants need the people's numbers: without them the pending wording stays on
    human = human and "human.k" in values
    return {"human": human, "false_alarm": best[1] if best else None, "values": values}


@app.get("/api/alerts/latest")
def alerts_latest():
    """results/alerts/latest.json when the alerts check has run; 204 otherwise (the map hides the panel)."""
    p = RESULTS / "alerts" / "latest.json"
    if not p.exists():
        return Response(status_code=204)
    return json.loads(p.read_text(encoding="utf-8"))


@app.get("/api/patches")
def patches():
    return patches_fc()


@app.get("/api/patches/{pid}")
def patch(pid: str):
    feat = next((f for f in patches_fc()["features"] if f["properties"]["id"] == pid), None)
    if feat is None:
        raise HTTPException(404, "no such patch")
    d = _read_json("patch_details.json", {}).get(pid, {})
    series = d.get("series") or _series_from_csv(pid)  # the CSV is always in the repository
    return {"feature": feat, "series": [{**s, "n_obs": None} for s in series],
            "break_year": feat["properties"]["year"], "checklist": d.get("checklist", [])}


def _series_from_csv(pid):
    """Yearly NDVI and NBR of one patch from results/patch_series.csv (columns ndvi_YYYY, nbr_YYYY)."""
    path = RESULTS / "patch_series.csv"
    if not path.exists():
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        row = next((r for r in csv.DictReader(f) if r["id"] == pid), None)
    if row is None:
        return []
    num = lambda v: float(v) if v not in ("", None) else None
    return [{"year": y, "ndvi": num(row.get(f"ndvi_{y}")), "nbr": num(row.get(f"nbr_{y}"))}
            for y in range(config.BASE_YEAR, config.END_YEAR + 1)]


@app.get("/api/stats")
def stats():
    return _read_json("stats.json", {"summary": None, "units": [], "by_year": [], "by_cause": [], "by_unit": []})


NOT_MEASURED = {"value": None, "lo": None, "hi": None, "status": "not_measured"}


@app.get("/api/validation")
def validation():
    return _read_json("validation.json", {
        "loss": [{"version": v, "precision": NOT_MEASURED, "recall": NOT_MEASURED, "f1": NOT_MEASURED,
                  "counts": {"correct": 0, "false_alarms": 0, "misses": 0, "uncertain": 0}} for v in ("baseline", "improved", "hansen")],
        "loss_by_district": [], "forest_mask": [], "sparse_canopy": [], "n_points": 0, "labels_csv": "",
        "limitations": ["Validation labels are being collected; metrics are not measured yet."],
        "command": "PYTHONPATH=pipeline python -m archa.cli score",
    })


class ExportArea(BaseModel):
    type: str
    name: str | None = None
    geometry: dict | None = None
    bbox: list[float] | None = None


class ExportRequest(BaseModel):
    area: ExportArea
    period: dict
    causes: list[str] | None = None


def _area_geom(area: ExportArea):
    if area.type in ("district", "protected_area"):
        districts, protected = units()
        fc = districts if area.type == "district" else protected
        f = next((f for f in fc["features"] if f["properties"]["name"] == area.name), None)
        if f is None:
            raise HTTPException(422, f"unknown {area.type}: {area.name}")
        return shape(f["geometry"])
    if area.type == "polygon" and area.geometry:
        return shape(area.geometry)
    if area.type == "view" and area.bbox and len(area.bbox) == 4:
        return box(*area.bbox)
    raise HTTPException(422, "area must be a district, protected_area, polygon or view")


def select(req: ExportRequest):
    """The selection rule shared with the web app: intersects the area, year inside the period, cause in the filter."""
    geom = _area_geom(req.area)
    lo, hi = int(req.period.get("from", 2019)), int(req.period.get("to", 2025))
    causes = set(req.causes or CAUSES)
    return [f for f in patches_fc()["features"]
            if lo <= f["properties"]["year"] <= hi and f["properties"]["presumed_cause"] in causes
            and shape(f["geometry"]).intersects(geom)]


CSV_FIELDS = ["id", "year", "area", "cause_label", "cause_group", "presumed_cause", "cause_detail", "cause_conf", "district", "protected_area",
              "priority_level", "priority_score", "priority_reasons", "year_window", "year_conf", "persistence",
              "flags", "d_ndvi", "d_nbr", "firms_count", "hansen_overlap", "hansen_year", "elev_m", "slope_deg",
              "ai_tier", "ai_change", "dw_trees_drop", "lon", "lat"]
SHP_NAMES = {"presumed_cause": "presumed_c", "cause_detail": "cause_det", "priority_level": "prio_level",
             "priority_score": "prio_score", "priority_reasons": "prio_why", "protected_area": "prot_area",
             "year_window": "year_win", "persistence": "persist", "firms_count": "firms_cnt",
             "hansen_overlap": "hans_ovl", "hansen_year": "hans_year", "cause_label": "cause_lbl",
             "cause_group": "cause_grp", "dw_trees_drop": "dw_drop"}
# DBF column types: N = whole number, F = decimal number (length, decimals); everything else is text
SHP_TYPES = {"year": ("N", 4, 0), "area": ("F", 12, 4), "priority_score": ("N", 3, 0), "year_conf": ("F", 6, 2),
             "d_ndvi": ("F", 8, 3), "d_nbr": ("F", 8, 3), "firms_count": ("N", 5, 0), "hansen_overlap": ("F", 6, 2),
             "hansen_year": ("N", 4, 0), "elev_m": ("N", 6, 0), "slope_deg": ("F", 6, 1), "ai_change": ("F", 7, 3),
             "dw_trees_drop": ("F", 7, 3)}


def _xml(v):
    return ("" if v is None else str(v)).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _site_line(p):
    return f"{p['year']}, {p['area']} ha, {p.get('cause_label') or p.get('presumed_cause')}"


def _kml(rows, label):
    """Site centroids for Google Earth and field apps: name = id; year, area and presumed cause in the description."""
    marks = []
    for p in rows:
        data = "".join(f'<Data name="{k}"><value>{_xml(p.get(k))}</value></Data>' for k in ("year", "area", "cause_label"))
        marks.append(f"<Placemark><name>{_xml(p['id'])}</name><description>{_xml(_site_line(p))}. Requires a field check."
                     f"</description><ExtendedData>{data}</ExtendedData>"
                     f"<Point><coordinates>{p['lon']},{p['lat']},0</coordinates></Point></Placemark>")
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>'
            f"<name>Archa sites, {_xml(label)}</name>\n" + "\n".join(marks) + "\n</Document></kml>\n")


def _gpx(rows):
    """Site centroids as GPX waypoints for navigation apps: name = id; year, area and presumed cause in the description."""
    pts = [f'<wpt lat="{p["lat"]}" lon="{p["lon"]}"><name>{_xml(p["id"])}</name><desc>{_xml(_site_line(p))}</desc>'
           f"<type>{_xml(p.get('cause_label'))}</type></wpt>" for p in rows]
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Archa" xmlns="http://www.topografix.com/GPX/1/1">\n'
            + "\n".join(pts) + "\n</gpx>\n")


def _shp_parts(geom):
    """Rings in Shapefile order: outer rings clockwise, holes counter-clockwise (GeoJSON has it the other way round)."""
    g = shape(geom)
    polys = [g] if g.geom_type == "Polygon" else list(g.geoms)
    rings = []
    for poly in polys:
        poly = orient(poly, sign=-1.0)
        rings.append([list(c) for c in poly.exterior.coords])
        rings += [[list(c) for c in hole.coords] for hole in poly.interiors]
    return rings


def _summary_table(feats):
    """Loss in hectares by year and district for the exported patches (the task's summary table)."""
    districts = sorted({f["properties"]["district"] for f in feats})
    years = sorted({f["properties"]["year"] for f in feats})
    s = io.StringIO()
    w = csv.writer(s)
    w.writerow(["year"] + [f"{d}_ha" for d in districts] + ["total_ha", "patches"])
    for y in years:
        sel = [f["properties"] for f in feats if f["properties"]["year"] == y]
        per = [round(sum(p["area"] for p in sel if p["district"] == d), 2) for d in districts]
        w.writerow([y] + per + [round(sum(p["area"] for p in sel), 2), len(sel)])
    props = [f["properties"] for f in feats]
    w.writerow(["all"] + [round(sum(p["area"] for p in props if p["district"] == d), 2) for d in districts]
               + [round(sum(p["area"] for p in props), 2), len(props)])
    return "\ufeff" + s.getvalue()


@app.post("/api/export")
def export(req: ExportRequest):
    feats = select(req)
    if not feats:
        raise HTTPException(422, f"No loss patches in {req.period.get('from')}–{req.period.get('to')} for this area")
    lo, hi = req.period.get("from"), req.period.get("to")
    label = (req.area.name or req.area.type).replace(" ", "_")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("loss_patches.geojson", json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False))
        rows = []
        for f in feats:
            p = dict(f["properties"])
            c = shape(f["geometry"]).representative_point()
            p["lon"], p["lat"] = round(c.x, 6), round(c.y, 6)
            p["flags"] = ",".join(p.get("flags") or [])
            rows.append(p)
        s = io.StringIO()
        w = csv.DictWriter(s, fieldnames=CSV_FIELDS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
        z.writestr("loss_patches.csv", "\ufeff" + s.getvalue())
        z.writestr("loss_by_year_district.csv", _summary_table(feats))
        z.writestr("loss_sites.kml", _kml(rows, label))
        z.writestr("loss_sites.gpx", _gpx(rows))
        shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
        with shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON, encoding="utf-8") as sw:
            fields = [f for f in CSV_FIELDS if f not in ("lon", "lat")]
            for name in fields:
                kind, size, dec = SHP_TYPES.get(name, ("C", 120, 0))
                sw.field(SHP_NAMES.get(name, name)[:10], kind, size=size, decimal=dec)
            for f, p in zip(feats, rows):
                sw.poly(_shp_parts(f["geometry"]))
                sw.record(*[p.get(n) if n in SHP_TYPES else ("" if p.get(n) is None else str(p.get(n))) for n in fields])
        for ext, b in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            z.writestr(f"loss_patches_shp/loss_patches.{ext}", b.getvalue())
        z.writestr("loss_patches_shp/loss_patches.cpg", "UTF-8")
        z.writestr("loss_patches_shp/loss_patches.prj", 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]')
        z.writestr("loss_patches_shp/fieldmap.json", json.dumps(SHP_NAMES, indent=1))
        z.writestr("README.txt", "Archa export\nPeriod (loss years): {}–{}\nArea: {}\nPatches: {}\nMethod version: v3 (forest lost, held two summers)\n"
                   "Each patch is a presumed physical change from satellite evidence and requires a field check.\n"
                   "loss_sites.kml and loss_sites.gpx hold one point per site (its centroid) for Google Earth and navigation apps.\n\n{}\n"
                   .format(lo, hi, label, len(feats), "\n".join(ATTRIBUTION)))
    buf.seek(0)
    fname = f"archa_{label}_{lo}-{hi}.zip"
    return StreamingResponse(buf, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{fname}"'})


from server.downloads import router as _pages_router; app.include_router(_pages_router)
import server.downloads as _pages; _pages.RESULTS = RESULTS  # noqa: E402,E702 (the same results folder)  # noqa: E402,E702 (Data, Validation, About)

if WEB_DIST.exists():
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
