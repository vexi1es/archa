"""Deliverables, headline numbers and the people's validation tally for the Data, Validation and About screens.

Registered in server/app.py with one line (before the static mount). Reads files only; every number on those screens
comes from here or from /api/validation, never from the frontend.

    GET /api/downloads              every deliverable that exists: title, group, format, size, licence, url
    GET /api/downloads/{file_id}    the file itself (only ids from the catalogue below, never a free path)
    GET /api/headline               results/headline.json (written by tools/headline.py)
    GET /api/ai_evidence            AlphaEarth tier reference and the Dynamic World cross-check, for About
    GET /api/validation/people      the people's blind check of the map: schedule, protocol times, per-zone counts,
                                    pins, read-twice counts, Hansen comparison rows; empty parts while no label exists
"""
import csv
import io
import json
import math
import re
import zipfile
from collections import defaultdict

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response

from archa import config

ROOT = config.ROOT
RESULTS = ROOT / "results"
DOCS = ROOT / "docs"
LABELS = ROOT / "labels"

router = APIRouter()

OURS = "CC BY 4.0"
OURS_OSM = "CC BY 4.0, ODbL (OSM fields)"
CODE = "MIT"

# (id, group, title, glob relative to the repository root, licence, note). A glob may match several files
# (one row each); rows whose file does not exist are left out.
CATALOGUE = [
    ("tree_cover", "Rasters", "Tree cover {stem}", "results/*tree_cover*.tif", OURS, "GeoTIFF, 10 m"),
    ("forest_mask", "Rasters", "Forest mask {stem}", "results/forest_*_10m.tif", OURS, "GeoTIFF, 10 m"),
    ("loss_year", "Rasters", "Loss year, {district}", "results/loss_year_*_10m.tif", OURS,
     "GeoTIFF, 10 m; pixel value = loss year, 0 = no loss"),
    ("loss_cause", "Rasters", "Presumed cause, {district}", "results/loss_cause_*_10m.tif", OURS,
     "GeoTIFF, 10 m; pixel value = presumed cause code"),
    ("patches_geojson", "Loss patches", "Loss patches, GeoJSON", "results/loss_patches.geojson", OURS_OSM,
     "WGS 84; one feature per patch"),
    ("patches_shp", "Loss patches", "Loss patches, Shapefile", "results/loss_patches_shp.zip", OURS_OSM,
     "zip: .shp .shx .dbf .prj .cpg"),
    ("patches_gpkg", "Loss patches", "Loss patches, GeoPackage", "results/loss_patches.gpkg", OURS_OSM, "one layer"),
    ("patches_csv", "Loss patches", "Loss patches, CSV", "results/loss_patches.csv", OURS_OSM,
     "one row per patch, with a centre point"),
    ("by_year_district", "Tables", "Loss by year, district and presumed cause", "results/loss_by_year_district_cause.csv",
     OURS_OSM, "CSV"),
    ("by_year_unit", "Tables", "Loss by year and area", "results/loss_by_year_unit.csv", OURS, "CSV"),
    ("patch_series", "Tables", "Yearly NDVI and NBR of every patch", "results/patch_series.csv", OURS, "CSV"),
    ("ai_evidence", "Tables", "AI evidence per patch (AlphaEarth, Dynamic World)", "results/patch_ai_evidence.csv", OURS,
     "CSV; an attribute, not validation"),
    ("stats", "Tables", "Summary statistics", "results/stats.json", OURS, "JSON"),
    ("validation_points", "Validation", "Validation points with their labels", "results/validation_points.csv", OURS,
     "CSV; label_source says person or AI"),
    ("validation_json", "Validation", "Scores, intervals and counts", "results/validation.json", OURS, "JSON"),
    ("hansen", "Validation", "Comparison with Hansen GFC", "results/hansen_comparison.csv", OURS, "CSV"),
    ("product_points", "Validation", "Points inside the map, people's labels", "results/product_points.csv", OURS, "CSV"),
    ("labels_zip", "Validation", "All label files", "labels/labels_*.csv", OURS,
     "zip of labels/*.csv; AI labels are marked in the labeler column"),
    ("accuracy_report", "Reports", "Accuracy report", "docs/ACCURACY_REPORT.md", OURS, "Markdown"),
    ("scoring_plan", "Reports", "Scoring plan, written before the labels", "docs/scoring_plan.md", OURS, "Markdown"),
    ("ai_usage", "Reports", "How AI was used", "docs/ai_usage.md", OURS, "Markdown"),
    ("data_licences", "Reports", "Data sources and licences", "docs/data_licences.md", OURS, "Markdown"),
    ("notebook", "Reports", "Notebook {stem}", "notebooks/*.ipynb", CODE, "Jupyter notebook"),
    ("notebook_root", "Reports", "Notebook {stem}", "*.ipynb", CODE, "Jupyter notebook"),
]
ZIPPED = {"labels_zip"}


def _district(stem):
    for d in ("bostanlyk", "zaamin"):
        if d in stem.lower():
            return d.capitalize()
    return stem


def _entries():
    out = []
    for cid, group, title, pattern, licence, note in CATALOGUE:
        files = sorted(ROOT.glob(pattern))
        if not files:
            continue
        if cid in ZIPPED:
            out.append({"id": cid, "group": group, "title": title, "format": "ZIP", "files": files,
                        "bytes": sum(f.stat().st_size for f in files), "approx": True, "licence": licence, "note": note,
                        "name": "archa_labels.zip"})
            continue
        for f in files:
            fid = cid if len(files) == 1 else f"{cid}-{f.stem}"
            out.append({"id": fid, "group": group, "title": title.format(stem=f.stem, district=_district(f.stem)),
                        "format": f.suffix.lstrip(".").upper(), "files": [f], "bytes": f.stat().st_size,
                        "approx": False, "licence": licence, "note": note, "name": f.name})
    return out


@router.get("/api/downloads")
def downloads():
    items = [{k: v for k, v in e.items() if k != "files"} | {"url": f"/api/downloads/{e['id']}",
             "path": e["files"][0].relative_to(ROOT).as_posix() if len(e["files"]) == 1 else "labels/labels_*.csv"}
             for e in _entries()]
    return {"items": items, "licence_note": "Our results are CC BY 4.0, credit \"Team Archa, Uzspace Hackathon 2026\"; "
            "fields derived from OpenStreetMap are ODbL 1.0; code is MIT (docs/data_licences.md)."}


@router.get("/api/downloads/{file_id}")
def download(file_id: str, inline: int = 0):
    e = next((x for x in _entries() if x["id"] == file_id), None)
    if e is not None and inline and e["files"][0].suffix in (".md", ".csv", ".json") and file_id not in ZIPPED:
        # documents open in the browser tab as plain text instead of downloading
        return Response(e["files"][0].read_text(encoding="utf-8"), media_type="text/plain; charset=utf-8")
    if e is None:
        raise HTTPException(404, "no such file")
    if file_id in ZIPPED:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for f in e["files"]:
                z.write(f, f"labels/{f.name}")
        return Response(buf.getvalue(), media_type="application/zip",
                        headers={"Content-Disposition": f'attachment; filename="{e["name"]}"'})
    f = e["files"][0]
    kind = {".md": "text/markdown; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".json": "application/json",
            ".geojson": "application/geo+json", ".tif": "image/tiff", ".gpkg": "application/geopackage+sqlite3",
            ".zip": "application/zip", ".ipynb": "application/x-ipynb+json"}.get(f.suffix, "application/octet-stream")
    return FileResponse(f, media_type=kind, filename=f.name)


def _json(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


@router.get("/api/headline")
def headline():
    return _json(RESULTS / "headline.json", {})


@router.get("/api/ai_evidence")
def ai_evidence():
    """The AI components for the About screen: AlphaEarth tier (reference) and the Dynamic World cross-check."""
    ref = _json(RESULTS / "ai_evidence_reference.json", None)
    dw = _json(RESULTS / "dw_crosscheck.json", None)
    tier = None
    if ref:
        tier = {"high": ref.get("high_tier"), "all": ref.get("patches"), "computed": ref.get("computed"),
                "thresholds": {d: v.get("threshold_p99") for d, v in (ref.get("districts") or {}).items()},
                "dataset": ref.get("dataset"), "licence": ref.get("licence"), "citation": ref.get("citation")}
    if dw:
        dw = {k: dw.get(k) for k in ("dataset", "licence", "threshold", "patches", "area_ha", "drop", "drop_by_district")}
    return {"tier": tier, "dynamic_world": dw, "committed": _rules_committed()}


# ---------- people's blind check ----------

def _csv(path):
    if not path.exists():
        return None
    with open(path, encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh))


def wilson(k, n, z=1.96):
    if not n:
        return None, None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return round(max(0.0, c - h), 4), round(min(1.0, c + h), 4)


def _schedule(head):
    """'scheduled for 6 Dec 07:00–08:30, 61 points inside the map plus 21 controls' from headline.json."""
    text = ((head.get("validation_state") or {}).get("text") or "")
    m = re.search(r"(\d{1,2} \w{3}) (\d\d:\d\d)\s*[–-]\s*(\d\d:\d\d), (\d+) points inside the map plus (\d+) controls", text)
    if not m:
        return None
    return {"day": m.group(1), "start": m.group(2), "end": m.group(3), "in_map": int(m.group(4)),
            "controls": int(m.group(5)), "text": text}


def _rules_committed():
    """Times written in docs/scoring_plan.md: the counting rules (amendments) and the AI evidence tier (amendment 17)."""
    p = DOCS / "scoring_plan.md"
    if not p.exists():
        return {}
    t = p.read_text(encoding="utf-8")
    out = {}
    m = re.search(r"^## Amendments \((\d{1,2} \w{3}), (\d\d:\d\d)", t, re.M)
    if m:
        out["rules"] = {"day": m.group(1), "time": m.group(2)}
    m = re.search(r"^## Amendment 17 \((\d{1,2} \w{3}), (\d\d:\d\d)", t, re.M)
    if m:
        out["ai_tier"] = {"day": m.group(1), "time": m.group(2)}
    return out


def _zones(points):
    by = defaultdict(lambda: {"yes": 0, "no": 0, "unclear": 0, "unlabelled": 0, "points": 0, "sites": set(), "sites_yes": set()})
    for r in points:
        z = by[r.get("zone") or "map"]
        z["points"] += 1
        v = (r.get("person") or "").strip().lower()
        z[v if v in ("yes", "no", "unclear") else "unlabelled"] += 1
        if r.get("patch"):
            if v in ("yes", "no"):
                z["sites"].add(r["patch"])
            if v == "yes":
                z["sites_yes"].add(r["patch"])
    rows = []
    for name, z in by.items():
        k, n = z["yes"], z["yes"] + z["no"]
        lo, hi = wilson(k, n)
        rows.append({"zone": name, "yes": k, "no": z["no"], "unclear": z["unclear"], "unlabelled": z["unlabelled"],
                     "points": z["points"], "k": k, "n": n, "value": round(k / n, 4) if n else None, "lo": lo, "hi": hi,
                     "sites_checked": len(z["sites"]), "sites_confirmed": len(z["sites_yes"])})
    return rows


@router.get("/api/validation/people")
def people():
    head = _json(RESULTS / "headline.json", {})
    pp = _csv(RESULTS / "product_points.csv")
    labels = _csv(RESULTS / "all_person_labels.csv")
    hansen = _csv(RESULTS / "hansen_comparison.csv")
    out = {"schedule": _schedule(head), "committed": _rules_committed(), "state": "pending", "pins": [],
           "zones": [], "five": None, "sites": None, "hansen": hansen}
    if not pp:
        return out
    reads = defaultdict(int)
    for r in labels or []:
        reads[(r.get("point_id") or "").strip().upper()] += 1
    out["pins"] = [{"id": r["point_id"], "zone": r.get("zone", ""), "patch": r.get("patch", ""),
                    "person": (r.get("person") or "").strip().lower() or None} for r in pp]
    out["zones"] = _zones(pp)
    yes = [r["point_id"].strip().upper() for r in pp if (r.get("person") or "").strip().lower() == "yes"]
    five = {"yes": len(yes), "no": sum((r.get("person") or "").lower() == "no" for r in pp),
            "unclear": sum((r.get("person") or "").lower() == "unclear" for r in pp),
            "unlabelled": sum(not (r.get("person") or "").strip() for r in pp)}
    if labels is not None:
        five["yes_once"] = sum(reads[p] == 1 for p in yes)
        five["yes_twice"] = sum(reads[p] >= 2 for p in yes)
    out["five"] = five
    decided = [r for r in pp if (r.get("person") or "").lower() in ("yes", "no") and r.get("patch")]
    out["sites"] = {"confirmed": len({r["patch"] for r in decided if r["person"].lower() == "yes"}),
                    "checked": len({r["patch"] for r in decided})}
    if five["yes"] + five["no"] + five["unclear"]:
        out["state"] = "human"
    return out
