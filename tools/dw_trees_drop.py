"""Dynamic World cross-check per patch: drop of the mean "trees" probability, summer 2018 -> summer 2025.

    PYTHONPATH=pipeline python tools/dw_trees_drop.py

A second learned model, not independent of v3 (its July–August 2018 P(trees) is one of v3's tree priors): GOOGLE/DYNAMICWORLD/V1 (CC-BY 4.0, Google and the World Resources Institute),
named by the organizers as a cross-check. Display only: it is not part of the AI evidence tier rule and never changes
the map. For each summer (1 July .. 31 August, config.SUMMER) the per-pixel mean of the band "trees" over all
Dynamic World images; per patch the mean over its 10 m pixels (EPSG:32642);
    dw_trees_drop = P(trees) summer 2018 - P(trees) summer 2025   (positive = tree probability fell).
A patch "shows a drop" when dw_trees_drop >= 0.10 (ten percentage points), a threshold fixed before the values
were computed; the count with any drop (> 0) is given too.

Adds the columns dw_trees_2018, dw_trees_2025, dw_trees_drop to results/patch_ai_evidence.csv (other columns kept)
and writes results/dw_crosscheck.json (summary). Then run tools/add_ai_evidence.py to copy dw_trees_drop into the
products.
"""
import csv
import datetime
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

DATASET = "GOOGLE/DYNAMICWORLD/V1"
THRESHOLD = 0.10
EV = ROOT / "results" / "patch_ai_evidence.csv"
OUT = ROOT / "results" / "dw_crosscheck.json"


def main():
    import ee

    from archa import config

    ee.Initialize(project=config.EE_PROJECT)
    col = ee.ImageCollection(DATASET).select("trees")

    def summer(y):
        return col.filterDate(f"{y}-{config.SUMMER[0]}", f"{y}-{config.SUMMER[1]}")

    img = ee.Image.cat(summer(2018).mean().rename("t18"), summer(2025).mean().rename("t25"))
    feats = json.loads((ROOT / "results" / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    fc = ee.FeatureCollection([ee.Feature(ee.Geometry(f["geometry"]), {"id": f["properties"]["id"]}) for f in feats])
    n_img = {y: summer(y).filterBounds(fc.geometry().bounds()).size().getInfo() for y in (2018, 2025)}  # over the patches' box
    got = img.reduceRegions(collection=fc, reducer=ee.Reducer.mean(), crs=config.CRS, scale=config.SCALE, tileScale=4).getInfo()
    val = {f["properties"]["id"]: f["properties"] for f in got["features"]}

    with open(EV, encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    fields = list(rows[0])
    for c in ("dw_trees_2018", "dw_trees_2025", "dw_trees_drop"):
        if c not in fields:
            fields.append(c)
    missing = []
    for r in rows:
        v = val.get(r["id"], {})
        t18, t25 = v.get("t18"), v.get("t25")
        if t18 is None or t25 is None:
            missing.append(r["id"])
            r.update(dw_trees_2018="", dw_trees_2025="", dw_trees_drop="")
            continue
        r.update(dw_trees_2018=round(t18, 4), dw_trees_2025=round(t25, 4), dw_trees_drop=round(t18 - t25, 4))
    with open(EV, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fields, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)

    ok = [r for r in rows if r["dw_trees_drop"] != ""]
    drop = [r for r in ok if float(r["dw_trees_drop"]) >= THRESHOLD]
    anyd = [r for r in ok if float(r["dw_trees_drop"]) > 0]
    ha = lambda rs: round(sum(float(r["area"]) for r in rs), 2)
    by_tier = {t: {"patches": sum(r["ai_tier"] == t for r in drop), "of": sum(r["ai_tier"] == t for r in ok)} for t in ("high", "low")}
    by_d = {d: {"patches": sum(r["district"] == d for r in drop), "area_ha": ha([r for r in drop if r["district"] == d]),
                "of": sum(r["district"] == d for r in ok)} for d in ("Bostanlyk", "Zaamin")}
    drops = sorted(float(r["dw_trees_drop"]) for r in ok)
    summary = [
        f"Dynamic World cross-check (a separate model, but not independent of v3: its 2018 P(trees) ≥ 0.5 is one of v3's three alternative tree priors; display only): mean P(trees) fell by at least {THRESHOLD:.2f} "
        f"(ten percentage points) between summer 2018 and summer 2025 in {len(drop)} of {len(ok)} patches, {ha(drop)} of {ha(ok)} ha.",
        f"Any fall (> 0): {len(anyd)} patches, {ha(anyd)} ha; median fall {drops[len(drops) // 2]:.3f}. "
        f"Bostanlyk {by_d['Bostanlyk']['patches']} of {by_d['Bostanlyk']['of']}, Zaamin {by_d['Zaamin']['patches']} of {by_d['Zaamin']['of']}.",
        "Agreement between models is not accuracy: Dynamic World is also learned from Sentinel-2; accuracy comes from people's labels.",
    ]
    out = {"dataset": DATASET, "licence": "CC-BY 4.0 (Dynamic World V1, Google and the World Resources Institute)",
           "computed": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5))).isoformat(timespec="minutes"),
           "summer": f"{config.SUMMER[0]}..{config.SUMMER[1]} (end exclusive)", "images": n_img,
           "score": "dw_trees_drop = mean P(trees) summer 2018 - mean P(trees) summer 2025, patch mean of 10 m pixels",
           "threshold": THRESHOLD, "patches": len(ok), "area_ha": ha(ok),
           "drop": {"patches": len(drop), "area_ha": ha(drop)}, "any_drop": {"patches": len(anyd), "area_ha": ha(anyd)},
           "drop_by_district": by_d, "drop_by_ai_tier": by_tier, "missing": missing, "summary": summary,
           "uses_labels": False, "part_of_tier_rule": False, "command": "PYTHONPATH=pipeline python tools/dw_trees_drop.py"}
    OUT.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print("images per summer", n_img, "missing", missing)
    print("\n".join(summary))
    print("by AI tier:", by_tier)


if __name__ == "__main__":
    main()
