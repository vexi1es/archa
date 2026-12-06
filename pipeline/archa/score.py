"""Accuracy scoring after the labels are committed (docs/scoring_plan.md).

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
   'unclear' labels are left out of the estimates; every precision also carries the value it would take if all
   unclear points inside the map were "no" (worst) or "yes" (best). S6 points on fragments that the final v2
   dropped are reported, not scored. Stratum sizes are true 10 m pixels.
4. Intervals: precision of a map made of whole cells (baseline, v2, v3) combines the Wilson limits of its cells
   (one cell: plain Wilson); otherwise a stratified bootstrap (1,000 replicates, seed 42). Recall and F1 are
   reported with a floor (a rough lower value, not a 95 % limit) that allows for loss the sample did not see, and count as measured only with at
   least 10 loss points found outside the map and a floor of at least half the estimate; otherwise their status is
   not_measured (amendment 20).
5. The cell "Bostanlyk TZ" (S8, drawn inside v3 only) enters v3 only: its precision and counts, its own v3 row
   (precision only), the AI-tier precision and the year and cause agreement. The other maps and every recall and F1
   are estimated outside the tuning box plus 500 m; v3's precision there is reported as precision.outside_box
   (amendment 18).
6. A number with any AI-read label behind it has the status ai_read or partly_ai_read unless it is not_measured
   (amendment 19).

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
import re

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
MIN_MISSES = 10  # recall and F1 count as measured only with this many reference-loss points found outside the map
TZ = "Bostanlyk TZ"  # the tuning box plus 500 m: sample S8, inside v3 only (amendments 10 and 18)
AI_READ, PARTLY_AI_READ = "ai_read", "partly_ai_read"  # amendment 19: a number with AI-read labels behind it
REQUIRED = ("point_id", "class_2025", "class_2018", "loss_2018_2025")
LOOKALIKES = str.maketrans("РСАЕОВМТНК", "PCAEOBMTHK")  # Cyrillic capitals typed on a Russian layout
YES_WORDS = {"yes", "y", "да", "ha", "1", "true"}
NO_WORDS = {"no", "n", "нет", "yo'q", "yoq", "0", "false"}
UNCLEAR_WORDS = {"unclear", "?", "неясно", "noaniq", ""}


# ---------- reading ----------

def read_table(path):
    """Rows of a CSV saved by any of our tools or by Excel: UTF-8 or cp1251, ',' or ';', stray extra fields."""
    raw = path.read_bytes()
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = raw.decode("utf-16")
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp1251")
    if text.lower().startswith("sep="):  # Excel's separator hint is not a header
        text = text.split("\n", 1)[1] if "\n" in text else ""
    header = text.splitlines()[0] if text.strip() else ""
    delim = max(",;\t", key=header.count)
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
    s = (v or "").strip().lower().strip(" .!,;")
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
             ("validation_loss_extra_strata.csv", "loss"), ("validation_loss_v3_strata.csv", "loss"),
             ("validation_loss_v3_tz_strata.csv", "loss")]
    for name, sample in files:
        path = config.LABELS / name
        if not path.exists():
            continue
        for r in read_table(path):
            n_h = r.get("n_h") or r.get("n_h_30m")
            pts[r["point_id"].upper()] = {"sample": sample, "district": r["district"], "stratum": int(r["stratum"]),
                                          "lon": float(r["lon"]), "lat": float(r["lat"]), "N_h": float(n_h)}
    # The loss strata S1..S5 were counted on a geographic grid: their image has no fixed projection, so
    # reduceRegion(scale=10) counted EPSG:4326 cells of 10 m x 10 m * cos(latitude). The v2 and v3 sizes are true
    # 10 m UTM pixels. Convert S1..S5 to true 10 m pixels with the mean cos(latitude) of each stratum's points.
    groups = collections.defaultdict(list)
    for q in pts.values():
        if q["sample"] == "loss" and q["stratum"] in (1, 2, 3, 4, 5):
            groups[(q["district"], q["stratum"])].append(q)
    for members in groups.values():
        k = sum(math.cos(math.radians(q["lat"])) for q in members) / len(members)
        for q in members:
            q["N_h_file"], q["N_h"] = q["N_h"], q["N_h"] * k
    return pts


def read_labels(notes):
    """({P- point: [rows]}, {CAL- point: [rows]}); one row per labeller and point (the last one wins)."""
    by_point = collections.defaultdict(dict)
    paths = sorted(config.LABELS.glob("labels_*.csv")) + sorted((config.LABELS / "incoming").glob("*.csv"))
    for path in paths:
        rows = read_table(path)
        n_rows = 0
        bad_ids, odd_loss, blank_loss, blank_2018, repeats = [], collections.Counter(), 0, 0, []
        missing = [c for c in REQUIRED if rows and c not in rows[0]]
        if missing:
            notes.append(f"{path.name}: column(s) not found: {', '.join(missing)} (found: {', '.join(rows[0])})")
        for r in rows:
            raw_id = r.get("point_id", "")
            m = re.fullmatch(r"(P|CAL)[-_ ]?(\d+)", raw_id.upper().translate(LOOKALIKES).strip())
            if not m:
                if raw_id:
                    bad_ids.append(raw_id)
                continue
            pid = f"P-{int(m.group(2)):03d}" if m.group(1) == "P" else f"CAL-{int(m.group(2)):02d}"
            n_rows += 1
            who = (r.get("labeler") or path.stem.replace("labels_", "")).strip().lower()
            # an AI label is recognised by the labeller's name; the file name counts only when the row names nobody
            ai = "claude" in who or who in ("ai", "llm") or who.startswith("ai_")
            raw_loss = (r.get("loss_2018_2025") or "").strip().lower().strip(" .!,;")
            if raw_loss == "":
                blank_loss += 1
            elif raw_loss not in YES_WORDS | NO_WORDS | UNCLEAR_WORDS:
                odd_loss[raw_loss] += 1
            if not (r.get("class_2018") or "").strip():
                blank_2018 += 1
            row = {**r, "labeler": who, "source": "ai" if ai else "person", "file": path.name,
                   "loss": norm_loss(r.get("loss_2018_2025")),
                   "class_2025": norm_code(r.get("class_2025")), "class_2018": norm_code(r.get("class_2018"))}
            if row["class_2018"] == "same":
                row["class_2018"] = row["class_2025"]
            old = by_point[pid].get((who, row["source"]))
            if old is not None and (old["loss"], old["class_2025"], old["class_2018"]) != (row["loss"], row["class_2025"], row["class_2018"]):
                repeats.append(pid)
            by_point[pid][(who, row["source"])] = row
        if n_rows == 0:
            notes.append(f"{path.name}: no point rows were read")
        if bad_ids:
            notes.append(f"{path.name}: {len(bad_ids)} rows skipped, point id not understood: {', '.join(bad_ids[:5])}")
        if odd_loss:
            notes.append(f"{path.name}: loss values read as unclear: " + ", ".join(f"'{k}' x{v}" for k, v in odd_loss.most_common(6)))
        if blank_loss and not missing:
            notes.append(f"{path.name}: {blank_loss} empty loss cells read as unclear")
        if blank_2018 and not missing:
            notes.append(f"{path.name}: {blank_2018} empty class_2018 cells (not 'same'): left out of the forest-mask scores")
        if repeats:
            notes.append(f"{path.name}: {len(repeats)} points labelled twice by the same labeller with different answers, the last row counts: {', '.join(repeats[:5])}")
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


def in_frame(h, key):
    """Amendment 18: the cell "Bostanlyk TZ" (sample S8, drawn inside v3 only) enters v3 only (its precision and its
    own v3 row), never another map or any recall or F1; the baseline, v2 and Hansen are estimated outside the tuning
    box plus 500 m."""
    return key == "v3" or h[0] != TZ


def unchecked_strata(design, maps_at, empty, key, district=None):
    """Strata without any decided label that hold sample points of the map `key`: there the map is not checked."""
    out = set()
    for pid, p in design.items():
        if p["sample"] != "loss" or pid not in maps_at or not maps_at[pid].get(key):
            continue
        h = (p["district"], loss_cell(p, maps_at[pid]))
        if h in empty and district in (None, p["district"]):
            out.add(h)
    return sorted(out)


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


def whole_cell_ci(cells, sizes, key, rkey="ref"):
    """95 % interval of a precision that is a size-weighted mean of whole cells (every point of each cell the map
    touches is mapped): Wilson limits per cell combined by the square-and-add (MOVER) rule, so a cell with 0 of n
    still widens the interval. With one cell this is the Wilson interval. None when the map covers part of a cell."""
    parts = []
    for h, rows in cells.items():
        m = sum(r[key] for r in rows)
        if not m:
            continue
        if m != len(rows) or not sizes.get(h):
            return None
        k = sum(r[key] * r[rkey] for r in rows)
        parts.append((sizes[h], k / m) + wilson(k, m))
    total = sum(q[0] for q in parts)
    if not total:
        return None
    est = sum(n * p for n, p, _, _ in parts) / total
    lo = est - math.sqrt(sum((n / total * (p - l)) ** 2 for n, p, l, _ in parts))
    hi = est + math.sqrt(sum((n / total * (u - p)) ** 2 for n, p, _, u in parts))
    return max(0.0, lo), min(1.0, hi)


def unseen_upper(cells, sizes, key, rkey="ref"):
    """Upper value (pixels) of reference loss outside the map in the cells where the sample saw none:
    ln(20) = 3.0 times the heaviest weight N_h / n_h among them ("rule of three" on the worst cell: a 95 % bound for
    that one cell, not for all of them together)."""
    worst = 0.0
    for h, rows in cells.items():
        outside = [r for r in rows if not r[key]]
        if outside and not any(r[rkey] for r in outside):
            worst = max(worst, sizes.get(h, 0) / len(rows))
    return math.log(20) * worst


def metric(value, samples, k=None, n=None, min_n=10, wilson_kn=None, ci=None):
    """A reported number with its interval, k of n, and status (measured / n_too_small / not_measured)."""
    lo, hi = percentile_ci(samples) if samples is not None else (None, None)
    if ci is not None:
        lo, hi = ci
    elif wilson_kn is not None:
        lo, hi = wilson(*wilson_kn)
    elif lo is not None and lo == hi:
        lo = hi = None  # a bootstrap that cannot vary (every cell all 0 or all 1) is not an interval
    status = "not_measured" if value is None else ("n_too_small" if n is not None and n < min_n else "measured")
    out = {"value": None if value is None else round(value, 4), "lo": None if lo is None else round(lo, 4),
           "hi": None if hi is None else round(hi, 4), "status": status}
    if k is not None:
        out["k"] = int(k)
    if n is not None:
        out["n"] = int(n)
    return out


def mark_ai(m):
    """Amendment 19: a number with any AI-read label among the decided labels behind it is an experiment, not
    validation. Its status becomes ai_read (every such label is AI-read) or partly_ai_read (some are); status_n keeps
    the status it had before this amendment (sample size; strata without a decided label, point 15). A number that is
    not measured at all keeps not_measured."""
    src = (m or {}).get("labels") or {}
    if src.get("ai") and m.get("value") is not None and m.get("status") != "not_measured":
        m["status_n"] = m["status"]
        m["status"] = PARTLY_AI_READ if src.get("person") else AI_READ
    return m


def map_metrics(cells, sizes, key, rkey="ref", unclear=None, strict_recall=False, unlabelled_px=0.0):
    """Precision (UA), recall (PA) and F1 of one map with k, n, raw counts and intervals.

    unclear: {cell: [map values of the points labelled unclear]}; they give the precision if every unclear point
    were "no" (worst) or "yes" (best). strict_recall (loss maps): recall carries its floor (a rough lower value, not a 95 % limit), which allows for
    loss the sample did not see (and for strata with no label at all, unlabelled_px). Recall and F1 are
    "not_measured" unless at least MIN_MISSES loss points were found outside the map and the floor is at least
    half of the estimate (amendments 1 and 20); their value is then kept for the record only.
    """
    rows = [x for rs in cells.values() for x in rs]
    n_map = sum(x[key] for x in rows)
    n_ref = sum(x[rkey] for x in rows)
    k = sum(x[key] * x[rkey] for x in rows)
    p, r, f = prf(cells, sizes, key, rkey)
    boot = bootstrap(cells, sizes, lambda c, s: prf(c, s, key, rkey))
    # Precision: the map's cells are known by construction, so cell-wise Wilson limits can be combined.
    # Recall gets no Wilson interval: that all sampled loss sits in one cell is an observation, not a design fact.
    pm = metric(p, [b[0] for b in boot], k=k, n=n_map, ci=whole_cell_ci(cells, sizes, key, rkey) if n_map else None)
    rm = metric(r, [b[1] for b in boot], k=k, n=n_ref)
    fm = metric(f, [b[2] for b in boot], n=min(n_map, n_ref))
    tn = len(rows) - n_map - (n_ref - k)
    counts = {"correct": int(k), "false_alarms": int(n_map - k), "misses": int(n_ref - k), "correct_negatives": int(tn)}
    if unclear is not None:
        u_in = sum(x[key] for rs in unclear.values() for x in rs)
        counts["uncertain"] = int(u_in)
        counts["uncertain_outside"] = int(sum(len(rs) for rs in unclear.values()) - u_in)
        u_src = collections.Counter(x["src"] for rs in unclear.values() for x in rs if x[key] and "src" in x)
        if u_src:
            pm["unclear_labels"] = dict(u_src)  # who called the unclear points inside the map (worst / best use them)
        for name, ref in (("worst", 0), ("best", 1)):
            filled = {h: list(rs) for h, rs in cells.items()}
            for h, rs in unclear.items():
                filled[h] = filled.get(h, []) + [{**x, rkey: ref} for x in rs if x[key]]
            v = prf(filled, sizes, key, rkey)[0]
            pm[name] = None if v is None else round(v, 4)
    if "src" in (rows[0] if rows else {}):
        # who decided the labels behind each number: precision uses the points inside the map; recall and F1 use
        # every decided point of the frame (each one enters the stratum means of the reference)
        pm["labels"] = dict(collections.Counter(x["src"] for x in rows if x[key]))
        rm["labels"] = dict(collections.Counter(x["src"] for x in rows))
        fm["labels"] = dict(rm["labels"])
    if strict_recall:
        tp_px, ref_px = totals(cells, sizes, rkey, key)[2], totals(cells, sizes, rkey, key)[0]
        unseen = unseen_upper(cells, sizes, key, rkey) + unlabelled_px
        floor = tp_px / (ref_px + unseen) if ref_px + unseen else None
        if floor is not None and rm["lo"] is not None:
            floor = min(floor, rm["lo"])  # never above the bootstrap lower limit
        rm["floor"] = None if floor is None else round(floor, 4)
        rm["misses"] = int(n_ref - k)
        if r is not None and (n_ref - k < MIN_MISSES or floor is None or floor < 0.5 * r):
            # amendment 1: then recall and F1 are not measured; amendment 20: the status says so (was n_too_small)
            rm["status"] = fm["status"] = "not_measured"
    sp = k / n_map if n_map else None
    sr = k / n_ref if n_ref else None
    counts["sample"] = {"precision": None if sp is None else round(sp, 4), "recall": None if sr is None else round(sr, 4),
                        "f1": round(2 * k / (n_map + n_ref), 4) if n_map + n_ref else None}
    return pm, rm, fm, counts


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
    # every four-digit year: "2017-2022", "2019", and the window of the labelling rule "2017-07..2022-09"
    # (split on "-" alone read that as 2017 only)
    ys = [int(y) for y in re.findall(r"(?<!\d)((?:19|20)\d\d)(?!\d)", text or "")]
    if not ys:
        return None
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


# ---------- AI evidence tier (amendment 17, pre-registered secondary analysis) ----------

def ai_tier_precision(labels, point_tiers=None, tier_px=None):
    """Precision of v3 inside the high and the low AI evidence tier, from person labels only (amendment 17).

    labels: {point_id: [label rows]} as read_labels gives them; only rows with source "person" are used.
    point_tiers: {point_id: (cell, tier)} from labels/point_ai_tier.csv (the points fixed before labelling).
    tier_px: {(cell, tier): 10 m pixels of v3}; by default rasterised from results/loss_patches.geojson and
    results/patch_ai_evidence.csv on the 10 m UTM grid, the cell of a Bostanlyk pixel being "Bostanlyk TZ" inside
    the tuning box + 500 m (as tools/make_blind_batch.py). Cells: Bostanlyk (outside the box), Zaamin, Bostanlyk TZ.
    Estimator: sum over cells of N_ct * k_ct / n_ct divided by the sum of N_ct over the cells with a decided label;
    Wilson limits per cell combined by the MOVER rule (as whole_cell_ci). A cell with tier pixels but no decided
    person label makes the tier "n_too_small" (or "not_measured" when no cell has one).
    """
    if point_tiers is None:
        point_tiers = {r["point_id"].upper(): (r["cell"], r["ai_tier"]) for r in read_table(config.LABELS / "point_ai_tier.csv")}
    if tier_px is None:
        import pyproj
        from shapely.geometry import Point, Polygon, shape
        from shapely.ops import transform
        from shapely.prepared import prep

        to_utm = pyproj.Transformer.from_crs("EPSG:4326", config.CRS, always_xy=True).transform
        w, s, e, n = config.TUNING_BBOX
        k = 200
        ring = ([(w + (e - w) * t / k, s) for t in range(k)] + [(e, s + (n - s) * t / k) for t in range(k)]
                + [(e - (e - w) * t / k, n) for t in range(k)] + [(w, n - (n - s) * t / k) for t in range(k)])
        zone = prep(transform(to_utm, Polygon(ring)).buffer(config.TRAIN_BUFFER_M, 32))
        tiers = {r["id"]: r["ai_tier"] for r in read_table(config.ROOT / "results" / "patch_ai_evidence.csv")}
        tier_px = collections.Counter()
        px = config.SCALE
        for f in json.loads((config.ROOT / "results" / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]:
            p = f["properties"]
            g = transform(to_utm, shape(f["geometry"]))
            gp = prep(g)
            x0, y0, x1, y1 = g.bounds
            for i in range(math.floor(x0 / px), math.ceil(x1 / px)):
                for j in range(math.floor(y0 / px), math.ceil(y1 / px)):
                    c = Point(i * px + px / 2, j * px + px / 2)
                    if gp.contains(c):
                        cell = "Bostanlyk TZ" if p["district"] == "Bostanlyk" and zone.contains(c) else p["district"]
                        tier_px[(cell, tiers[p["id"]])] += 1
    counts = collections.defaultdict(lambda: [0, 0, 0])  # (cell, tier) -> yes, no, unclear (person labels)
    n_people = 0
    for pid, (cell, tier) in point_tiers.items():
        people = [r for r in labels.get(pid, []) if r["source"] == "person"]
        row = primary(pid, people)
        if row is None:
            continue
        n_people += 1
        counts[(cell, tier)][{YES: 0, NO: 1}.get(row["loss"], 2)] += 1
    out = {"rule": "docs/scoring_plan.md amendment 17; tiers fixed in labels/point_ai_tier.csv before any human label inside v3 was read",
           "person_labels": n_people}
    for tier in ("high", "low"):
        cells = sorted(c for c, t in tier_px if t == tier and tier_px[(c, t)])
        parts, unchecked, rows = [], [], []
        k_all = n_all = u_all = 0
        for c in cells:
            yes, no, unc = counts[(c, tier)]
            n_c = tier_px[(c, tier)]
            rows.append({"cell": c, "pixels": int(n_c), "yes": yes, "no": no, "unclear": unc})
            k_all, n_all, u_all = k_all + yes, n_all + yes + no, u_all + unc
            if yes + no:
                parts.append((n_c, yes / (yes + no)) + wilson(yes, yes + no) + (yes, no, unc))
            else:
                unchecked.append(c)
        total = sum(q[0] for q in parts)
        value = ci = None
        if total:
            value = sum(q[0] * q[1] for q in parts) / total
            lo = value - math.sqrt(sum((q[0] / total * (q[1] - q[2])) ** 2 for q in parts))
            hi = value + math.sqrt(sum((q[0] / total * (q[3] - q[1])) ** 2 for q in parts))
            ci = (max(0.0, lo), min(1.0, hi))
        m = metric(value, None, k=k_all, n=n_all, ci=ci)
        if value is not None:
            labelled = [(tier_px[(r["cell"], tier)], r["yes"], r["no"], r["unclear"]) for r in rows if r["yes"] + r["no"] + r["unclear"]]
            for name, ref in (("worst", 0), ("best", 1)):  # every unclear point "no" / "yes", as the main precision
                v = sum(q[0] * (q[1] + ref * q[3]) / (q[1] + q[2] + q[3]) for q in labelled) / sum(q[0] for q in labelled)
                m[name] = round(v, 4)
            if unchecked:
                m["status"] = "n_too_small"
                m["unchecked"] = unchecked
        m["uncertain"] = u_all
        m["pixels"] = int(sum(tier_px[(c, tier)] for c in cells))
        m["cells"] = rows
        out[tier] = m
        if n_people == 0:
            line = "not measured yet (0 human labels)"
        elif value is None:
            line = f"not measured ({n_all} decided person labels, {u_all} unclear)"
        else:
            line = (f"precision {m['value']} [{m['lo']}, {m['hi']}] ({k_all} of {n_all} decided person labels; if unclear = no "
                    f"{m['worst']}, if unclear = yes {m['best']}; {m['status']}"
                    + (f"; no decided label yet in: {', '.join(unchecked)}" if unchecked else "") + ")")
        m["line"] = f"AI evidence tier {tier}: {line}"
    return out


# ---------- main ----------

def score(resample=False, out_path=None):
    notes = []
    design = read_design()
    map_path = config.LABELS / "map_values.csv"
    if resample or not map_path.exists():
        sample_maps(design, map_path)
    maps_at = read_maps(map_path)
    # LF line endings, so that a Windows checkout (core.autocrlf) gives the same hash as the committed file
    map_hash = hashlib.sha256(map_path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()[:16]
    labels, cal = read_labels(notes)

    missing_maps = sorted(p for p in design if p not in maps_at)
    if missing_maps:
        notes.append(f"{len(missing_maps)} design points have no map values and are left out: {', '.join(missing_maps[:8])}")
    unknown = sorted(p for p in labels if p not in design)
    if unknown:
        notes.append(f"{len(unknown)} labelled ids are not in the design: {', '.join(unknown[:8])}")
    missing_by = collections.defaultdict(list)
    for pid, p in design.items():
        if p["stratum"] in AI_STRATA and p["sample"] == "loss" and p["district"] != TZ:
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
    unclear_all = collections.defaultdict(list)
    unclear_by_d = collections.defaultdict(lambda: collections.defaultdict(list))
    strays = collections.Counter()
    source = collections.Counter()
    s7 = collections.Counter()
    wide_years = 0
    point_rows = []
    find_patch = patch_lookup()
    year_rows, cause_rows = [], []
    year_src, cause_src = collections.Counter(), collections.Counter()
    for pid, p in design.items():
        if p["sample"] != "loss" or pid not in maps_at:
            continue
        # S8 ("Bostanlyk TZ") shares stratum number 7 with S7 but is labelled by people only (amendment 10)
        row = primary(pid, labels.get(pid, []), None if p["district"] == TZ else p["stratum"])
        if row is None:
            continue
        if p["stratum"] == 7 and p["district"] != TZ:
            s7[row["source"]] += 1
        m = maps_at[pid]
        stray = p["stratum"] == 6 and not m.get("v2") and not m.get("v3")
        h = (p["district"], loss_cell(p, m))
        mapped = {key: int(m.get(key, 0)) for _, key in LOSS_MAPS}
        category = ("not scored" if stray else "unclear" if row["loss"] == UNCLEAR else
                    {(1, 1): "correct", (1, 0): "false alarm", (0, 1): "miss", (0, 0): "correct negative"}[(mapped["v3"], int(row["loss"] == YES))])
        point_rows.append([pid, p["district"], p["stratum"], h[1], p["lon"], p["lat"], mapped["base"], mapped["v2"], mapped["v3"],
                           mapped["hansen_loss"], row["loss"], row["source"], row["labeler"], category])
        if stray:
            # S6 was drawn before the second minimum mapping unit: a point on a removed fragment is not a random
            # point of "S1 rest" (it had about ten times the chance of an S1 point), so it is reported, not scored
            strays[row["loss"]] += 1
            continue
        if row["loss"] == UNCLEAR:
            uncertain[p["district"]] += 1
            unclear_all[h].append({**mapped, "src": row["source"]})
            unclear_by_d[p["district"]][h].append({**mapped, "src": row["source"]})
            continue
        source[row["source"]] += 1
        rec = {"ref": int(row["loss"] == YES), "src": row["source"], **mapped}
        cells_all[h].append(rec)
        cells_by_d[p["district"]][h].append(rec)
        if row["loss"] == YES:
            props = find_patch(p["lon"], p["lat"])
            if props:
                ly = label_years(row.get("loss_year"))
                if ly and ly[1] - ly[0] > 2:
                    wide_years += 1  # a reference window of four or more years cannot test a year
                elif ly:
                    y = int(props["year"])
                    year_rows.append(int(ly[0] <= y and ly[1] >= y - 1))  # window: summer t*-1 .. summer t*
                    year_src[row["source"]] += 1
                lc = (row.get("loss_cause") or "").lower()
                if lc and lc != UNCLEAR:
                    cause_rows.append(int(lc == patch_cause(props)))
                    cause_src[row["source"]] += 1
    empty = [h for h, n in sizes.items() if n > 0 and not cells_all.get(h)]
    if empty:
        notes.append("Strata with no decided point (their area is left out of the totals; a map with sample points "
                     "there is only partly checked: its precision lists them under unchecked and is n_too_small, in "
                     "status_n when the number is AI-read; Bostanlyk TZ counts for v3 only, amendment 18): "
                     + ", ".join(f"{d} {s}" for d, s in sorted(empty)))

    def partly(pm, fm, key, district=None):
        gaps = unchecked_strata(design, maps_at, {h for h in empty if in_frame(h, key)}, key, district)
        if gaps and pm["value"] is not None:
            pm["status"] = "n_too_small"
            if fm.get("status") != "not_measured":
                fm["status"] = "n_too_small"
            pm["unchecked"] = [f"{d} {s}" for d, s in gaps]

    def frame(c, key):
        return {h: rows for h, rows in c.items() if in_frame(h, key)}

    def outside_box(c):
        return {h: rows for h, rows in c.items() if h[0] != TZ}

    loss, by_district = [], []
    for name, key in LOSS_MAPS:
        pm, rm, fm, counts = map_metrics(frame(cells_all, key), sizes, key, unclear=frame(unclear_all, key),
                                         strict_recall=True, unlabelled_px=sum(sizes[h] for h in empty if in_frame(h, key)))
        partly(pm, fm, key)
        if key == "v3":
            # amendment 18: S8 holds no point outside the map, so v3's recall and F1 are estimated outside the box;
            # v3's precision there is reported too, in the frame of the baseline, v2 and Hansen
            empty_out = {h for h in empty if h[0] != TZ}
            po, rm, fm, co = map_metrics(outside_box(cells_all), sizes, key, unclear=outside_box(unclear_all),
                                         strict_recall=True, unlabelled_px=sum(sizes[h] for h in empty_out))
            gaps = unchecked_strata(design, maps_at, empty_out, key)
            if gaps and po["value"] is not None:
                po["status"] = "n_too_small"
                po["unchecked"] = [f"{d} {s}" for d, s in gaps]
                if fm.get("status") != "not_measured":
                    fm["status"] = "n_too_small"
            counts["sample"].update(recall=co["sample"]["recall"], f1=co["sample"]["f1"])
            pm["outside_box"] = mark_ai({k: po[k] for k in ("value", "lo", "hi", "k", "n", "worst", "best", "status",
                                                            "labels", "unclear_labels", "unchecked") if k in po})
        for m in (pm, rm, fm):
            mark_ai(m)
        loss.append({"version": name, "precision": pm, "recall": rm, "f1": fm, "counts": counts})
        for d, cells in sorted(cells_by_d.items()):
            if not in_frame((d, ""), key):
                continue  # amendment 18: the tuning-box cell has a v3 row only
            pd, rd, fd, cd = map_metrics(cells, sizes, key, unclear=unclear_by_d[d], strict_recall=True,
                                         unlabelled_px=sum(sizes[h] for h in empty if h[0] == d))
            partly(pd, fd, key, d)
            if d == TZ:  # S8 sees no loss outside the map: no recall or F1 for this cell (amendment 18)
                rd = {"value": None, "lo": None, "hi": None, "status": "not_measured"}
                fd = dict(rd)
                cd["sample"].update(recall=None, f1=None)
            for m in (pd, rd, fd):
                mark_ai(m)
            by_district.append({"district": d, "version": name, "precision": pd, "recall": rd, "f1": fd, "counts": cd})
    if strays:
        notes.append(f"{sum(strays.values())} S6 points lie on fragments that the final v2 map dropped (second minimum mapping unit); "
                     f"they are not a random sample of any cell and are not scored: {dict(strays)}")
    if wide_years:
        notes.append(f"{wide_years} loss points have a reference window of four or more years (dates of the images); "
                     "they cannot test the mapped year and are left out of the year agreement")
    notes.append("Recall and F1 are area-weighted estimates over the validation frame outside the tuning box plus 500 m (amendment 18). "
                 "recall.floor is a rough lower value, not a 95 % limit when several strata found no loss: the recall if the "
                 "stratum with the largest N_h / n_h among those where the sample found no loss held ln 20 · N_h / n_h "
                 "loss pixels; it allows "
                 f"for loss the sample did not see; recall and F1 count as measured only with at least {MIN_MISSES} loss points found "
                 "outside the map and a floor of at least half the estimate, otherwise their status is not_measured and the value is "
                 "kept for the record only (amendment 20). counts.sample holds the plain shares of the checked points.")
    if any(d == TZ for d, _ in sizes):
        notes.append(f"The cell {TZ} (sample S8, the tuning box plus 500 m) was drawn inside v3 only: it enters v3's precision and "
                     "counts and its own v3 row; the baseline, v2 and Hansen and every recall and F1 are estimated outside the "
                     "box, and v3's precision there is loss[v3].precision.outside_box (amendment 18).")
    notes.append("Stratum sizes are true 10 m pixels: S1..S5 were converted from EPSG:4326 cell counts with the mean cos(latitude) of their points.")
    label_source = {"person": int(source["person"]), "ai": int(source["ai"])}
    if source["ai"]:
        notes.append(f"{source['ai']} of {sum(source.values())} decided loss-sample labels come from the blind AI labeller "
                     "(strata S6 and S7 only, Esri Wayback imagery); its agreement with people is reported under agreement. "
                     "A number with any AI-read label behind it has the status ai_read or partly_ai_read unless it is "
                     "not_measured (status_n: its status without amendment 19, from the sample size and the strata without "
                     "a decided label) and is not validation (amendment 19).")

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

    def share_metric(rows, src):
        n = len(rows)
        k = sum(rows)
        value = k / n if n else None
        m = metric(value, None, k=k, n=n, wilson_kn=(k, n) if n else None)
        if n and n < 10:
            m["status"] = "indicative"
        if n:
            m["labels"] = dict(src)
        return mark_ai(m)

    out = {
        "loss": loss, "loss_by_district": by_district, "forest_mask": forest, "sparse_canopy": sparse,
        "sparse_canopy_by_cover": sparse_cover,
        "year_agreement": share_metric(year_rows, year_src), "cause_agreement": share_metric(cause_rows, cause_src),
        "label_source": label_source,
        "s7_labelled_by_people": {"k": int(s7["person"]), "n": int(sum(s7.values()))},
        "agreement": agree,
        "n_points": int(sum(len(v) for v in cells_all.values())),
        "n_loss_uncertain": int(sum(uncertain.values())),
        "n_types_points": int(sum(len(v) for v in fcells.values())),
        "labels_csv": "labels/labels_*.csv", "map_values_sha256": map_hash,
        "limitations": notes,
        "command": "PYTHONPATH=pipeline python -m archa.cli score",
        "sizes": {f"{d} {s}": round(n) for (d, s), n in sorted(sizes.items())},
    }
    if (config.LABELS / "point_ai_tier.csv").exists():  # amendment 17: secondary analysis, never changes the map
        out["v3_precision_by_ai_tier"] = ai_tier_precision(labels)
        for tier in ("high", "low"):
            print(out["v3_precision_by_ai_tier"][tier]["line"])
    path = out_path or config.ROOT / "results" / "validation.json"
    # UTF-8 bytes, LF line endings, whatever the console or the system code page is ("≥" in the product names)
    path.write_bytes(json.dumps(out, indent=1, ensure_ascii=False).encode("utf-8"))
    with open(path.with_name("validation_points.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")  # LF, as .gitattributes (eol=lf): a CRLF file would show as modified in git
        w.writerow(["point_id", "district", "design_stratum", "cell", "lon", "lat", "baseline", "v2", "v3", "hansen_loss",
                    "label_loss", "label_source", "labeler", "v3_category"])
        w.writerows(sorted(point_rows))
    return out
