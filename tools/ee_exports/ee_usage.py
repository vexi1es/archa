"""Earth Engine usage of the Cloud project: batch tasks (exact EECU from task metadata) and, if Cloud Monitoring
answers, batch + online EECU for the current month. The project is EE_PROJECT (default: the Archa project).

    python ee_usage.py            -> prints a summary and writes ee_usage.json next to this file

write_readme.py reads ee_usage.json for the costs of the batch exports. The committed ee_usage.json is the log of
5 Dec 2026 (93.95 EECU-hours of batch tasks; Cloud Monitoring answered 403 without billing, so online use is not
measured); a run in your own project replaces it.
"""
import json
import os
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import ee

PROJECT = os.environ.get("EE_PROJECT", "mythical-harbor-455404-b7")
OUT = Path(__file__).with_name("ee_usage.json")


def batch_usage():
    ops = ee.data.listOperations()
    by_month = defaultdict(float)
    rows = []
    for op in ops:
        md = op.get("metadata", {})
        eecu = float(md.get("batchEecuUsageSeconds", 0) or 0)
        created = md.get("createTime", "")
        month = created[:7]
        by_month[month] += eecu
        rows.append({"description": md.get("description"), "state": md.get("state"), "created": created,
                     "updated": md.get("updateTime"), "eecu_h": round(eecu / 3600, 3)})
    rows.sort(key=lambda r: r["created"] or "")
    return {k: round(v / 3600, 2) for k, v in sorted(by_month.items())}, rows


def monitoring_usage():
    """EECU-seconds from Cloud Monitoring, metric earthengine.googleapis.com/project/cpu/usage_time."""
    try:
        from google.auth.transport.requests import AuthorizedSession

        creds = ee.data.get_persistent_credentials()
        s = AuthorizedSession(creds)
        now = datetime.now(timezone.utc)
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        params = {
            "filter": 'metric.type="earthengine.googleapis.com/project/cpu/usage_time"',
            "interval.startTime": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "interval.endTime": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "aggregation.alignmentPeriod": f"{int((now - start).total_seconds()) + 60}s",
            "aggregation.perSeriesAligner": "ALIGN_SUM",
            "aggregation.crossSeriesReducer": "REDUCE_SUM",
            "aggregation.groupByFields": "metric.label.compute_type",
        }
        r = s.get(f"https://monitoring.googleapis.com/v3/projects/{PROJECT}/timeSeries", params=params,
                  headers={"x-goog-user-project": PROJECT}, timeout=60)
        if r.status_code != 200:
            return {"error": f"HTTP {r.status_code}: {r.text[:300]}"}
        out = {}
        for ts in r.json().get("timeSeries", []):
            kind = ts.get("metric", {}).get("labels", {}).get("compute_type", "all")
            total = sum(float(p["value"].get("doubleValue", p["value"].get("int64Value", 0))) for p in ts.get("points", []))
            out[kind] = round(total / 3600, 2)
        return {"since": start.isoformat(), "eecu_h_by_type": out, "total_eecu_h": round(sum(out.values()), 2)}
    except Exception as e:  # noqa: BLE001
        return {"error": repr(e)[:300]}


def main():
    ee.Initialize(project=PROJECT)
    months, rows = batch_usage()
    mon = monitoring_usage()
    res = {"checked_at": datetime.now(timezone.utc).isoformat(), "batch_eecu_h_by_month": months,
           "monitoring": mon, "tasks": rows}
    OUT.write_text(json.dumps(res, indent=1), encoding="utf-8")
    print("batch EECU-h by month:", months)
    print("monitoring:", json.dumps(mon))
    print("tasks:", len(rows))
    for r in rows[-12:]:
        print(r)


if __name__ == "__main__":
    sys.exit(main())
