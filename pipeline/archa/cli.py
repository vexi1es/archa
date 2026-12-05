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


def main():
    p = argparse.ArgumentParser(prog="archa")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("level", help="L2A or L1C for July-August 2018").set_defaults(func=cmd_level)
    b = sub.add_parser("baseline", help="P0 baseline exports to Earth Engine assets")
    b.add_argument("--level", choices=["L1C", "L2A"], required=True)
    b.add_argument("areas", nargs="+", choices=["tuning", "bostanlyk", "zaamin"])
    b.set_defaults(func=cmd_baseline)
    s = sub.add_parser("sample-types", help="map-independent validation KML")
    s.add_argument("--zaamin", type=int, default=6, help="points per stratum in Zaamin")
    s.add_argument("--bostanlyk", type=int, default=11, help="points per stratum in Bostanlyk")
    s.add_argument("--seed", type=int, default=42)
    s.set_defaults(func=cmd_sample_types)
    args = p.parse_args()
    init_ee()
    args.func(args)


if __name__ == "__main__":
    main()
