"""Add the AI evidence attributes to every exported patch product. Idempotent; changes nothing else.

    python tools/add_ai_evidence.py          (from anywhere; reads and writes results/)

Run it after tools/export_products.py (which rewrites the products without these columns).
Source: results/patch_ai_evidence.csv (tools/embedding_change.py; rule in docs/scoring_plan.md, amendment 17).
Attributes:
    ai_change      AlphaEarth embedding change 2018 -> 2025 of the patch (1 - cosine similarity), 3 decimals
    ai_tier        "high" (change above the district's stable-forest 99th percentile) or "low"
    dw_trees_drop  only if the column exists in the source: Dynamic World mean P(trees), summer 2018 minus summer 2025,
                   3 decimals (display only, not part of the tier rule)
Products: loss_patches.geojson, patch_details.json, loss_patches.csv, loss_patches.gpkg (layer loss_patches),
loss_patches_shp.zip (fields ai_change, ai_tier, dw_drop). Existing values, columns, geometry and order are kept;
the attributes are added (or overwritten with the same values on a re-run).
"""
import csv
import io
import json
import sqlite3
import zipfile
from pathlib import Path

import shapefile  # pyshp

RES = Path(__file__).resolve().parents[1] / "results"
LAYER = "loss_patches"
SHP_NAMES = {"ai_change": "ai_change", "ai_tier": "ai_tier", "dw_trees_drop": "dw_drop"}


def evidence():
    with open(RES / "patch_ai_evidence.csv", encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    out = {}
    for r in rows:
        a = {"ai_change": round(float(r["change_2018_2025"]), 3), "ai_tier": r["ai_tier"]}
        if r.get("dw_trees_drop") not in (None, ""):
            a["dw_trees_drop"] = round(float(r["dw_trees_drop"]), 3)
        elif "dw_trees_drop" in r:
            a["dw_trees_drop"] = None
        out[r["id"]] = a
    return out


def kinds(attrs):
    return [(k, "T" if k == "ai_tier" else "R") for k in ("ai_change", "ai_tier", "dw_trees_drop") if k in attrs]


def add_json(ev):
    path = RES / "loss_patches.geojson"
    fc = json.loads(path.read_text(encoding="utf-8"))
    for f in fc["features"]:
        f["properties"].update(ev[f["properties"]["id"]])
    path.write_text(json.dumps(fc, ensure_ascii=False), encoding="utf-8")
    path = RES / "patch_details.json"
    details = json.loads(path.read_text(encoding="utf-8"))
    for pid, d in details.items():
        d.update(ev[pid])
    path.write_text(json.dumps(details, ensure_ascii=False), encoding="utf-8")
    return len(fc["features"]), len(details)


def add_csv(ev, cols):
    path = RES / "loss_patches.csv"
    with open(path, encoding="utf-8", newline="") as fh:
        rows = list(csv.reader(fh))
    head = rows[0]
    for c in cols:
        if c not in head:
            head.append(c)
            for r in rows[1:]:
                r.append("")
    idx = head.index("id")
    for r in rows[1:]:
        a = ev[r[idx]]
        for c in cols:
            r[head.index(c)] = "" if a[c] is None else str(a[c])
    with open(path, "w", encoding="utf-8", newline="") as fh:
        csv.writer(fh).writerows(rows)
    return len(rows) - 1


def add_gpkg(ev, cols):
    con = sqlite3.connect(RES / "loss_patches.gpkg")
    with con:
        have = {r[1] for r in con.execute(f'PRAGMA table_info("{LAYER}")')}
        for c, k in cols:
            if c not in have:
                con.execute(f'ALTER TABLE "{LAYER}" ADD COLUMN "{c}" {"TEXT" if k == "T" else "REAL"}')
        sets = ", ".join(f'"{c}" = ?' for c, _ in cols)
        con.executemany(f'UPDATE "{LAYER}" SET {sets} WHERE id = ?', [tuple(a[c] for c, _ in cols) + (pid,) for pid, a in ev.items()])
        n = con.execute(f'SELECT COUNT(*) FROM "{LAYER}" WHERE ai_tier IS NOT NULL').fetchone()[0]
    con.close()
    return n


def add_shp(ev, cols):
    path = RES / "loss_patches_shp.zip"
    z = zipfile.ZipFile(path)
    members = {n: z.read(n) for n in z.namelist()}
    z.close()
    stem = f"{LAYER}."
    r = shapefile.Reader(shp=io.BytesIO(members[stem + "shp"]), shx=io.BytesIO(members[stem + "shx"]),
                         dbf=io.BytesIO(members[stem + "dbf"]), encoding="utf-8")
    fields = [f for f in r.fields[1:]]
    names = [f[0] for f in fields]
    new = [SHP_NAMES[c] for c, _ in cols]
    keep = [i for i, n in enumerate(names) if n not in new]
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    with shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=r.shapeType, encoding="utf-8") as w:
        for i in keep:
            w.field(*fields[i])
        for c, k in cols:
            if k == "T":
                w.field(SHP_NAMES[c], "C", size=8)
            else:
                w.field(SHP_NAMES[c], "N", size=18, decimal=3)
        id_at = names.index("id")
        for sr in r.iterShapeRecords():
            rec = list(sr.record)
            a = ev[rec[id_at]]
            w.shape(sr.shape)
            w.record(*([rec[i] for i in keep] + [a[c] if a[c] is not None or k != "T" else "" for c, k in cols]))
    members[stem + "shp"], members[stem + "shx"], members[stem + "dbf"] = shp.getvalue(), shx.getvalue(), dbf.getvalue()
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as out:
        for n, data in members.items():
            out.writestr(n, data)
    return len(r)


def main():
    ev = evidence()
    cols = kinds(next(iter(ev.values())))
    n_geo, n_det = add_json(ev)
    n_csv = add_csv(ev, [c for c, _ in cols])
    n_gpkg = add_gpkg(ev, cols)
    n_shp = add_shp(ev, cols)
    high = sum(a["ai_tier"] == "high" for a in ev.values())
    print(f"added {', '.join(c for c, _ in cols)}: GeoJSON {n_geo}, patch_details {n_det}, CSV {n_csv}, GeoPackage {n_gpkg}, "
          f"Shapefile {n_shp} patches; high tier {high} of {len(ev)}")


if __name__ == "__main__":
    main()
