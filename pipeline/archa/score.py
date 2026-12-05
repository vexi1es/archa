"""Accuracy scoring after the labels are committed (docs/scoring_plan.md; SPEC §10.3, §11).

    PYTHONPATH=pipeline python -m archa.cli score [--offline]

1. Map values at every sample point are read from the Earth Engine assets into labels/map_values.csv
   (--offline reuses that file).
2. Labels come from labels/labels_*.csv: the team's files and the blind AI labeller's files. One label per
   point is primary (the assigned labeller's; the AI only where no person labelled the point); the others
   are used for agreement only.
3. Estimates use Stehman (2014) stratified estimators of totals, with the strata of the design:
   - loss sample: district x stratum S1..S5, where S1 is split by the map values at the point into
     S1 ∩ v3, S1 ∩ v2 \\ v3 and S1 \\ v2 (S6 and S7 points fall into the first two);
   - map-independent sample: district x (WorldCover group x elevation band).
   'unclear' labels are left out of the estimates and counted as uncertain.
4. Intervals: stratified bootstrap (resampling inside every stratum, 1,000 replicates, seed 42).

Writes results/validation.json in the format the web app reads.
"""
import collections
import csv
import json
import random

from . import config

YES, NO = "yes", "no"
FOREST = {"11", "12"}
TREES = {"11", "12", "31"}
LOSS_MAPS = [("baseline", "base"), ("v2", "v2"), ("v3", "v3"), ("hansen", "hansen_loss")]
FOREST_MAPS = [("Stage A (NDVI ≥ 0.45)", "forest18"), ("Hansen tree cover ≥ 10 %", "hansen_tc10"),
               ("Hansen tree cover ≥ 30 %", "hansen_tc30"), ("WorldCover 2020 trees", "wc20_trees"),
               ("Dynamic World 2018 trees > 0.3", "dw18_trees")]
# assigned labellers (PLAN, team messages 5 Dec); the first label of a point is the assigned one
ASSIGNED = [("imran", 1, 51), ("asad", 52, 102), ("azamat", 103, 153),
            ("imran", 154, 186), ("asad", 187, 218), ("azamat", 219, 251)]
REPS, SEED = 1000, 42


# ---------- inputs ----------

def point_num(pid):
    return int(pid.split("-")[1]) if pid.startswith("P-") else None


def read_design():
    """{point_id: {sample, district, stratum, lon, lat, N_h}} for every validation point."""
    pts = {}
    files = [("validation_types_strata.csv", "types"), ("validation_loss_strata.csv", "loss"),
             ("validation_loss_extra_strata.csv", "loss"), ("validation_loss_v3_strata.csv", "loss")]
    for name, sample in files:
        path = config.LABELS / name
        if not path.exists():
            continue
        for r in csv.DictReader(open(path, encoding="utf-8")):
            n_h = r.get("N_h") or r.get("N_h_30m")
            pts[r["point_id"]] = {"sample": sample, "district": r["district"], "stratum": int(r["stratum"]),
                                  "lon": float(r["lon"]), "lat": float(r["lat"]), "N_h": float(n_h)}
    return pts


def read_labels():
    """All label rows by point: {point_id: [row, ...]}; each row gets 'labeler' and 'source' (person or ai)."""
    out = collections.defaultdict(list)
    for path in sorted(config.LABELS.glob("labels_*.csv")):
        ai = "claude" in path.name
        for r in csv.DictReader(open(path, encoding="utf-8-sig")):
            pid = (r.get("point_id") or "").strip()
            if not pid.startswith("P-"):
                continue  # calibration points are compared separately
            r = {k: (v or "").strip() for k, v in r.items()}
            r["labeler"] = (r.get("labeler") or path.stem.replace("labels_", "")).lower()
            r["source"] = "ai" if ai else "person"
            r["file"] = path.name
            out[pid].append(r)
    return out


def primary(pid, rows):
    """The label that counts: the assigned person's, else any person's, else the AI's."""
    n = point_num(pid)
    assigned = next((who for who, a, b in ASSIGNED if n is not None and a <= n <= b), None)
    people = [r for r in rows if r["source"] == "person"]
    for r in people:
        if assigned and assigned in r["labeler"]:
            return r
    if people:
        return people[0]
    return rows[0] if rows else None


def loss_value(row):
    v = (row.get("loss_2018_2025") or "").lower()
    return v if v in (YES, NO) else None


def class_2018(row):
    c = row.get("class_2018") or ""
    return row.get("class_2025") if c == "same" else c


# ---------- map values ----------

def sample_maps(design, path):
    """Sample every map at every point (10 m) and write labels/map_values.csv."""
    import ee

    from . import improved

    ee.Initialize(project=config.EE_PROJECT)

    def mosaic(kind, band):
        names = [n for n in ("bostanlyk", "zaamin") if ee.data.getInfo(f"{config.ASSET_ROOT}/{kind}_{n}")]
        return ee.ImageCollection([ee.Image(f"{config.ASSET_ROOT}/{kind}_{n}").select(band) for n in names]).mosaic()

    hansen = ee.Image("UMD/hansen/global_forest_change_2025_v1_13")
    tc = hansen.select("treecover2000").unmask(0)
    dw = improved.dw_2018()
    img = ee.Image.cat([
        mosaic("p0", "loss").eq(1).unmask(0).rename("base"),
        mosaic("improved", "improved").eq(1).unmask(0).rename("v2"),
        mosaic("loss_v3", "improved").eq(1).unmask(0).rename("v3"),
        mosaic("p0", "forest_2018").eq(1).unmask(0).rename("forest18"),
        hansen.select("lossyear").unmask(0).gte(19).And(tc.gte(10)).rename("hansen_loss"),
        tc.gte(10).rename("hansen_tc10"),
        tc.gte(30).rename("hansen_tc30"),
        ee.ImageCollection("ESA/WorldCover/v100").first().select("Map").eq(10).rename("wc20_trees"),
        dw.select("trees").gt(0.3).unmask(0).rename("dw18_trees"),
    ]).toInt()
    fc = ee.FeatureCollection([ee.Feature(ee.Geometry.Point([p["lon"], p["lat"]]), {"point_id": pid}) for pid, p in design.items()])
    rows = img.sampleRegions(collection=fc, scale=config.SCALE, projection=config.CRS, geometries=False).getInfo()["features"]
    bands = ["base", "v2", "v3", "forest18", "hansen_loss", "hansen_tc10", "hansen_tc30", "wc20_trees", "dw18_trees"]
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["point_id"] + bands)
        for r in sorted(rows, key=lambda r: r["properties"]["point_id"]):
            w.writerow([r["properties"]["point_id"]] + [r["properties"].get(b, 0) for b in bands])
    return path


def read_maps(path):
    return {r["point_id"]: {k: int(v) for k, v in r.items() if k != "point_id"} for r in csv.DictReader(open(path, encoding="utf-8"))}


def substratum_sizes(design, maps_at):
    """N_h of the loss strata, S1 split by the v2 and v3 maps (sizes from the S6 and S7 draws)."""
    sizes = {}
    for pid, p in design.items():
        if p["sample"] != "loss":
            continue
        sizes.setdefault((p["district"], p["stratum"]), p["N_h"])
    out = {}
    for (d, s), n in sizes.items():
        if s in (2, 3, 4, 5):
            out[(d, f"S{s}")] = n
    masks = {}
    mask_file = config.LABELS / "mask_sizes.csv"
    if mask_file.exists():  # final v2 (after the second MMU) and v3 pixel counts in the frame
        masks = {r["district"]: (float(r["v2_pixels"]), float(r["v3_pixels"])) for r in csv.DictReader(open(mask_file, encoding="utf-8"))}
    for d in {d for d, _ in sizes}:
        n1, n6, n7 = sizes.get((d, 1), 0), sizes.get((d, 6), 0), sizes.get((d, 7), 0)
        if d in masks:
            n6, n7 = masks[d]
        out[(d, "S1 v3")] = n7
        out[(d, "S1 v2 only")] = max(n6 - n7, 0)
        out[(d, "S1 rest")] = max(n1 - n6, 0)
    return out


def loss_cell(p, m):
    if p["stratum"] in (2, 3, 4, 5):
        return f"S{p['stratum']}"
    if m.get("v3"):
        return "S1 v3"
    if m.get("v2"):
        return "S1 v2 only"
    return "S1 rest"


# ---------- estimators ----------

def totals(cells, sizes, xkey, ykey):
    """Stehman totals: sum over strata of N_h times the stratum mean of x, of y and of x*y."""
    tx = ty = txy = 0.0
    for h, rows in cells.items():
        if not rows:
            continue
        n_h = sizes.get(h, 0)
        tx += n_h * sum(r[xkey] for r in rows) / len(rows)
        ty += n_h * sum(r[ykey] for r in rows) / len(rows)
        txy += n_h * sum(r[xkey] * r[ykey] for r in rows) / len(rows)
    return tx, ty, txy


def prf(cells, sizes, mkey, rkey="ref"):
    m, r, mr = totals(cells, sizes, mkey, rkey)
    p = mr / m if m else None
    rec = mr / r if r else None
    f1 = 2 * p * rec / (p + rec) if p and rec else (0.0 if p is not None and rec is not None else None)
    return p, rec, f1


def bootstrap(cells, sizes, fn, reps=REPS, seed=SEED):
    rng = random.Random(seed)
    out = []
    for _ in range(reps):
        res = {h: [rng.choice(rows) for _ in rows] for h, rows in cells.items() if rows}
        out.append(fn(res, sizes))
    return out


def ci(values):
    v = sorted(x for x in values if x is not None)
    if len(v) < 20:
        return None, None
    return v[int(0.025 * len(v))], v[min(len(v) - 1, int(0.975 * len(v)))]


def metric(value, samples, n=None, k=None, min_n=10):
    lo, hi = ci(samples)
    status = "measured" if value is not None else "not_measured"
    if n is not None and n < min_n and value is not None:
        status = "n_too_small"
    out = {"value": None if value is None else round(value, 4), "lo": None if lo is None else round(lo, 4),
           "hi": None if hi is None else round(hi, 4), "status": status}
    if n is not None:
        out["n"] = n
    if k is not None:
        out["k"] = k
    return out


def cohen_kappa(pairs):
    pairs = [(a, b) for a, b in pairs if a is not None and b is not None]
    n = len(pairs)
    if n == 0:
        return None, 0
    po = sum(a == b for a, b in pairs) / n
    ca, cb = collections.Counter(a for a, _ in pairs), collections.Counter(b for _, b in pairs)
    pe = sum(ca[c] * cb[c] for c in set(ca) | set(cb)) / n / n
    return (1.0 if pe == 1 else (po - pe) / (1 - pe)), n


# ---------- main ----------

def score(offline=False, out_path=None):
    design = read_design()
    map_path = config.LABELS / "map_values.csv"
    if not offline or not map_path.exists():
        sample_maps(design, map_path)
    maps_at = read_maps(map_path)
    labels = read_labels()
    limitations = []

    # --- loss sample ---
    sizes = substratum_sizes(design, maps_at)
    cells_all = collections.defaultdict(list)
    cells_by_d = collections.defaultdict(lambda: collections.defaultdict(list))
    counts = {name: collections.Counter() for name, _ in LOSS_MAPS}
    uncertain, n_loss_points, ai_primary = 0, 0, 0
    for pid, p in design.items():
        if p["sample"] != "loss" or pid not in labels:
            continue
        row = primary(pid, labels[pid])
        if row is None:
            continue
        m = maps_at.get(pid, {})
        ref = loss_value(row)
        n_loss_points += 1
        ai_primary += row["source"] == "ai"
        if ref is None:
            uncertain += 1
            continue
        rec = {"ref": int(ref == YES), **{key: int(m.get(key, 0)) for _, key in LOSS_MAPS}}
        h = (p["district"], loss_cell(p, m))
        cells_all[h].append(rec)
        cells_by_d[p["district"]][h].append(rec)
        for name, key in LOSS_MAPS:
            c = counts[name]
            c["correct"] += rec[key] and rec["ref"]
            c["false_alarms"] += rec[key] and not rec["ref"]
            c["misses"] += (not rec[key]) and rec["ref"]
    empty = [h for h, n in sizes.items() if n > 0 and not cells_all.get(h)]
    if empty:
        limitations.append("Strata without a decided point (their area is left out of the totals): "
                           + ", ".join(f"{d} {s}" for d, s in sorted(empty)))
    loss = []
    for name, key in LOSS_MAPS:
        p, r, f = prf(cells_all, sizes, key)
        boot = bootstrap(cells_all, sizes, lambda c, s, key=key: prf(c, s, key))
        n_map = sum(1 for rows in cells_all.values() for x in rows if x[key])
        loss.append({"version": name,
                     "precision": metric(p, [b[0] for b in boot], n=n_map, k=counts[name]["correct"]),
                     "recall": metric(r, [b[1] for b in boot], n=sum(1 for rows in cells_all.values() for x in rows if x["ref"])),
                     "f1": metric(f, [b[2] for b in boot]),
                     "counts": {**{k: int(counts[name][k]) for k in ("correct", "false_alarms", "misses")}, "uncertain": uncertain}})
    by_district = []
    for d, cells in sorted(cells_by_d.items()):
        for name, key in LOSS_MAPS:
            p, r, f = prf(cells, sizes, key)
            boot = bootstrap(cells, sizes, lambda c, s, key=key: prf(c, s, key))
            by_district.append({"district": d, "version": name, "precision": metric(p, [b[0] for b in boot]),
                                "recall": metric(r, [b[1] for b in boot]), "f1": metric(f, [b[2] for b in boot])})
    if ai_primary:
        limitations.append(f"{ai_primary} of {n_loss_points} loss-sample labels come from the blind AI labeller "
                           "(strata S6 and S7, Esri Wayback imagery); see the agreement with people below.")

    # --- map-independent sample: forest mask 2018 ---
    fcells = collections.defaultdict(list)
    fsizes, juniper = {}, collections.defaultdict(list)
    for pid, p in design.items():
        if p["sample"] != "types" or pid not in labels:
            continue
        row = primary(pid, labels[pid])
        c18 = class_2018(row) if row else None
        if not c18 or c18 == "unclear":
            continue
        m = maps_at.get(pid, {})
        h = (p["district"], p["stratum"])
        fsizes[h] = p["N_h"]
        rec = {"ref": int(c18 in FOREST), **{key: int(m.get(key, 0)) for _, key in FOREST_MAPS}}
        fcells[h].append(rec)
        if c18 == "11":
            juniper[p["district"]].append((h, rec))
    forest = []
    for name, key in FOREST_MAPS:
        ua, pa, f = prf(fcells, fsizes, key)
        boot = bootstrap(fcells, fsizes, lambda c, s, key=key: prf(c, s, key))
        forest.append({"product": name, "ua": metric(ua, [b[0] for b in boot]), "pa": metric(pa, [b[1] for b in boot]),
                       "f1": metric(f, [b[2] for b in boot])})
    sparse = []
    for name, key in FOREST_MAPS:
        pts = [rec for recs in juniper.values() for _, rec in recs]
        jc = collections.defaultdict(list)
        for recs in juniper.values():
            for h, rec in recs:
                jc[h].append({"miss": int(not rec[key]), "one": 1})
        t_one, t_miss, _ = totals(jc, fsizes, "one", "miss")
        share = t_miss / t_one if t_one else None
        boot = bootstrap(jc, fsizes, lambda c, s: (lambda a: a[1] / a[0] if a[0] else None)(totals(c, s, "one", "miss")))
        sparse.append({"product": name, "missed_share": metric(share, boot, n=len(pts), k=sum(1 for r in pts if not r[key]), min_n=15)})

    # --- agreement ---
    pairs_people, pairs_ai = [], []
    for pid, rows in labels.items():
        people = [r for r in rows if r["source"] == "person"]
        ai = [r for r in rows if r["source"] == "ai"]
        if len(people) >= 2:
            pairs_people.append((loss_value(people[0]) or "unclear", loss_value(people[1]) or "unclear"))
        if people and ai:
            pairs_ai.append((loss_value(people[0]) or "unclear", loss_value(ai[0]) or "unclear"))
    kp, np_ = cohen_kappa(pairs_people)
    ka, na = cohen_kappa(pairs_ai)
    agreement = {"people_kappa_loss": None if kp is None else round(kp, 3), "people_pairs": np_,
                 "ai_vs_people_kappa_loss": None if ka is None else round(ka, 3), "ai_vs_people_pairs": na,
                 "ai_vs_people_raw_agreement": round(sum(a == b for a, b in pairs_ai) / na, 3) if na else None}

    out = {"loss": loss, "loss_by_district": by_district, "forest_mask": forest, "sparse_canopy": sparse,
           "agreement": agreement, "n_points": n_loss_points + sum(len(v) for v in fcells.values()),
           "labels_csv": "labels/labels_*.csv", "limitations": limitations,
           "command": "PYTHONPATH=pipeline python -m archa.cli score",
           "sizes": {f"{d} {s}": n for (d, s), n in sorted(sizes.items())}}
    path = out_path or config.ROOT / "results" / "validation.json"
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    return out
