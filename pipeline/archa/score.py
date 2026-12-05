"""Accuracy scoring after the labels are committed (docs/scoring_plan.md; SPEC §10.3, §11).

    PYTHONPATH=pipeline python -m archa.cli score            # uses the frozen labels/map_values.csv
    PYTHONPATH=pipeline python -m archa.cli score --resample # re-reads map values from Earth Engine first

1. Map values at every sample point come from labels/map_values.csv, which is frozen with the labels.
2. Labels come from labels/labels_*.csv (the team's files and the blind AI labeller's files) and from
   labels/incoming/*.csv for the calibration points. Each point has one primary label: the assigned
   person's, else any person's. An AI label is primary only in strata S6 and S7, which only the AI
   labelled; elsewhere AI labels are used for agreement only.
3. Estimates use Stehman (2014) stratified estimators of totals over the design strata:
   - loss sample: district x S1..S5, where S1 is split by the map values at the point into
     "S1 v3", "S1 v2 only" and "S1 rest" (S6 and S7 points fall into the first two);
   - map-independent sample: district x (WorldCover group x elevation band).
   'unclear' labels are left out of the estimates and counted as uncertain.
4. Intervals: stratified bootstrap (inside every stratum, 1,000 replicates, seed 42). When all the weight of
   a share sits in one stratum, the share is a plain proportion and gets a Wilson interval instead.

Writes results/validation.json in the format the web app reads.
"""
import collections
import csv
import hashlib
import io
import itertools
import json
import math
import random

from . import config

YES, NO, UNCLEAR = "yes", "no", "unclear"
FOREST = {"11", "12"}
CODES = {"11", "12", "21", "31", "32", "41", "42", "51", "52", "53"}
LOSS_MAPS = [("baseline", "base"), ("v2", "v2"), ("v3", "v3"), ("hansen", "hansen_loss")]
FOREST_MAPS = [("Stage A (NDVI ≥ 0.45)", "forest18"), ("Hansen tree cover ≥ 10 %", "hansen_tc10"),
               ("Hansen tree cover ≥ 30 %", "hansen_tc30"), ("WorldCover 2020 trees", "wc20_trees"),
               ("Dynamic World 2018 trees > 0.3", "dw18_trees")]
MAP_BANDS = ["base", "v2", "v3", "forest18", "hansen_loss", "hansen_tc10", "hansen_tc30", "wc20_trees", "dw18_trees"]
# assigned labellers (team messages of 5 Dec); their label of a point is the primary one
ASSIGNED = [("imran", 1, 51), ("asad", 52, 102), ("azamat", 103, 153),
            ("imran", 154, 186), ("asad", 187, 218), ("azamat", 219, 251)]
AI_STRATA = {6, 7}
REPS, SEED = 1000, 42
YES_WORDS = {"yes", "y", "да", "ha", "1", "true"}
NO_WORDS = {"no", "n", "нет", "yo'q", "yoq", "0", "false"}
UNCLEAR_WORDS = {"unclear", "?", "неясно", "noaniq", ""}


# ---------- reading ----------

def read_table(path):
    """Rows of a CSV saved by any of our tools or by Excel: UTF-8 or cp1251, ',' or ';', stray extra fields."""
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1251")
    header = text.splitlines()[0] if text.strip() else ""
    delim = ";" if header.count(";") > header.count(",") else ","
    reader = csv.DictReader(io.StringIO(text), delimiter=delim, restkey="_extra")
    reader.fieldnames = [(f or "").strip().lower() for f in reader.fieldnames or []]
    rows = []
    for r in reader:
        r.pop("_extra", None)
        rows.append({k: (v if isinstance(v, str) else "").strip() for k, v in r.items() if k})
    return rows


def norm_code(v):
    s = (v or "").strip().lower()
    try:
        f = float(s)
        if f == int(f):
            return str(int(f))
    except ValueError:
        pass
    return s


def norm_loss(v):
    s = (v or "").strip().lower()
    if s in YES_WORDS:
        return YES
    if s in NO_WORDS:
        return NO
    return UNCLEAR


def point_num(pid):
    try:
        return int(pid.split("-")[1]) if pid.startswith("P-") else None
    except (IndexError, ValueError):
        return None


def read_design():
    """{point_id: {sample, district, stratum, lon, lat, N_h}} for every validation point."""
    pts = {}
    files = [("validation_types_strata.csv", "types"), ("validation_loss_strata.csv", "loss"),
             ("validation_loss_extra_strata.csv", "loss"), ("validation_loss_v3_strata.csv", "loss")]
    for name, sample in files:
        path = config.LABELS / name
        if not path.exists():
            continue
        for r in read_table(path):
            n_h = r.get("n_h") or r.get("n_h_30m")
            pts[r["point_id"].upper()] = {"sample": sample, "district": r["district"], "stratum": int(r["stratum"]),
                                          "lon": float(r["lon"]), "lat": float(r["lat"]), "N_h": float(n_h)}
    return pts


def read_labels(notes):
    """({P- point: [rows]}, {CAL- point: [rows]}); one row per labeller and point (the last one wins)."""
    by_point = collections.defaultdict(dict)
    paths = sorted(config.LABELS.glob("labels_*.csv")) + sorted((config.LABELS / "incoming").glob("*.csv"))
    for path in paths:
        ai = "claude" in path.name
        n_rows = 0
        for r in read_table(path):
            pid = r.get("point_id", "").upper()
            if not (pid.startswith("P-") or pid.startswith("CAL-")):
                continue
            n_rows += 1
            who = (r.get("labeler") or path.stem.replace("labels_", "")).strip().lower()
            row = {**r, "labeler": who, "source": "ai" if ai else "person", "file": path.name,
                   "loss": norm_loss(r.get("loss_2018_2025")),
                   "class_2025": norm_code(r.get("class_2025")), "class_2018": norm_code(r.get("class_2018"))}
            if row["class_2018"] == "same":
                row["class_2018"] = row["class_2025"]
            by_point[pid][(who, row["source"])] = row
        if n_rows == 0:
            notes.append(f"{path.name}: no point rows were read")
    p_labels = {k: list(v.values()) for k, v in by_point.items() if k.startswith("P-")}
    cal_labels = {k: list(v.values()) for k, v in by_point.items() if k.startswith("CAL-")}
    return p_labels, cal_labels


def assigned_to(pid):
    n = point_num(pid)
    return next((who for who, a, b in ASSIGNED if n is not None and a <= n <= b), None)


def primary(pid, rows, stratum=None):
    """The label that counts: the assigned person's, else any person's; the AI's only in S6 and S7."""
    who = assigned_to(pid)
    people = [r for r in rows if r["source"] == "person"]
    for r in people:
        if who and who in r["labeler"]:
            return r
    if people:
        return people[0]
    if stratum in AI_STRATA:
        return next((r for r in rows if r["source"] == "ai"), None)
    return None


# ---------- map values ----------

def sample_maps(design, path):
    """Sample every map at every point (10 m) and write labels/map_values.csv."""
    import ee

    from . import improved

    ee.Initialize(project=config.EE_PROJECT)

    def mosaic(kind, band):
        names = [n for n in ("bostanlyk", "zaamin") if ee.data.getInfo(f"{config.ASSET_ROOT}/{kind}_{n}")]
        if not names:
            raise RuntimeError(f"no {kind} assets")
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
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["point_id"] + MAP_BANDS)
        for r in sorted(rows, key=lambda r: r["properties"]["point_id"]):
            w.writerow([r["properties"]["point_id"]] + [r["properties"].get(b, 0) for b in MAP_BANDS])
    return path


def read_maps(path):
    return {r["point_id"].upper(): {k: int(float(v)) for k, v in r.items() if k != "point_id"} for r in read_table(path)}


def substratum_sizes(design, maps_at=None):
    """N_h of the loss strata, S1 split by the final v2 and v3 maps (labels/mask_sizes.csv) or the S6/S7 draws."""
    sizes = {}
    for pid, p in design.items():
        if p["sample"] != "loss":
            continue
        sizes.setdefault((p["district"], p["stratum"]), p["N_h"])
    masks = {}
    mask_file = config.LABELS / "mask_sizes.csv"
    if mask_file.exists():
        masks = {r["district"]: (float(r["v2_pixels"]), float(r["v3_pixels"])) for r in read_table(mask_file)}
    out = {}
    for (d, s), n in sizes.items():
        if s in (2, 3, 4, 5):
            out[(d, f"S{s}")] = n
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
    """Stehman totals: sum over strata of N_h times the stratum means of x, y and x*y."""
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


def wilson(k, n, z=1.96):
    if not n:
        return None, None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def percentile_ci(values):
    v = sorted(x for x in values if x is not None)
    if len(v) < 0.95 * max(len(values), 1) or len(v) < 20:
        return None, None
    return v[int(0.025 * len(v))], v[min(len(v) - 1, int(0.975 * len(v)))]


def single_cell(cells, sizes, key):
    """The one stratum holding all the estimated weight of key (x mean > 0), or None if there are several."""
    held = [h for h, rows in cells.items() if rows and sizes.get(h, 0) * sum(r[key] for r in rows) > 0]
    return held[0] if len(held) == 1 else None


def metric(value, samples, k=None, n=None, min_n=10, wilson_kn=None):
    """A reported number with its interval, k of n, and status (measured / n_too_small / not_measured)."""
    lo, hi = percentile_ci(samples) if samples is not None else (None, None)
    if wilson_kn is not None or (value is not None and lo is not None and lo == hi and n is not None and n < 30):
        wk, wn = wilson_kn if wilson_kn is not None else (k, n)
        lo, hi = wilson(wk, wn)
    status = "not_measured" if value is None else ("n_too_small" if n is not None and n < min_n else "measured")
    out = {"value": None if value is None else round(value, 4), "lo": None if lo is None else round(lo, 4),
           "hi": None if hi is None else round(hi, 4), "status": status}
    if k is not None:
        out["k"] = int(k)
    if n is not None:
        out["n"] = int(n)
    return out


def map_metrics(cells, sizes, key, rkey="ref"):
    """Precision (UA), recall (PA) and F1 of one map with k, n, raw counts and intervals."""
    rows = [x for rs in cells.values() for x in rs]
    n_map = sum(x[key] for x in rows)
    n_ref = sum(x[rkey] for x in rows)
    k = sum(x[key] * x[rkey] for x in rows)
    p, r, f = prf(cells, sizes, key, rkey)
    boot = bootstrap(cells, sizes, lambda c, s: prf(c, s, key, rkey))
    pc = single_cell(cells, sizes, key)
    rc = single_cell(cells, sizes, rkey)
    p_w = (sum(x[key] * x[rkey] for x in cells[pc]), sum(x[key] for x in cells[pc])) if pc else None
    r_w = (sum(x[key] * x[rkey] for x in cells[rc]), sum(x[rkey] for x in cells[rc])) if rc else None
    counts = {"correct": int(k), "false_alarms": int(n_map - k), "misses": int(n_ref - k)}
    return (metric(p, [b[0] for b in boot], k=k, n=n_map, wilson_kn=p_w),
            metric(r, [b[1] for b in boot], k=k, n=n_ref, wilson_kn=r_w),
            metric(f, [b[2] for b in boot], n=min(n_map, n_ref)), counts)


def cohen_kappa(pairs):
    pairs = [(a, b) for a, b in pairs if a is not None and b is not None]
    n = len(pairs)
    if n == 0:
        return None, None, 0
    po = sum(a == b for a, b in pairs) / n
    ca, cb = collections.Counter(a for a, _ in pairs), collections.Counter(b for _, b in pairs)
    pe = sum(ca[c] * cb[c] for c in set(ca) | set(cb)) / n / n
    kappa = None if pe >= 1 else (po - pe) / (1 - pe)
    return kappa, po, n


def agreement(pairs):
    k, po, n = cohen_kappa(pairs)
    return {"kappa": None if k is None else round(k, 3), "raw": None if po is None else round(po, 3), "n": n}


# ---------- year and cause ----------

def label_years(text):
    s = (text or "").replace("–", "-").replace(" ", "")
    parts = [p for p in s.split("-") if p.isdigit() and len(p) == 4]
    if not parts:
        return None
    ys = [int(p) for p in parts]
    return min(ys), max(ys)


def patch_lookup():
    """A function point -> properties of the product patch that contains it (results/loss_patches.geojson)."""
    path = config.ROOT / "results" / "loss_patches.geojson"
    if not path.exists():
        return lambda lon, lat: None
    from shapely.geometry import Point, shape
    from shapely.strtree import STRtree

    feats = json.loads(path.read_text(encoding="utf-8"))["features"]
    geoms = [shape(f["geometry"]) for f in feats]
    tree = STRtree(geoms)

    def find(lon, lat):
        pt = Point(lon, lat)
        for i in tree.query(pt):
            if geoms[i].buffer(0.00005).contains(pt):  # about 5 m tolerance for the 10 m pixel outline
                return feats[i]["properties"]
        return None

    return find


def patch_cause(props):
    if props.get("cause_detail") == "construction":
        return "construction"
    return {"logging": "logging", "fire": "fire", "natural_degradation": "degradation"}.get(props.get("presumed_cause"))


# ---------- main ----------

def score(resample=False, out_path=None):
    notes = []
    design = read_design()
    map_path = config.LABELS / "map_values.csv"
    if resample or not map_path.exists():
        sample_maps(design, map_path)
    maps_at = read_maps(map_path)
    map_hash = hashlib.sha256(map_path.read_bytes()).hexdigest()[:16]
    labels, cal = read_labels(notes)

    missing_maps = sorted(p for p in design if p not in maps_at)
    if missing_maps:
        notes.append(f"{len(missing_maps)} design points have no map values and are left out: {', '.join(missing_maps[:8])}")
    unknown = sorted(p for p in labels if p not in design)
    if unknown:
        notes.append(f"{len(unknown)} labelled ids are not in the design: {', '.join(unknown[:8])}")
    missing_by = collections.defaultdict(list)
    for pid, p in design.items():
        if p["stratum"] in AI_STRATA and p["sample"] == "loss":
            continue
        if not any(r["source"] == "person" for r in labels.get(pid, [])):
            missing_by[assigned_to(pid) or "unassigned"].append(pid)
    for who, pids in sorted(missing_by.items()):
        notes.append(f"No person label yet for {len(pids)} points assigned to {who} ({pids[0]}…{pids[-1]})")

    # --- loss sample ---
    sizes = substratum_sizes(design)
    cells_all = collections.defaultdict(list)
    cells_by_d = collections.defaultdict(lambda: collections.defaultdict(list))
    uncertain = collections.Counter()
    source = collections.Counter()
    s7 = collections.Counter()
    find_patch = patch_lookup()
    year_rows, cause_rows = [], []
    for pid, p in design.items():
        if p["sample"] != "loss" or pid not in maps_at:
            continue
        row = primary(pid, labels.get(pid, []), p["stratum"])
        if row is None:
            continue
        if p["stratum"] == 7:
            s7[row["source"]] += 1
        if row["loss"] == UNCLEAR:
            uncertain[p["district"]] += 1
            continue
        source[row["source"]] += 1
        m = maps_at[pid]
        rec = {"ref": int(row["loss"] == YES), **{key: int(m.get(key, 0)) for _, key in LOSS_MAPS}}
        h = (p["district"], loss_cell(p, m))
        cells_all[h].append(rec)
        cells_by_d[p["district"]][h].append(rec)
        if row["loss"] == YES:
            props = find_patch(p["lon"], p["lat"])
            if props:
                ly = label_years(row.get("loss_year"))
                if ly:
                    y = int(props["year"])
                    year_rows.append(int(ly[0] <= y and ly[1] >= y - 1))  # window: summer t*-1 .. summer t*
                lc = (row.get("loss_cause") or "").lower()
                if lc and lc != UNCLEAR:
                    cause_rows.append(int(lc == patch_cause(props)))
    empty = [h for h, n in sizes.items() if n > 0 and not cells_all.get(h)]
    if empty:
        notes.append("Strata with no decided point (their area is left out of the totals): "
                     + ", ".join(f"{d} {s}" for d, s in sorted(empty)))
    loss, by_district = [], []
    for name, key in LOSS_MAPS:
        pm, rm, fm, counts = map_metrics(cells_all, sizes, key)
        loss.append({"version": name, "precision": pm, "recall": rm, "f1": fm,
                     "counts": {**counts, "uncertain": int(sum(uncertain.values()))}})
        for d, cells in sorted(cells_by_d.items()):
            pd, rd, fd, cd = map_metrics(cells, sizes, key)
            by_district.append({"district": d, "version": name, "precision": pd, "recall": rd, "f1": fd,
                                "counts": {**cd, "uncertain": int(uncertain[d])}})
    label_source = {"person": int(source["person"]), "ai": int(source["ai"])}
    if source["ai"]:
        notes.append(f"{source['ai']} of {sum(source.values())} decided loss-sample labels come from the blind AI labeller "
                     "(strata S6 and S7 only, Esri Wayback imagery); its agreement with people is reported under agreement.")

    # --- map-independent sample: forest mask 2018 and sparse juniper ---
    fcells = collections.defaultdict(list)
    fsizes = {}
    f_uncertain = 0
    juniper_cover = collections.Counter()
    for pid, p in design.items():
        if p["sample"] != "types":
            continue
        fsizes[(p["district"], p["stratum"])] = p["N_h"]
        row = primary(pid, labels.get(pid, []))
        if row is None or pid not in maps_at:
            continue
        c18 = row["class_2018"]
        if c18 not in CODES:
            f_uncertain += 1
            continue
        m = maps_at[pid]
        rec = {"ref": int(c18 in FOREST), "jun": int(c18 == "11"), **{key: int(m.get(key, 0)) for _, key in FOREST_MAPS}}
        fcells[(p["district"], p["stratum"])].append(rec)
        if c18 == "11":
            juniper_cover[(p["district"], row.get("crown_cover") or "?")] += 1
    f_empty = [h for h, n in fsizes.items() if n > 0 and not fcells.get(h)]
    if f_empty and fcells:
        notes.append(f"Map-independent strata with no decided point: {len(f_empty)} of {len(fsizes)}")
    forest = []
    for name, key in FOREST_MAPS:
        ua, pa, f1, counts = map_metrics(fcells, fsizes, key)
        forest.append({"product": name, "ua": ua, "pa": pa, "f1": f1, "counts": {**counts, "uncertain": f_uncertain}})
    sparse = []
    for district in ("Zaamin", "Bostanlyk", None):
        cells = {h: rows for h, rows in fcells.items() if district is None or h[0] == district}
        n_jun = sum(x["jun"] for rows in cells.values() for x in rows)
        for name, key in FOREST_MAPS:
            jc = {h: [{"jun": x["jun"], "miss": x["jun"] * (1 - x[key])} for x in rows] for h, rows in cells.items()}
            t_jun, t_miss, _ = totals(jc, fsizes, "jun", "miss")
            share = t_miss / t_jun if t_jun else None
            boot = bootstrap(jc, fsizes, lambda c, s: (lambda t: t[1] / t[0] if t[0] else None)(totals(c, s, "jun", "miss")))
            k = sum(x["miss"] for rows in jc.values() for x in rows)
            sparse.append({"product": name, "district": district or "both",
                           "missed_share": metric(share, boot, k=k, n=n_jun, min_n=15)})
    sparse_cover = [{"district": d, "crown_cover": c, "juniper_points": n} for (d, c), n in sorted(juniper_cover.items())]

    # --- agreement ---
    def pairs_people(groups, field):
        out = []
        for rows in groups.values():
            people = [r for r in rows if r["source"] == "person"]
            for a, b in itertools.combinations(people, 2):
                out.append((a[field], b[field]))
        return out

    def pairs_ai(groups, field):
        out = []
        for rows in groups.values():
            people = [r for r in rows if r["source"] == "person"]
            ai = [r for r in rows if r["source"] == "ai"]
            if people and ai:
                out.append((people[0][field], ai[0][field]))
        return out

    forest_of = lambda rows: {k: [{**r, "forest": "forest" if r["class_2018"] in FOREST else ("unclear" if r["class_2018"] not in CODES else "other")}
                                  for r in v] for k, v in rows.items()}
    both = {**labels, **cal}
    agree = {
        "people_loss": agreement(pairs_people(both, "loss")),
        "people_forest_2018": agreement(pairs_people(forest_of(both), "forest")),
        "ai_vs_people_loss": agreement(pairs_ai(both, "loss")),
        "ai_vs_people_forest_2018": agreement(pairs_ai(forest_of(both), "forest")),
        "note": "Pairs of labels of the same point by different labellers; the calibration points (CAL-*) are included.",
    }

    def share_metric(rows):
        n = len(rows)
        k = sum(rows)
        value = k / n if n else None
        m = metric(value, None, k=k, n=n, wilson_kn=(k, n) if n else None)
        if n and n < 10:
            m["status"] = "indicative"
        return m

    out = {
        "loss": loss, "loss_by_district": by_district, "forest_mask": forest, "sparse_canopy": sparse,
        "sparse_canopy_by_cover": sparse_cover,
        "year_agreement": share_metric(year_rows), "cause_agreement": share_metric(cause_rows),
        "label_source": label_source,
        "s7_labelled_by_people": {"k": int(s7["person"]), "n": int(sum(s7.values()))},
        "agreement": agree,
        "n_points": int(sum(len(v) for v in cells_all.values())),
        "n_loss_uncertain": int(sum(uncertain.values())),
        "n_types_points": int(sum(len(v) for v in fcells.values())),
        "labels_csv": "labels/labels_*.csv", "map_values_sha256": map_hash,
        "limitations": notes,
        "command": "PYTHONPATH=pipeline python -m archa.cli score",
        "sizes": {f"{d} {s}": n for (d, s), n in sorted(sizes.items())},
    }
    path = out_path or config.ROOT / "results" / "validation.json"
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    return out
