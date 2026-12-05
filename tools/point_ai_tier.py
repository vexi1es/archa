"""Fix the AI evidence tier of every validation point inside the product map (v3), before people label them.

    python tools/point_ai_tier.py

Points: S7 (labels/validation_loss_v3_strata.csv, P-282..P-311), the S6 point inside v3 (P-258) and S8
(labels/validation_loss_v3_tz_strata.csv, P-312..P-341). Each point gets the patch of results/loss_patches.geojson
that contains it (on the 10 m UTM grid; a point on a patch edge goes to the nearest patch within 10 m) and that
patch's ai_tier from results/patch_ai_evidence.csv. No label is read.

Writes labels/point_ai_tier.csv: point_id, sample, cell, patch_id, dist_m, ai_change, ai_tier.
cell is the district column of the design file: Bostanlyk (outside the tuning zone), Zaamin, Bostanlyk TZ.
"""
import csv
import json
from pathlib import Path

import pyproj
from shapely.geometry import Point, shape
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[1]
TO_UTM = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True).transform
MAX_DIST_M = 10.0
SOURCES = [("validation_loss_v3_strata.csv", "S7", None), ("validation_loss_extra_strata.csv", "S6", {"P-258"}),
           ("validation_loss_v3_tz_strata.csv", "S8", None)]


def rows(path):
    with open(path, encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh))


def main():
    feats = json.loads((ROOT / "results" / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    geoms = [(f["properties"]["id"], transform(TO_UTM, shape(f["geometry"]))) for f in feats]
    ev = {r["id"]: r for r in rows(ROOT / "results" / "patch_ai_evidence.csv")}
    out = []
    for name, sample, only in SOURCES:
        for r in rows(ROOT / "labels" / name):
            if only and r["point_id"] not in only:
                continue
            pt = Point(TO_UTM(float(r["lon"]), float(r["lat"])))
            pid, dist = min(((i, g.distance(pt)) for i, g in geoms), key=lambda t: t[1])
            if dist > MAX_DIST_M:
                raise SystemExit(f"{r['point_id']}: nearest patch {pid} is {dist:.1f} m away")
            out.append({"point_id": r["point_id"], "sample": sample, "cell": r["district"], "patch_id": pid,
                        "dist_m": round(dist, 1), "ai_change": ev[pid]["change_2018_2025"], "ai_tier": ev[pid]["ai_tier"]})
    out.sort(key=lambda r: r["point_id"])
    with open(ROOT / "labels" / "point_ai_tier.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, list(out[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(out)
    for cell in sorted({r["cell"] for r in out}):
        sub = [r for r in out if r["cell"] == cell]
        print(f"{cell}: {len(sub)} points, high {sum(r['ai_tier'] == 'high' for r in sub)}, low {sum(r['ai_tier'] == 'low' for r in sub)}, "
              f"on an edge {sum(r['dist_m'] > 0 for r in sub)}")
    print("written", ROOT / "labels" / "point_ai_tier.csv", len(out), "points")


if __name__ == "__main__":
    main()
