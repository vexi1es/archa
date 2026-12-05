"""AI evidence per patch: change of the AlphaEarth satellite embedding 2018 -> 2025 (Earth Engine, interactive calls only).

    PYTHONPATH=pipeline python tools/embedding_change.py            # writes the three files below
    PYTHONPATH=pipeline python tools/embedding_change.py --check    # recomputes and only compares with the files

Dataset: GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL (AlphaEarth Foundations, Google and Google DeepMind, CC-BY 4.0),
64 bands A00..A63, unit-length vectors, one image per year. For two years a and b, per 10 m pixel (EPSG:32642):
    cos = sum over the 64 bands of a * b,   change = 1 - cos.

Per patch of results/loss_patches.geojson: the mean of the per-pixel cos over the patch (reduceRegions, 10 m),
change_2018_2025 = 1 - mean cos(2018, 2025); change_2017_2018 = 1 - mean cos(2017, 2018), a no-change reference
at the same place.

Threshold, per district, with no label: the 99th percentile (linear interpolation) of change 2018 -> 2025 in a
control set of stable-forest pixels: 4,000 random points per district (ee.FeatureCollection.randomPoints over the
forest_2018 footprint of the P0 asset, seed 7), kept where forest_2018 = 1 and baseline loss = 0, the first 150
per district. Rule (pre-registered in docs/scoring_plan.md, amendment 17):
    ai_tier = "high" if change_2018_2025 > threshold of the patch's district, else "low".
The tier never changes the map and removes no patch.

Writes
    results/patch_ai_evidence.csv      id, district, area, change_2018_2025, change_2017_2018, threshold, ai_tier
    results/ai_evidence_reference.json control distribution per district, n, seed, dataset id, date, rule
    results/ai_control_pixels.csv      the 300 control pixels (lon, lat, cos values)
"""
import csv
import datetime
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

DATASET = "GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL"
BANDS = [f"A{i:02d}" for i in range(64)]
YEAR_A, YEAR_B, YEAR_REF = 2018, 2025, 2017
N_RANDOM, SEED, N_KEEP = 4000, 7, 150
PERCENTILE = 0.99
DISTRICTS = {"Bostanlyk": "bostanlyk", "Zaamin": "zaamin"}
OUT_CSV = ROOT / "results" / "patch_ai_evidence.csv"
OUT_REF = ROOT / "results" / "ai_evidence_reference.json"
OUT_CTL = ROOT / "results" / "ai_control_pixels.csv"
FIELDS = ["id", "district", "area", "change_2018_2025", "change_2017_2018", "threshold", "ai_tier"]


def quantile(values, p):
    """Linear interpolation between order statistics (numpy's default; the same as the research script)."""
    v = sorted(values)
    k = (len(v) - 1) * p
    lo = int(k)
    return v[lo] + (v[min(lo + 1, len(v) - 1)] - v[lo]) * (k - lo)


def tier(change, threshold):
    return "high" if change > threshold else "low"


def compute():
    import ee

    from archa import config

    ee.Initialize(project=config.EE_PROJECT)
    col = ee.ImageCollection(DATASET)

    def year(y):
        return col.filterDate(f"{y}-01-01", f"{y + 1}-01-01").mosaic().select(BANDS)

    def cos(a, b):
        return year(a).multiply(year(b)).reduce(ee.Reducer.sum())

    stack = ee.Image.cat(cos(YEAR_A, YEAR_B).rename("cos_18_25"), cos(YEAR_REF, YEAR_A).rename("cos_17_18"))
    years = col.aggregate_array("system:time_start").map(lambda t: ee.Date(t).get("year")).distinct().sort().getInfo()

    # patches
    feats = json.loads((ROOT / "results" / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    fc = ee.FeatureCollection([ee.Feature(ee.Geometry(f["geometry"]), {"id": f["properties"]["id"]}) for f in feats])
    red = ee.Reducer.mean().combine(ee.Reducer.count(), sharedInputs=True)
    got = stack.reduceRegions(collection=fc, reducer=red, crs=config.CRS, scale=config.SCALE, tileScale=4).getInfo()
    by_id = {f["properties"]["id"]: f["properties"] for f in got["features"]}

    # control: stable forest 2018 outside the baseline loss mask
    control = []
    for name, asset in DISTRICTS.items():
        p0 = ee.Image(f"{config.ASSET_ROOT}/p0_{asset}")
        pts = ee.FeatureCollection.randomPoints(p0.select("forest_2018").geometry(), N_RANDOM, SEED)
        smp = stack.addBands(p0.select(["forest_2018", "loss"])).reduceRegions(
            collection=pts, reducer=ee.Reducer.first(), crs=config.CRS, scale=config.SCALE, tileScale=4)
        smp = (smp.filter(ee.Filter.eq("forest_2018", 1)).filter(ee.Filter.eq("loss", 0))
               .filter(ee.Filter.notNull(["cos_18_25"])).limit(N_KEEP))
        for f in smp.getInfo()["features"]:
            p = f["properties"]
            control.append({"district": name, "lon": f["geometry"]["coordinates"][0], "lat": f["geometry"]["coordinates"][1],
                            "cos_18_25": p.get("cos_18_25"), "cos_17_18": p.get("cos_17_18")})
    return feats, by_id, control, years


def build(feats, by_id, control):
    ref = {}
    for name in DISTRICTS:
        c = [1 - r["cos_18_25"] for r in control if r["district"] == name]
        ref[name] = {"n": len(c), "threshold_p99": quantile(c, PERCENTILE),
                     "percentiles_change_2018_2025": {f"p{int(q * 100)}": round(quantile(c, q), 6)
                                                      for q in (0.05, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99)},
                     "max": round(max(c), 6)}
    rows = []
    for f in feats:
        p = f["properties"]
        e = by_id.get(p["id"], {})
        c1, c0 = e.get("cos_18_25_mean"), e.get("cos_17_18_mean")
        if c1 is None:
            raise RuntimeError(f"no embedding value for patch {p['id']}")
        thr = ref[p["district"]]["threshold_p99"]
        rows.append({"id": p["id"], "district": p["district"], "area": p["area"],
                     "change_2018_2025": round(1 - c1, 6), "change_2017_2018": None if c0 is None else round(1 - c0, 6),
                     "threshold": round(thr, 6), "ai_tier": tier(1 - c1, thr), "n_px": e.get("cos_18_25_count")})
    return rows, ref


def main():
    check = "--check" in sys.argv
    feats, by_id, control, years = compute()
    rows, ref = build(feats, by_id, control)
    high = [r for r in rows if r["ai_tier"] == "high"]
    print(f"years in {DATASET}: {years}")
    for d, v in ref.items():
        print(f"{d}: control n {v['n']}, p99 threshold {v['threshold_p99']:.4f}, median {v['percentiles_change_2018_2025']['p50']:.4f}")
    print(f"high tier: {len(high)} patches, {sum(r['area'] for r in high):.2f} ha of {len(rows)} / {sum(r['area'] for r in rows):.2f} ha; "
          + ", ".join(f"{d} {sum(r['district'] == d for r in high)}" for d in DISTRICTS))
    if check:
        old = {r["id"]: r for r in csv.DictReader(open(OUT_CSV, encoding="utf-8"))}
        diff = [r["id"] for r in rows if old.get(r["id"], {}).get("ai_tier") != r["ai_tier"]]
        print("tier differences against", OUT_CSV.name, ":", diff or "none")
        return
    with open(OUT_CSV, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, FIELDS, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    with open(OUT_CTL, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, ["district", "lon", "lat", "cos_18_25", "cos_17_18"], lineterminator="\n")
        w.writeheader()
        w.writerows(control)
    out = {
        "dataset": DATASET,
        "dataset_years_served": years,
        "licence": "CC-BY 4.0; The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind.",
        "citation": "Brown, C. F. et al. (2025), AlphaEarth Foundations, arXiv:2507.22291",
        "computed": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5))).isoformat(timespec="minutes"),
        "score": f"change = 1 - cos(embedding {YEAR_A}, embedding {YEAR_B}); patch value = 1 - mean per-pixel cos, 10 m, EPSG:32642",
        "control": {"what": "stable forest pixels: forest_2018 = 1 and baseline loss = 0 in the P0 asset of the district",
                    "random_points_per_district": N_RANDOM, "seed": SEED, "kept_per_district": N_KEEP,
                    "sampler": "ee.FeatureCollection.randomPoints(forest_2018 footprint, 4000, 7), filter, limit(150)"},
        "rule": "ai_tier = high if change_2018_2025 of the patch > 99th percentile (linear interpolation) of the control change of its district",
        "districts": ref,
        "high_tier": {"patches": len(high), "area_ha": round(sum(r["area"] for r in high), 2),
                      "by_district": {d: sum(r["district"] == d for r in high) for d in DISTRICTS}},
        "patches": {"n": len(rows), "area_ha": round(sum(r["area"] for r in rows), 2)},
        "uses_labels": False,
        "command": "PYTHONPATH=pipeline python tools/embedding_change.py",
    }
    OUT_REF.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print("written", OUT_CSV, OUT_REF, OUT_CTL)


if __name__ == "__main__":
    main()
