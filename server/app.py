"""Archa API (SPEC §14.4): one FastAPI process on 127.0.0.1, files only, no database.

Run from the repository root:  PYTHONPATH=pipeline python -m uvicorn server.app:app --port 8000
"""
import csv
import io
import json
import subprocess
import threading
import zipfile
from datetime import date
from pathlib import Path

import requests
import shapefile  # pyshp
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from shapely.geometry import box, shape

from archa import config

ROOT = config.ROOT
RESULTS = ROOT / "results"
TILE_CACHE = config.DATA / "tiles"
WEB_DIST = ROOT / "web" / "dist"

app = FastAPI(title="Archa API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

CAUSES = ("logging", "fire", "natural_degradation")
ATTRIBUTION = [
    "Contains modified Copernicus Sentinel data (2018–2025)",
    "District and protected-area outlines © OpenStreetMap contributors (ODbL)",
    "Hansen/UMD/Google/USGS/NASA, Global Forest Change 2000–2025 v1.13 (CC BY 4.0)",
    "Dynamic World V1 (Google, National Geographic Society, World Resources Institute), CC BY 4.0",
    "NASA FIRMS (MODIS)",
    "Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018",
    "JRC Global Surface Water (Copernicus/JRC)",
]


# ---------- data loading ----------

def _read_json(name, default):
    p = RESULTS / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def patches_fc():
    return _read_json("loss_patches.geojson", {"type": "FeatureCollection", "features": []})


def units():
    """District and protected-area outlines with canonical English names (SPEC §14.4)."""
    fc = json.loads(config.AOI_FILE.read_text(encoding="utf-8"))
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
_map_urls = {}
_lock = threading.Lock()


def _ee_image(layer):
    import ee

    kind, bands, vis, _ = TILE_LAYERS[layer]
    if kind == "hansen":
        h = ee.Image("UMD/hansen/global_forest_change_2025_v1_13")
        img = h.select("lossyear").unmask(0).gte(19).And(h.select("treecover2000").unmask(0).gte(10))
        return img.selfMask(), vis
    names = [n for n in ("tuning", "bostanlyk", "zaamin") if ee.data.getInfo(f"{config.ASSET_ROOT}/{kind}_{n}")]
    parts = [ee.Image(f"{config.ASSET_ROOT}/{kind}_{n}").select(bands) for n in names]  # districts on top of the tuning zone
    img = ee.ImageCollection(parts).mosaic()
    if kind in ("improved", "loss_v3") or (kind == "p0" and layer.startswith(("forest", "loss"))):
        img = img.selfMask()
    return img, vis


def _tile_url(layer):
    import ee

    with _lock:
        if layer not in _map_urls:
            ee.Initialize(project=config.EE_PROJECT)
            img, vis = _ee_image(layer)
            _map_urls[layer] = img.getMapId(vis)["tile_fetcher"].url_format
        return _map_urls[layer]


@app.post("/api/admin/reset-tiles")
def reset_tiles():
    """Forget Earth Engine map ids and the tile cache after new assets were exported (local use only)."""
    import shutil

    with _lock:
        _map_urls.clear()
    shutil.rmtree(TILE_CACHE, ignore_errors=True)
    return {"ok": True}


@app.get("/tiles/{layer}/{z}/{x}/{y}.png")
def tile(layer: str, z: int, x: int, y: int):
    if layer not in TILE_LAYERS:
        raise HTTPException(404, "unknown layer")
    cached = TILE_CACHE / layer / str(z) / str(x) / f"{y}.png"
    if cached.exists():
        return FileResponse(cached, media_type="image/png")
    try:
        url = _tile_url(layer).format(z=z, x=x, y=y)
        r = requests.get(url, timeout=20)
        if r.status_code != 200:
            with _lock:
                _map_urls.pop(layer, None)  # map ids expire; get a fresh one next time
            return Response(status_code=204)
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(r.content)
        return Response(content=r.content, media_type="image/png")
    except Exception:
        return Response(status_code=204)  # offline and not cached


# ---------- API ----------

@app.get("/api/health")
def health():
    return {"ok": True}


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
            {"id": k, "title": v[3], "tiles": f"/tiles/{k}/{{z}}/{{x}}/{{y}}.png", "tileSize": 256, "minzoom": 5,
             "maxzoom": 16, "bounds": bounds, "legend_kind": "gradient" if k.startswith("dndvi") else "categorical",
             "legend": [], "attribution": ATTRIBUTION[0]}
            for k, v in TILE_LAYERS.items()
        ],
        "priority_rule": "Flagged patches last; then priority points (protected area +2, slope ≥ 25° +1, near water +1, year ≥ 2023 +1, area ≥ 1 ha +1, high confidence +1), then area",
        "method_version": "0.1.0",
        "build": build_stamp(),
        "attribution": ATTRIBUTION,
        "thresholds": stats.get("thresholds"),
    }


@app.get("/api/patches")
def patches():
    return patches_fc()


@app.get("/api/patches/{pid}")
def patch(pid: str):
    feat = next((f for f in patches_fc()["features"] if f["properties"]["id"] == pid), None)
    if feat is None:
        raise HTTPException(404, "no such patch")
    d = _read_json("patch_details.json", {}).get(pid, {})
    return {"feature": feat, "series": [{**s, "n_obs": None} for s in d.get("series", [])],
            "break_year": feat["properties"]["year"], "checklist": d.get("checklist", [])}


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
    """SPEC §14.4: intersects the area, year inside the period, cause in the filter."""
    geom = _area_geom(req.area)
    lo, hi = int(req.period.get("from", 2019)), int(req.period.get("to", 2025))
    causes = set(req.causes or CAUSES)
    return [f for f in patches_fc()["features"]
            if lo <= f["properties"]["year"] <= hi and f["properties"]["presumed_cause"] in causes
            and shape(f["geometry"]).intersects(geom)]


CSV_FIELDS = ["id", "year", "area", "presumed_cause", "cause_detail", "cause_conf", "district", "protected_area",
              "priority_level", "priority_score", "priority_reasons", "year_window", "year_conf", "persistence",
              "flags", "d_ndvi", "d_nbr", "firms_count", "hansen_overlap", "hansen_year", "elev_m", "slope_deg", "lon", "lat"]
SHP_NAMES = {"presumed_cause": "presumed_c", "cause_detail": "cause_det", "priority_level": "prio_level",
             "priority_score": "prio_score", "protected_area": "prot_area", "year_window": "year_win",
             "persistence": "persist", "hansen_overlap": "hans_ovl", "hansen_year": "hans_year"}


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
        z.writestr("loss_patches.csv", "﻿" + s.getvalue())
        shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
        with shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON, encoding="utf-8") as sw:
            fields = [f for f in CSV_FIELDS if f not in ("lon", "lat")]
            for name in fields:
                sw.field(SHP_NAMES.get(name, name)[:10], "C", size=120)
            for f, p in zip(feats, rows):
                geom = f["geometry"]
                rings = geom["coordinates"] if geom["type"] == "Polygon" else [r for poly in geom["coordinates"] for r in poly]
                sw.poly(rings)
                sw.record(*["" if p.get(n) is None else str(p.get(n)) for n in fields])
        for ext, b in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            z.writestr(f"loss_patches_shp/loss_patches.{ext}", b.getvalue())
        z.writestr("loss_patches_shp/loss_patches.cpg", "UTF-8")
        z.writestr("loss_patches_shp/loss_patches.prj", 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]')
        z.writestr("loss_patches_shp/fieldmap.json", json.dumps(SHP_NAMES, indent=1))
        z.writestr("README.txt", "Archa export\nPeriod (loss years): {}–{}\nArea: {}\nPatches: {}\nMethod version: 0.1.0\n"
                   "Each patch is a presumed physical change from satellite evidence and requires a field check.\n\n{}\n"
                   .format(lo, hi, label, len(feats), "\n".join(ATTRIBUTION)))
    buf.seek(0)
    fname = f"archa_{label}_{lo}-{hi}.zip"
    return StreamingResponse(buf, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{fname}"'})


if WEB_DIST.exists():
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
