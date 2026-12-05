"""Offline export of the loss product in every format the task names. No Earth Engine, no network.

    python tools/export_products.py            (from the repository root; reads and writes results/)

Reads results/loss_patches.geojson (written by `archa process`) and results/patch_details.json, then:
1. adds the derived attributes cause_group and cause_label to every patch (pipeline/archa/causes.py; idempotent;
   presumed_cause, the task's three classes, is left as it is) and rewrites the GeoJSON;
2. writes results/loss_patches.gpkg       GeoPackage, layer loss_patches, EPSG:4326, MULTIPOLYGON;
3. writes results/loss_patches_shp.zip    ESRI Shapefile (outer rings clockwise, numeric fields numeric, .prj, .cpg);
4. writes results/loss_patches.csv        one row per patch, all attributes plus lon/lat of an inside point;
5. writes results/loss_by_year_district_cause.csv   area and patch count by district, year and cause_group;
6. if results/patch_ai_evidence.csv exists, adds ai_change, ai_tier and dw_trees_drop to every product
   (tools/add_ai_evidence.py).
The field names of the Shapefile are cut to 10 characters; the mapping is printed and listed in README.md.
"""
import csv
import io
import json
import sqlite3
import struct
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

import shapefile  # pyshp
from shapely import wkb
from shapely.geometry import MultiPolygon, shape
from shapely.geometry.polygon import orient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
from archa.causes import CAUSE_LABELS, add_cause_fields  # noqa: E402

RESULTS = ROOT / "results"
LAYER = "loss_patches"
WGS84_WKT = ('GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],'
             'UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]')
# attribute order and type: I integer, R real, T text
FIELDS = [
    ("id", "T"), ("year", "I"), ("area", "R"), ("presumed_cause", "T"), ("cause_group", "T"), ("cause_label", "T"),
    ("cause_detail", "T"), ("cause_conf", "T"), ("district", "T"), ("protected_area", "T"), ("priority_level", "T"),
    ("priority_score", "I"), ("priority_reasons", "T"), ("year_window", "T"), ("year_conf", "R"), ("persistence", "T"),
    ("month_window", "T"), ("flags", "T"), ("dist_road_m", "R"), ("dist_water_m", "R"), ("elev_m", "I"),
    ("slope_deg", "R"), ("northness", "R"), ("ndvi_before", "R"), ("ndvi_after", "R"), ("d_ndvi", "R"), ("d_nbr", "R"),
    ("d_ndbi", "R"), ("d_brightness", "R"), ("firms_count", "I"), ("firms_nearest_date", "T"), ("hansen_overlap", "R"),
    ("hansen_year", "I"), ("n_obs_min", "I"), ("method_version", "T"),
]
SHP_NAMES = {"presumed_cause": "presumed_c", "cause_group": "cause_grp", "cause_label": "cause_lbl",
             "cause_detail": "cause_det", "protected_area": "prot_area", "priority_level": "prio_level",
             "priority_score": "prio_score", "priority_reasons": "prio_reas", "year_window": "year_win",
             "persistence": "persist", "month_window": "month_win", "dist_road_m": "dist_road", "dist_water_m": "dist_water",
             "ndvi_before": "ndvi_befor", "d_brightness": "d_bright", "firms_count": "firms_cnt",
             "firms_nearest_date": "firms_date", "hansen_overlap": "hans_ovl", "hansen_year": "hans_year",
             "method_version": "method_ver"}


def value(props, name, kind):
    v = props.get(name)
    if v is None:
        return None
    if name == "flags":
        return ",".join(v)
    if kind == "I":
        return int(v)
    if kind == "R":
        return float(v)
    return str(v)


def multipolygon(geometry):
    g = shape(geometry)
    return g if isinstance(g, MultiPolygon) else MultiPolygon([g])


def write_geojson(fc, path):
    for f in fc["features"]:
        add_cause_fields(f["properties"])
    path.write_text(json.dumps(fc, ensure_ascii=False), encoding="utf-8")


def gpkg_blob(geom, srs_id=4326):
    """GeoPackage binary: 'GP', version 0, flags (little endian, xy envelope), srs id, envelope, ISO WKB."""
    minx, miny, maxx, maxy = geom.bounds
    return b"GP" + struct.pack("<BBi4d", 0, 0b00000011, srs_id, minx, maxx, miny, maxy) + wkb.dumps(geom, byte_order=1)


def write_gpkg(fc, path):
    if path.exists():
        path.unlink()
    con = sqlite3.connect(path)
    sql_type = {"I": "INTEGER", "R": "REAL", "T": "TEXT"}
    geoms = [multipolygon(f["geometry"]) for f in fc["features"]]
    xs0, ys0, xs1, ys1 = zip(*(g.bounds for g in geoms))
    with con:
        con.execute("PRAGMA application_id = 1196444487")  # 'GPKG'
        con.execute("PRAGMA user_version = 10300")
        con.execute("CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY, "
                    "organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, "
                    "description TEXT)")
        con.executemany("INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)", [
            ("WGS 84 geodetic", 4326, "EPSG", 4326, WGS84_WKT, "longitude/latitude coordinates in decimal degrees"),
            ("Undefined cartesian SRS", -1, "NONE", -1, "undefined", "undefined cartesian coordinate reference system"),
            ("Undefined geographic SRS", 0, "NONE", 0, "undefined", "undefined geographic coordinate reference system")])
        con.execute("CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, "
                    "identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT "
                    "(strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, "
                    "srs_id INTEGER, CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id))")
        con.execute("CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, "
                    "geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, "
                    "CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name), "
                    "CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name), "
                    "CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id))")
        cols = ", ".join(f'"{n}" {sql_type[k]}' for n, k in FIELDS)
        con.execute(f'CREATE TABLE "{LAYER}" (fid INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom MULTIPOLYGON, {cols})')
        con.execute("INSERT INTO gpkg_contents (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id) "
                    "VALUES (?, 'features', ?, ?, ?, ?, ?, ?, 4326)",
                    (LAYER, LAYER, "Archa v3 forest-loss patches 2018-2025, Bostanlyk and Zaamin",
                     min(xs0), min(ys0), max(xs1), max(ys1)))
        con.execute("INSERT INTO gpkg_geometry_columns VALUES (?, 'geom', 'MULTIPOLYGON', 4326, 0, 0)", (LAYER,))
        marks = ", ".join("?" * (len(FIELDS) + 1))
        names = ", ".join(f'"{n}"' for n, _ in FIELDS)
        con.executemany(f'INSERT INTO "{LAYER}" (geom, {names}) VALUES ({marks})',
                        [(gpkg_blob(g), *(value(f["properties"], n, k) for n, k in FIELDS))
                         for g, f in zip(geoms, fc["features"])])
    con.close()


def shp_rings(geometry):
    """Rings in ESRI order: outer rings clockwise, holes counter-clockwise."""
    rings = []
    for poly in multipolygon(geometry).geoms:
        poly = orient(poly, sign=-1.0)
        rings += [list(poly.exterior.coords)] + [list(r.coords) for r in poly.interiors]
    return rings


def write_shp_zip(fc, path):
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    with shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON, encoding="utf-8") as w:
        for n, k in FIELDS:
            name = SHP_NAMES.get(n, n)[:10]
            if k == "I":
                w.field(name, "N", size=10, decimal=0)
            elif k == "R":
                w.field(name, "N", size=18, decimal=4)
            else:
                w.field(name, "C", size=254)
        for f in fc["features"]:
            w.poly(shp_rings(f["geometry"]))
            w.record(*[value(f["properties"], n, k) if k != "T" else (value(f["properties"], n, k) or "") for n, k in FIELDS])
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for ext, buf in (("shp", shp), ("shx", shx), ("dbf", dbf)):
            z.writestr(f"{LAYER}.{ext}", buf.getvalue())
        z.writestr(f"{LAYER}.prj", WGS84_WKT)
        z.writestr(f"{LAYER}.cpg", "UTF-8")


def write_csvs(fc, details, results):
    with open(results / "loss_patches.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow([n for n, _ in FIELDS] + ["lon", "lat"])
        for feat in fc["features"]:
            p = feat["properties"]
            d = details.get(p["id"], {})
            w.writerow([value(p, n, k) for n, k in FIELDS] + [d.get("lon"), d.get("lat")])
    agg = defaultdict(lambda: [0, 0.0])
    for feat in fc["features"]:
        p = feat["properties"]
        for district in (p["district"], "All"):
            a = agg[(district, p["year"], p["cause_group"])]
            a[0] += 1
            a[1] += p["area"]
    years = sorted({p["properties"]["year"] for p in fc["features"]})
    with open(results / "loss_by_year_district_cause.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["district", "year", "cause_group", "cause_label", "patches", "area_ha"])
        for district in ("Bostanlyk", "Zaamin", "All"):
            for year in years:
                for group in CAUSE_LABELS:
                    n, ha = agg.get((district, year, group), (0, 0.0))
                    w.writerow([district, year, group, CAUSE_LABELS[group], n, round(ha, 2)])


def main():
    path = RESULTS / "loss_patches.geojson"
    fc = json.loads(path.read_text(encoding="utf-8"))
    details = json.loads((RESULTS / "patch_details.json").read_text(encoding="utf-8"))
    write_geojson(fc, path)
    write_gpkg(fc, RESULTS / "loss_patches.gpkg")
    write_shp_zip(fc, RESULTS / "loss_patches_shp.zip")
    write_csvs(fc, details, RESULTS)
    groups = defaultdict(lambda: [0, 0.0])
    for feat in fc["features"]:
        g = groups[feat["properties"]["cause_group"]]
        g[0] += 1
        g[1] += feat["properties"]["area"]
    print(f"{len(fc['features'])} patches, {sum(g[1] for g in groups.values()):.2f} ha")
    for name, (n, ha) in groups.items():
        print(f"  {name}: {n} patches, {ha:.2f} ha")
    print("Shapefile field names:", {n: SHP_NAMES[n] for n, _ in FIELDS if n in SHP_NAMES})
    if (RESULTS / "patch_ai_evidence.csv").exists():  # AI evidence columns (tools/add_ai_evidence.py), so one command does it all
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import add_ai_evidence

        add_ai_evidence.RES = RESULTS
        add_ai_evidence.main()


if __name__ == "__main__":
    main()
