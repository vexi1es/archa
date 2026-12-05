"""Near-real-time forest alerts on new Sentinel-2 acquisitions (docs/alerts.md).

    python tools/watch_new_scenes.py check   [--district bostanlyk zaamin] [--since YYYY-MM-DD] [--today YYYY-MM-DD] [--no-save]
    python tools/watch_new_scenes.py detect  --date YYYY-MM-DD [--district bostanlyk] [--confirm-date YYYY-MM-DD]
    python tools/watch_new_scenes.py notify  [--send]          (messages of results/alerts/latest.json)
    python tools/watch_new_scenes.py run     [--send]          (check + detect + notify: the scheduled command)
    python tools/watch_new_scenes.py replay  --date YYYY-MM-DD [--district bostanlyk] [--confirm-date YYYY-MM-DD] [--send]

detect, run and replay: by default a site counts only if it is also detected on the previous clear acquisition
(two-date confirmation) and is at least 0.5 ha; --single-date and --min-ha change that.

Run from the repository root. Earth Engine project: $EE_PROJECT (pipeline/archa/config.py).
Telegram: sent ONLY with --send AND both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID set in the environment.
Without --send every command is a dry run (prints the message, writes results/alerts/latest.json).
No .env file is read unless --env-file is given (then only the two TELEGRAM_* lines are taken from it).
"""
import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

from archa import alerts, config  # noqa: E402


def load_env_file(path):
    """Put TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from a KEY=VALUE file into the environment; nothing is printed."""
    import os

    for line in Path(path).read_text(encoding="utf-8").splitlines():
        key, sep, value = line.strip().partition("=")
        if sep and key in ("TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID") and value.strip():
            os.environ[key] = value.strip().strip('"').strip("'")


def init_ee():
    import ee

    ee.Initialize(project=config.EE_PROJECT)
    ee.data.setWorkloadTag("archa-alerts")


def print_check(rows):
    for a in rows:
        share = "-" if a["valid_share"] is None else f"{a['valid_share']:.0%}"
        cover = "-" if a.get("coverage") is None else f"{a['coverage']:.0%}"
        print(f"{a['district']:9s} {a['date']}  tiles {','.join(a['tiles']):23s} forest covered {cover:>4s}, clear {share:>4s}  "
              f"{a['status']}" + (f": {a['reason']}" if a["reason"] else ""))


def cmd_check(args):
    init_ee()
    today = alerts.parse_date(args.today) if args.today else dt.date.today()
    since = alerts.parse_date(args.since) if args.since else None
    rows = alerts.check(args.district, today, since=since, save=not args.no_save)
    print_check(rows)
    if args.out:
        out = ROOT / args.out
        out.parent.mkdir(parents=True, exist_ok=True)
        doc = {"schema": alerts.SCHEMA + "/check", "checked_on": today.isoformat(), "since": args.since,
               "valid_min": alerts.VALID_MIN, "season": alerts.method()["season"], "acquisitions": rows}
        out.write_text(json.dumps(doc, indent=2), encoding="utf-8")
        print("written", out)
    return rows


def detect_many(keys, date, args):
    recs = []
    confirm = alerts.parse_date(args.confirm_date) if getattr(args, "confirm_date", None) else None
    for key in keys:
        t0 = time.time()
        rec = alerts.detect(key, date, two_dates=not args.single_date, confirm_date=confirm, min_ha=args.min_ha)
        funnel = rec["funnel"] and " -> ".join(f"{k} {v['n']}" for k, v in rec["funnel"].items() if k != "known_v3" and v)
        print(f"{rec['district']} {rec['date']}: {rec['status']}, {funnel or ''}, alerts touching v3 {rec['n_known_v3']}, "
              f"clear {rec['valid_share']}, {time.time() - t0:.0f} s" + (f" ({rec['reason']})" if rec["reason"] else ""))
        recs.append(rec)
    return recs


def cmd_detect(args):
    init_ee()
    recs = detect_many(args.district, alerts.parse_date(args.date), args)
    alerts.notify(recs, "detect")


def cmd_replay(args):
    init_ee()
    date = alerts.parse_date(args.date)
    recs = detect_many(args.district, date, args)
    alerts.notify(recs, "replay", send=args.send, stem=f"replay_{date.isoformat()}")


def cmd_run(args):
    init_ee()
    today = dt.date.today()
    rows = alerts.check(args.district, today)
    print_check(rows)
    recs = []
    for a in rows:
        if a["assessable"]:
            recs += detect_many([a["key"]], alerts.parse_date(a["date"]), args)
        else:
            recs.append({"district": a["district"], "key": a["key"], "date": a["date"], "status": "no_assessment",
                         "reason": a["reason"], "valid_share": a["valid_share"], "n_new": 0, "n_known_v3": 0,
                         "mode": "single_date" if args.single_date else "two_dates", "funnel": None,
                         "candidates": [], "known_v3": []})
    if not recs:
        print("no new acquisitions since the last run")
    alerts.notify(recs, "live", send=args.send)


def cmd_notify(args):
    doc = json.loads((alerts.OUT_DIR / "latest.json").read_text(encoding="utf-8"))
    recs = []
    for r in doc["acquisitions"]:  # polygons are read back from the GeoJSON next to it
        if r.get("geojson"):
            feats = json.loads((ROOT / r["geojson"]).read_text(encoding="utf-8"))["features"]
            geo = {f["properties"]["id"]: f["geometry"] for f in feats}
            for c in r["candidates"] + r["known_v3"]:
                c["geometry"] = geo.get(c["id"])
        recs.append(r)
    alerts.notify(recs, doc["mode"], send=args.send)


def main():
    p = argparse.ArgumentParser(prog="watch_new_scenes", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    districts = dict(nargs="+", choices=list(alerts.DISTRICTS), default=list(alerts.DISTRICTS))
    c = sub.add_parser("check", help="list new acquisitions and their clear forest share")
    c.add_argument("--district", **districts)
    c.add_argument("--since", help="list acquisitions after this date instead of the state file")
    c.add_argument("--today", help="pretend today is this date")
    c.add_argument("--no-save", action="store_true", help="do not update data/alerts_state.json")
    c.add_argument("--out", help="also write the list as JSON (path relative to the repository)")
    c.set_defaults(func=cmd_check)
    d = sub.add_parser("detect", help="candidate sites for one acquisition (dry run)")
    d.add_argument("--date", required=True)
    d.add_argument("--district", **districts)
    d.set_defaults(func=cmd_detect)
    r = sub.add_parser("replay", help="detect + notify (dry run) on a past acquisition")
    r.add_argument("--date", required=True)
    r.add_argument("--district", **{**districts, "default": ["bostanlyk"]})
    r.add_argument("--send", action="store_true", help="send to Telegram (needs both variables)")
    r.set_defaults(func=cmd_replay)
    n = sub.add_parser("notify", help="send or print the messages of results/alerts/latest.json")
    n.add_argument("--send", action="store_true", help="send to Telegram (needs both variables)")
    n.set_defaults(func=cmd_notify)
    u = sub.add_parser("run", help="check + detect + notify: the command to schedule every five days")
    u.add_argument("--district", **districts)
    u.add_argument("--send", action="store_true", help="send to Telegram (needs both variables)")
    u.set_defaults(func=cmd_run)
    for sp in (d, r, u):
        sp.add_argument("--single-date", action="store_true", help="no two-date confirmation (noisy)")
        sp.add_argument("--min-ha", type=float, default=alerts.MIN_ALERT_HA, help="size floor of an alert, ha")
    for sp in (d, r):
        sp.add_argument("--confirm-date", help="confirm with this acquisition instead of the previous clear one")
    for sp in (r, n, u):
        sp.add_argument("--env-file", help="read TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from this file (e.g. .env)")
    args = p.parse_args()
    if getattr(args, "env_file", None):
        load_env_file(args.env_file)
    args.func(args)


if __name__ == "__main__":
    main()
