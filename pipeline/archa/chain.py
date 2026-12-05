"""Run the rest of the baseline chain unattended (logs one line per step; Earth Engine tasks run on Google's servers).

1. When p0_<district> is exported, queue its patch-series table.
2. When both P0 assets exist, draw the loss validation sample and the tuning set (KML for labellers).
3. When both patch tables exist, compute year, cause, flags, priority and the statistics.
Usage: PYTHONPATH=pipeline python -m archa.chain
"""
import subprocess
import sys
import time

import ee

from . import aoi, config, patches

DONE = {"COMPLETED", "FAILED", "CANCELLED"}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def task_state(description):
    tasks = [t for t in ee.data.getTaskList() if t.get("description") == description]
    return tasks[0]["state"] if tasks else None  # newest first


def run_cli(*args):
    log("RUN archa", *args)
    r = subprocess.run([sys.executable, "-W", "ignore", "-m", "archa.cli", *args], cwd=config.ROOT,
                       capture_output=True, text=True, env={**__import__("os").environ, "PYTHONPATH": "pipeline"})
    for line in (r.stdout + r.stderr).splitlines():
        if "warn" not in line.lower():
            log("  ", line)
    return r.returncode == 0


def main():
    ee.Initialize(project=config.EE_PROJECT)
    queued, sampled = set(), False
    deadline = time.time() + 5 * 3600
    while time.time() < deadline:
        states = {n: task_state(f"archa_p0_{n}") for n in ("bostanlyk", "zaamin")}
        for n, s in states.items():
            if s == "FAILED":
                log("P0 FAILED for", n)
                return 1
            if s == "COMPLETED" and n not in queued:
                tid = patches.export_series(n, aoi.district(n.capitalize()), config.LEVEL)
                queued.add(n)
                log("queued patch series for", n, tid)
        if not sampled and all(s == "COMPLETED" for s in states.values()):
            sampled = run_cli("sample-loss")
            log("LOSS KML READY" if sampled else "sample-loss FAILED")
        pstates = {n: task_state(f"archa_patches_{n}") for n in queued}
        if len(queued) == 2 and all(s in DONE for s in pstates.values()):
            if any(s != "COMPLETED" for s in pstates.values()):
                log("patch series failed:", pstates)
                return 1
            ok = run_cli("process", "bostanlyk", "zaamin", "--forest")
            log("RESULTS READY" if ok else "process FAILED")
            return 0 if ok else 1
        time.sleep(30)
    log("timeout")
    return 1


if __name__ == "__main__":
    sys.exit(main())
