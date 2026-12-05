"""Run the rest of the pipeline unattended (one log line per step; Earth Engine tasks run on Google's servers).

1. Wait for the 20 m series rasters of both districts (`archa patches --stage raster`), queued beforehand.
2. Queue the per-patch tables (tuning, Bostanlyk, Zaamin).
3. When the district tables exist, compute year, cause, flags, priority and the statistics.

Every task is watched against an EECU-hour cap so the free quota (150 a month) is not used up by surprise.
Usage: PYTHONPATH=pipeline python -m archa.chain
"""
import subprocess
import sys
import time

import ee

from . import aoi, config, patches

DONE = {"COMPLETED", "FAILED", "CANCELLED"}
KIND = "improved"  # which loss map is vectorised into patches: "improved" (v2) or "baseline"
CAPS = {"archa_series_bostanlyk": 30, "archa_series_zaamin": 12,
        "archa_patches_bostanlyk": 10, "archa_patches_zaamin": 5, "archa_patches_tuning": 4,
        "archa_improved_bostanlyk": 6, "archa_improved_zaamin": 3}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def task(description):
    tasks = [t for t in ee.data.getTaskList() if t.get("description") == description]
    return tasks[0] if tasks else None  # newest first


def eecu_h(t):
    return round((t.get("batch_eecu_usage_seconds") or 0) / 3600, 2)


def caps():
    """EECU-hour caps; data/caps.json, if present, overrides them while the chain runs."""
    f = config.ROOT / "data" / "caps.json"
    try:
        return {**CAPS, **__import__("json").loads(f.read_text(encoding="utf-8"))}
    except (OSError, ValueError):
        return CAPS


def watch(descriptions):
    """Log progress, cancel a task that passes its cap; return {description: state}."""
    states, limits = {}, caps()
    for d in descriptions:
        t = task(d)
        if t is None:
            states[d] = None
            continue
        states[d] = t["state"]
        if t["state"] == "RUNNING" and eecu_h(t) > limits.get(d, 10):
            ee.data.cancelTask(t["id"])
            log("CAP: cancelled", d, "at", eecu_h(t), "EECU-h")
        if t["state"] == "FAILED":
            log("FAILED", d, t.get("error_message"))
    return states


def run_cli(*args):
    log("RUN archa", *args)
    r = subprocess.run([sys.executable, "-W", "ignore", "-m", "archa.cli", *args], cwd=config.ROOT,
                       capture_output=True, text=True, env={**__import__("os").environ, "PYTHONPATH": "pipeline"})
    for line in (r.stdout + r.stderr).splitlines():
        if "warn" not in line.lower():
            log("  ", line)
    return r.returncode == 0


def retire_old_tuning_table():
    """Keep the first (10 m, on-the-fly) tuning table for comparison under another name."""
    old, new = f"{config.ASSET_ROOT}/patches_tuning", f"{config.ASSET_ROOT}/patches_tuning_10m"
    try:
        ee.data.getAsset(old)
    except ee.EEException:
        return
    try:
        ee.data.getAsset(new)
        ee.data.deleteAsset(old)  # a copy is already kept
    except ee.EEException:
        ee.data.renameAsset(old, new)
    log("old tuning table kept as patches_tuning_10m")


def main():
    ee.Initialize(project=config.EE_PROJECT)
    rasters = ["archa_series_bostanlyk", "archa_series_zaamin"]
    tables = ["archa_patches_bostanlyk", "archa_patches_zaamin", "archa_patches_tuning"]
    queued, last_report = False, 0
    deadline = time.time() + 6 * 3600
    while time.time() < deadline:
        rs = watch(rasters)
        if any(s in ("FAILED", "CANCELLED") for s in rs.values()):
            log("series raster stopped:", rs)
            return 1
        if not queued and all(s == "COMPLETED" for s in rs.values()):
            retire_old_tuning_table()
            for name, src in (("bostanlyk", "bostanlyk"), ("zaamin", "zaamin"), ("tuning", "bostanlyk")):
                region = aoi.tuning_zone() if name == "tuning" else aoi.district(name.capitalize())
                log("queued patch table for", name, KIND, patches.export_series(name, region, src, KIND))
            for name in ("bostanlyk", "zaamin"):
                log("queued improved raster for", name, patches.export_improved_raster(name, aoi.district(name.capitalize())))
            queued = True
        if queued:
            ts = watch(tables)
            main_ts = {d: ts[d] for d in tables[:2]}
            if all(s in DONE for s in main_ts.values()):
                if any(s != "COMPLETED" for s in main_ts.values()):
                    log("patch tables failed:", main_ts)
                    return 1
                ok = run_cli("process", "bostanlyk", "zaamin", "--forest")
                log("RESULTS READY" if ok else "process FAILED")
                return 0 if ok else 1
        if time.time() - last_report > 300:
            report = [(t["description"], t["state"], eecu_h(t)) for t in ee.data.getTaskList()[:6]
                      if t.get("state") in ("READY", "RUNNING")]
            log("progress", report)
            last_report = time.time()
        time.sleep(30)
    log("timeout")
    return 1


if __name__ == "__main__":
    sys.exit(main())
