"""Hansen GFC v1.13 against the Archa loss maps (v3 product and the NDVI baseline), per district.

Every area is a pixel count on the 10 m EPSG:32642 grid of the Archa Earth Engine assets (1 px = 0.01 ha),
inside each district's asset footprint (pixels the district outline covers at least in part). Our maps are the
asset pixels themselves; Hansen lossyear / treecover2000 are read on that grid with nearest neighbour
(make_rasters.py). Shares are computed from pixel counts, never from rounded hectares.

    python hansen_compare.py [path/to/results/loss_patches.geojson]

Writes hansen_comparison.csv, hansen_loss_by_year.csv and work/hansen_compare_raw.json (input of write_hansen_md.py).
"""
import csv
import json
import os
import statistics
import subprocess
import sys
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio import features
from shapely.geometry import shape
from shapely.ops import transform

HERE = Path(__file__).resolve().parent
WORK = HERE / "work"
ARCHA = Path(os.environ.get("ARCHA_REPO", Path(__file__).resolve().parents[2]))
PATCHES = Path(sys.argv[1]) if len(sys.argv) > 1 else ARCHA / "results" / "loss_patches.geojson"
HA = 0.01
DISTRICTS = {"bostanlyk": "Bostanlyk", "zaamin": "Zaamin"}
VARIANTS = [(10, 24), (30, 24), (10, 25), (30, 25)]  # (min treecover2000 %, last lossyear): 2019-2024 main, 2019-2025 extra
NEAR_PX = 3  # "within 30 m": Euclidean distance between pixel centres <= 3 px = 30 m
OFFSETS = [(dy, dx) for dy in range(-NEAR_PX, NEAR_PX + 1) for dx in range(-NEAR_PX, NEAR_PX + 1) if dy * dy + dx * dx <= NEAR_PX * NEAR_PX]


def read(path):
    with rasterio.open(path) as src:
        return src.read(1), src.transform


def near_mask(mask):
    """Pixels within 30 m (centre to centre) of any True pixel; built from coordinates, since Hansen loss is sparse."""
    out = np.zeros_like(mask, dtype=bool)
    rows, cols = np.nonzero(mask)
    H, W = mask.shape
    for dy, dx in OFFSETS:
        r, c = rows + dy, cols + dx
        ok = (r >= 0) & (r < H) & (c >= 0) & (c < W)
        out[r[ok], c[ok]] = True
    return out


def patch_raster(d, shape_hw, tr):
    to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True).transform
    feats = [f for f in json.loads(PATCHES.read_text(encoding="utf-8"))["features"] if f["properties"]["district"] == DISTRICTS[d]]
    shapes = [(transform(to_utm, shape(f["geometry"])), k + 1) for k, f in enumerate(feats)]
    pid = features.rasterize(shapes, out_shape=shape_hw, transform=tr, fill=0, dtype="uint16") if shapes else np.zeros(shape_hw, np.uint16)
    years = np.zeros(len(feats) + 1, np.int16)
    for k, f in enumerate(feats):
        years[k + 1] = f["properties"]["year"]
    return pid, years, feats


def main():
    rows, by_year, notes, facts = [], [], {}, {"districts": {}}
    pooled = {}
    all_feats = json.loads(PATCHES.read_text(encoding="utf-8"))["features"]
    areas = [f["properties"]["area"] for f in all_feats]
    facts["patches_total"] = len(all_feats)
    facts["patch_area_median_ha"] = round(statistics.median(areas), 2)
    facts["patches_under_0_5_ha"] = sum(a < 0.5 for a in areas)
    facts["patches_geojson_hansen_overlap_gt0"] = sum(1 for f in all_feats if (f["properties"].get("hansen_overlap") or 0) > 0)
    for d, name in DISTRICTS.items():
        inside, tr = read(WORK / f"inside_{d}_10m.tif")
        inside = inside == 1
        v3 = read(WORK / f"loss_v3_{d}_10m.tif")[0] == 1
        base = read(HERE / f"loss_baseline_ndvi_{d}_10m.tif")[0] == 1
        ly = read(WORK / f"hansen_lossyear_{d}_10m.tif")[0]
        tc = read(WORK / f"hansen_treecover2000_{d}_10m.tif")[0]
        pid, pyear, feats = patch_raster(d, inside.shape, tr)
        poly = pid > 0
        notes[name] = {"v3_raster_px": int(v3.sum()), "patch_polygons_px": int(poly.sum()), "both_px": int(np.count_nonzero(v3 & poly))}
        our_year = pyear[pid]  # 0 where no patch
        df = {"v3_px_by_our_year": {int(y): int(np.count_nonzero(v3 & (our_year == y))) for y in range(2019, 2026)}}
        for tcmin, last in VARIANTS:
            hl = inside & (ly >= 19) & (ly <= last) & (tc >= tcmin)
            near = near_mask(hl)
            for mname, ours in (("v3", v3), ("baseline", base)):
                ov = ours & hl
                c = {"ours_px": int(ours.sum()), "hansen_px": int(hl.sum()), "overlap_px": int(ov.sum()),
                     "ours_near_px": int(np.count_nonzero(ours & near))}
                if mname == "v3":
                    hy = ly[ov].astype(np.int16) + 2000
                    oy = our_year[ov]
                    ok = oy > 0
                    hy, oy = hy[ok], oy[ok]
                    c.update({"year_px": int(len(hy)), "year_exact_px": int(np.sum(hy == oy)),
                              "year_window_px": int(np.sum((hy == oy) | (hy == oy - 1))),
                              "year_within1_px": int(np.sum(np.abs(hy - oy) <= 1)),
                              "patches": len(feats),
                              "patches_with_hansen": int(np.count_nonzero(np.unique(pid[ov & poly]))),
                              "patches_near_hansen": int(np.count_nonzero(np.unique(pid[poly & near]))),
                              "overlap_px_by_our_year": {int(y): int(np.count_nonzero(ov & (our_year == y))) for y in range(2019, 2026)}})
                    if tcmin == 10 and last == 24:
                        ids, cnt = np.unique(pid[ov & poly], return_counts=True)
                        top = [(int(i), int(n)) for i, n in sorted(zip(ids, cnt), key=lambda t: -t[1]) if i > 0][:3]
                        df["top_overlap_patches"] = [{"id": feats[i - 1]["properties"]["id"], "overlap_px": n,
                                                      "area_ha": feats[i - 1]["properties"]["area"],
                                                      "year": feats[i - 1]["properties"]["year"]} for i, n in top]
                        df["overlap_patches"] = [{"id": feats[i - 1]["properties"]["id"], "overlap_px": int(n),
                                                  "geojson_hansen_overlap": feats[i - 1]["properties"].get("hansen_overlap")}
                                                 for i, n in zip(ids, cnt) if i > 0]
                c["overlap_px_by_hansen_year"] = {2000 + y: int(n) for y, n in enumerate(np.bincount(ly[ov], minlength=26)) if 19 <= y <= last}
                key = (f"2019–{2000 + last}", tcmin, mname)
                p = pooled.setdefault(key, {})
                for k, v in c.items():
                    if isinstance(v, int):
                        p[k] = p.get(k, 0) + v
                rows.append({"district": name, "hansen_years": key[0], "hansen_treecover2000_min": tcmin, "our_map": mname, **c})
        for tcmin in (10, 30):
            hy = np.bincount(ly[inside & (tc >= tcmin)], minlength=26)
            ov3 = np.bincount(ly[inside & (tc >= tcmin) & v3], minlength=26)
            ovb = np.bincount(ly[inside & (tc >= tcmin) & base], minlength=26)
            for y in range(19, 26):
                by_year.append({"district": name, "hansen_treecover2000_min": tcmin, "hansen_year": 2000 + y,
                                "hansen_loss_ha": round(int(hy[y]) * HA, 2), "overlap_v3_ha": round(int(ov3[y]) * HA, 2),
                                "overlap_baseline_ha": round(int(ovb[y]) * HA, 2)})
        facts["districts"][name] = df
        del inside, v3, base, ly, tc, pid, our_year, poly
    for (years, tcmin, mname), p in pooled.items():
        rows.append({"district": "Both", "hansen_years": years, "hansen_treecover2000_min": tcmin, "our_map": mname, **p})

    def share(a, b):
        return round(a / b, 6) if b else None

    order = {"Bostanlyk": 0, "Zaamin": 1, "Both": 2}
    rows.sort(key=lambda r: (r["hansen_years"], r["hansen_treecover2000_min"], order[r["district"]], r["our_map"] != "v3"))
    cols = ["district", "hansen_years", "hansen_treecover2000_min", "hansen_loss_ha", "our_map", "our_loss_ha", "overlap_ha",
            "overlap_share_of_ours", "overlap_share_of_hansen", "ours_within_30m_of_hansen_share", "year_pixels",
            "year_exact_share", "year_ours_or_one_earlier_share", "year_within_1_share", "v3_patches_with_hansen_pixel",
            "v3_patches_within_30m"]
    out = []
    for r in rows:
        v3row = r["our_map"] == "v3"
        out.append({
            "district": r["district"], "hansen_years": r["hansen_years"], "hansen_treecover2000_min": r["hansen_treecover2000_min"],
            "hansen_loss_ha": round(r["hansen_px"] * HA, 2), "our_map": r["our_map"], "our_loss_ha": round(r["ours_px"] * HA, 2),
            "overlap_ha": round(r["overlap_px"] * HA, 2),
            "overlap_share_of_ours": share(r["overlap_px"], r["ours_px"]),
            "overlap_share_of_hansen": share(r["overlap_px"], r["hansen_px"]),
            "ours_within_30m_of_hansen_share": share(r["ours_near_px"], r["ours_px"]),
            "year_pixels": r.get("year_px") if v3row else None,
            "year_exact_share": share(r.get("year_exact_px", 0), r.get("year_px", 0)) if v3row else None,
            "year_ours_or_one_earlier_share": share(r.get("year_window_px", 0), r.get("year_px", 0)) if v3row else None,
            "year_within_1_share": share(r.get("year_within1_px", 0), r.get("year_px", 0)) if v3row else None,
            "v3_patches_with_hansen_pixel": f"{r['patches_with_hansen']}/{r['patches']}" if v3row else None,
            "v3_patches_within_30m": f"{r['patches_near_hansen']}/{r['patches']}" if v3row else None,
        })
    with open(HERE / "hansen_comparison.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        w.writerows(out)
    with open(HERE / "hansen_loss_by_year.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(by_year[0]))
        w.writeheader()
        w.writerows(by_year)
    commit = subprocess.run(["git", "-C", str(ARCHA), "log", "-1", "--format=%h", "--", "results/loss_patches.geojson"],
                            capture_output=True, text=True).stdout.strip()
    stats = json.loads((ARCHA / "results" / "stats.json").read_text(encoding="utf-8"))
    facts["v3_ha_by_year_stats"] = {r["year"]: r["loss_ha"] for r in stats["by_year"]}
    facts["baseline_ha_stats"] = stats["summary"]["loss_baseline_ha"]
    (WORK / "hansen_compare_raw.json").write_text(json.dumps({"rows": rows, "csv": out, "by_year": by_year, "notes": notes,
                                                              "facts": facts, "patches_commit": commit,
                                                              "near_offsets": len(OFFSETS)}, indent=1), encoding="utf-8")
    print(json.dumps(notes))
    print(json.dumps(facts, indent=1)[:3000])
    for r in out:
        print(r)


if __name__ == "__main__":
    main()
