"""Command line: python -m archa.cli <command> (run from the repository root with PYTHONPATH=pipeline)."""
import argparse
import json

import ee

from . import config


def init_ee():
    ee.Initialize(project=config.EE_PROJECT)


def cmd_level(args):
    from . import level

    choice, stats = level.decide()
    print(json.dumps({"decision": choice, "stats": stats}, indent=2))


def cmd_sample_types(args):
    from . import sampling

    config.LABELS.mkdir(exist_ok=True)
    points, counts = [], {}
    for name, n in (("Zaamin", args.zaamin), ("Bostanlyk", args.bostanlyk)):
        picked, counts[name] = sampling.draw(name, n, seed=args.seed)
        points += picked
        print(name, "points:", len(picked))
    out = sampling.write_outputs(
        points, counts, config.LABELS / "validation_types.kml", config.LABELS / "validation_types_strata.csv", seed=args.seed
    )
    print("total points:", len(out), "->", config.LABELS / "validation_types.kml")


def cmd_baseline(args):
    from . import aoi, baseline

    fit = None
    if args.level == "L1C":
        fit = baseline.fit_l1c_to_l2a()
        print("L1C -> L2A NDVI fit: a = %.4f, b = %.4f" % fit)
    regions = {"tuning": aoi.tuning_zone(), "bostanlyk": aoi.district("Bostanlyk"), "zaamin": aoi.district("Zaamin")}
    for name in args.areas:
        tasks, meta = baseline.export(name, regions[name], args.level, fit)
        print(name, json.dumps(meta), tasks)


def l1c(value_l2a, delta=False):
    """Convert an L2A-scale NDVI value (or an NDVI difference) to the L1C scale."""
    a, b = config.L1C_TO_L2A
    return value_l2a / b if delta else (value_l2a - a) / b


def cmd_sample_loss(args):
    from . import aoi, sampling

    th = (l1c(config.LOSS_DNDVI, True), l1c(-0.08, True), l1c(0.35))  # loss, near-miss upper bound, frame NDVI
    print("thresholds on L1C (loss, near, frame):", [round(t, 4) for t in th])
    plans = {
        "bostanlyk": ({1: 21, 2: 10, 3: 14, 4: 18, 5: 7}, sampling.frame("Bostanlyk")),
        "zaamin": ({1: 9, 2: 5, 3: 6, 4: 7, 5: 3}, sampling.frame("Zaamin")),
    }
    points, counts = [], {}
    for name, (per, region) in plans.items():
        picked, counts[name.capitalize()] = sampling.draw_loss(name, region, per, th, seed=args.seed)
        points += picked
        print(name, "points:", len(picked), "pixel counts:", counts[name.capitalize()])
    sampling.write_outputs(points, counts, config.LABELS / "validation_loss.kml", config.LABELS / "validation_loss_strata.csv",
                           start_id=args.start_id, seed=args.seed, title="Archa validation points (2)")
    tune, tcounts = sampling.draw_loss("tuning", aoi.tuning_zone(), {1: 25, 3: 15}, th, seed=args.seed + 1)
    for p in tune:
        p["district"] = "Tuning"
    sampling.write_outputs(tune, {"Tuning": tcounts}, config.LABELS / "tuning_loss.kml", config.LABELS / "tuning_loss_strata.csv",
                           prefix="T", title="Archa tuning points")
    print("tuning points:", len(tune))


def cmd_sample_improved(args):
    """S6: extra loss points inside the improved version (v2), so its precision can be estimated."""
    import csv
    from . import sampling

    existing = []
    for fname in ("validation_loss_strata.csv", "validation_loss_extra_strata.csv"):
        if (config.LABELS / fname).exists():
            with open(config.LABELS / fname, encoding="utf-8") as f:
                existing += [{"lon": float(r["lon"]), "lat": float(r["lat"])} for r in csv.DictReader(f)]
    stratum = 7 if args.version == "v3" else 6
    points, counts = [], {}
    for name, n in (("bostanlyk", args.bostanlyk), ("zaamin", args.zaamin)):
        picked, counts[name.capitalize()] = sampling.draw_improved(name, sampling.frame(name.capitalize()), n, existing, seed=args.seed,
                                                                   version=args.version, stratum=stratum)
        points += picked
        print(name, f"S{stratum} points:", len(picked), "pixels:", counts[name.capitalize()])
    stem = "validation_loss_v3" if args.version == "v3" else "validation_loss_extra"
    sampling.write_outputs(points, counts, config.LABELS / f"{stem}.kml", config.LABELS / f"{stem}_strata.csv",
                           start_id=args.start_id, seed=args.seed, title=f"Archa validation points (S{stratum})")


def cmd_patches(args):
    """Step 1 (raster): yearly composites at 20 m stored once per district. Step 2 (table): means per patch.

    The tuning zone lies in Bostanlyk, so its table reads the Bostanlyk raster.
    """
    from . import aoi, patches

    for name in args.areas:
        region = aoi.tuning_zone() if name == "tuning" else aoi.district(name.capitalize())
        if args.stage == "raster":
            if name == "tuning":
                print("tuning: no raster of its own, it uses series_bostanlyk")
                continue
            print(name, "raster task:", patches.export_series_raster(name, region, config.LEVEL))
        else:
            source = "bostanlyk" if name == "tuning" else name
            print(name, "table task:", patches.export_series(name, region, source))


def cmd_v3_export(args):
    """Queue the v3 loss raster and the v3 patch tables for both districts."""
    from . import aoi, patches

    for name in ("bostanlyk", "zaamin"):
        region = aoi.district(name.capitalize())
        print(name, "v3 raster:", patches.export_v3_raster(name, region),
              "v3 table:", patches.export_series(name, region, name, kind="v3", suffix="_v3"))


def cmd_v2_export(args):
    """Queue the v2 loss rasters (assets improved_<district>: the woody-land rule, the funnel's 2,299 ha)."""
    from . import aoi, patches

    for name in ("bostanlyk", "zaamin"):
        print(name, "v2 raster:", patches.export_improved_raster(name, aoi.district(name.capitalize())))


def cmd_wait(args):
    """Wait for queued batch tasks: until no task whose description starts with --prefix (created in the last
    --hours) is waiting or running. Exit code 1 if the newest run of any of them failed or was cancelled, 2 on timeout."""
    import sys
    import time

    since_ms = (time.time() - args.hours * 3600) * 1000
    deadline = time.time() + args.timeout_h * 3600
    while True:
        newest = {}
        for t in ee.data.getTaskList():  # newest first
            d = t.get("description", "")
            if d.startswith(args.prefix) and t.get("creation_timestamp_ms", 0) >= since_ms and d not in newest:
                newest[d] = t
        busy = sorted(d for d, t in newest.items() if t.get("state") in ("UNSUBMITTED", "READY", "RUNNING"))
        bad = sorted(d for d, t in newest.items() if t.get("state") in ("FAILED", "CANCELLED", "CANCEL_REQUESTED"))
        eecu_h = sum(t.get("batch_eecu_usage_seconds") or 0 for t in newest.values()) / 3600
        print(time.strftime("%H:%M:%S"), f"{len(newest)} tasks '{args.prefix}*': {len(busy)} waiting or running, "
              f"{len(bad)} failed, {eecu_h:.1f} EECU-hours so far", (", ".join(busy[:4]) if busy else ""), flush=True)
        if not busy:
            for d in bad:
                print("FAILED:", d, newest[d].get("error_message", ""))
            sys.exit(1 if bad else 0)
        if time.time() > deadline:
            print("timeout; still waiting or running:", ", ".join(busy))
            sys.exit(2)
        time.sleep(args.every)


def cmd_process(args):
    from . import process

    items = []
    suffix = "_v3" if args.version == "v3" else ""
    for name, code in (("bostanlyk", "BOS"), ("zaamin", "ZAA"), ("tuning", "TUN")):
        if name not in args.areas:
            continue
        feats = process.download(f"{config.ASSET_ROOT}/patches{suffix}_{name}")
        built = process.build(feats, code)
        print(name, len(feats), "patches in,", len(built), "dated")
        items += built
    process.priority([o["properties"] for o in items])
    fc = process.write(config.ROOT / "results", items)
    print("written", len(fc["features"]), "patches to results/")
    from . import stats

    units_rows = stats.forest_areas() if args.forest else []
    a, b = config.L1C_TO_L2A
    th = {"level": config.LEVEL, "forest_ndvi": round((config.FOREST_NDVI - a) / b, 4), "loss_dndvi": round(config.LOSS_DNDVI / b, 4),
          "fit": {"a": a, "b": b}}
    stats.write(config.ROOT / "results", stats.loss_tables(fc, units_rows), th)
    print("stats written; units:", len(units_rows))


def cmd_score(args):
    from . import score

    out = score.score(resample=args.resample, out_path=args.out)
    for row in out["loss"]:
        p, r, c = row["precision"], row["recall"], row["counts"]
        print(f"{row['version']:9s} precision {p['value']} [{p['lo']}, {p['hi']}] ({p.get('k')} of {p.get('n')} points; "
              f"if unclear = no {p.get('worst')}, if unclear = yes {p.get('best')}; {p['status']}; labels {p.get('labels')})")
        if p.get("unchecked"):
            print(f"{'':9s} no label yet in: {', '.join(p['unchecked'])}")
        if p.get("outside_box"):
            o = p["outside_box"]
            print(f"{'':9s} precision outside the tuning box {o.get('value')} [{o.get('lo')}, {o.get('hi')}] "
                  f"({o.get('k')} of {o.get('n')} points; {o.get('status')})")
        if r["status"] == "not_measured":  # amendments 1 and 20: no number, only what is missing
            print(f"{'':9s} recall and F1 not measured (loss points outside the map {r.get('misses')}, at least 10 needed, "
                  f"and a 95 % floor of at least half the estimate)")
        else:
            print(f"{'':9s} recall {r['value']} ({r['status']}; 95 % floor {r.get('floor')}; loss points outside the map "
                  f"{r.get('misses')})  sample {c.get('sample')}")
        print(f"{'':9s} points: correct {c['correct']}, false alarms {c['false_alarms']}, misses {c['misses']}, "
              f"correct negatives {c.get('correct_negatives')}, unclear inside the map {c.get('uncertain')}, unclear outside {c.get('uncertain_outside')}")
    print("agreement:", out["agreement"])
    print("labels:", out["label_source"], "S7 by people:", out["s7_labelled_by_people"], "year:", out["year_agreement"], "cause:", out["cause_agreement"])
    for line in out["limitations"]:
        print("limit:", line)


def cmd_serve(args):
    import subprocess
    import sys

    env = {**__import__("os").environ, "PYTHONPATH": f"pipeline{__import__('os').pathsep}."}
    subprocess.run([sys.executable, "-m", "uvicorn", "server.app:app", "--host", "127.0.0.1", "--port", str(args.port)],
                   cwd=config.ROOT, env=env)


def main():
    import sys

    for stream in (sys.stdout, sys.stderr):  # "≥", "–" on a cp1251 / cp866 console: print, never crash
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(prog="archa")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("level", help="L2A or L1C for July-August 2018").set_defaults(func=cmd_level)
    b = sub.add_parser("baseline", help="P0 baseline exports to Earth Engine assets")
    b.add_argument("--level", choices=["L1C", "L2A"], required=True)
    b.add_argument("areas", nargs="+", choices=["tuning", "bostanlyk", "zaamin"])
    b.set_defaults(func=cmd_baseline)
    sl = sub.add_parser("sample-loss", help="loss validation KML from the frozen baseline, and the tuning set")
    sl.add_argument("--start-id", type=int, default=154)
    sl.add_argument("--seed", type=int, default=7)
    sl.set_defaults(func=cmd_sample_loss)
    si = sub.add_parser("sample-improved", help="extra loss points inside the improved version (stratum 6)")
    si.add_argument("--start-id", type=int, default=252)
    si.add_argument("--bostanlyk", type=int, default=20)
    si.add_argument("--zaamin", type=int, default=10)
    si.add_argument("--seed", type=int, default=11)
    si.add_argument("--version", choices=["v2", "v3"], default="v2")
    si.set_defaults(func=cmd_sample_improved)
    pa = sub.add_parser("patches", help="yearly series: --stage raster (20 m image asset), then --stage table (per-patch means)")
    pa.add_argument("--stage", choices=["raster", "table"], required=True)
    pa.add_argument("areas", nargs="+", choices=["tuning", "bostanlyk", "zaamin"])
    pa.set_defaults(func=cmd_patches)
    pr = sub.add_parser("process", help="download patch tables and compute year, cause, flags, priority")
    pr.add_argument("areas", nargs="+", choices=["tuning", "bostanlyk", "zaamin"])
    pr.add_argument("--forest", action="store_true", help="also compute forest areas per unit from the P0 assets")
    pr.add_argument("--version", choices=["v2", "v3"], default="v3", help="which patch tables to read")
    sub.add_parser("v3-export", help="queue the v3 loss raster and v3 patch tables").set_defaults(func=cmd_v3_export)
    sub.add_parser("v2-export", help="queue the v2 loss rasters (improved_<district>, the funnel's 2,299 ha)").set_defaults(func=cmd_v2_export)
    w = sub.add_parser("wait", help="wait until the queued Earth Engine batch tasks are done (exit 1 if one failed)")
    w.add_argument("--prefix", default="archa_", help="task descriptions to watch (default archa_)")
    w.add_argument("--hours", type=float, default=24, help="only tasks created in the last N hours (default 24)")
    w.add_argument("--every", type=int, default=60, help="seconds between checks (default 60)")
    w.add_argument("--timeout-h", type=float, default=12, help="give up after N hours (default 12)")
    w.set_defaults(func=cmd_wait)
    pr.set_defaults(func=cmd_process)
    s = sub.add_parser("sample-types", help="map-independent validation KML")
    s.add_argument("--zaamin", type=int, default=6, help="points per stratum in Zaamin")
    s.add_argument("--bostanlyk", type=int, default=11, help="points per stratum in Bostanlyk")
    s.add_argument("--seed", type=int, default=42)
    s.set_defaults(func=cmd_sample_types)
    sc = sub.add_parser("score", help="accuracy report from the committed labels (results/validation.json)")
    sc.add_argument("--resample", action="store_true", help="re-read the map values at the points from Earth Engine first")
    sc.add_argument("--out", type=__import__("pathlib").Path, default=None, help="write here instead of results/validation.json")
    sc.set_defaults(func=cmd_score)
    sv = sub.add_parser("serve", help="start the local web app on 127.0.0.1")
    sv.add_argument("--port", type=int, default=8000)
    sv.set_defaults(func=cmd_serve)
    args = p.parse_args()
    if args.cmd not in ("serve", "score"):
        init_ee()
    args.func(args)


if __name__ == "__main__":
    main()
