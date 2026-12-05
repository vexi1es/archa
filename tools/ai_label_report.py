"""Summarise a blind AI-labelling run: A/B agreement, final labels per stratum, precision with a Wilson interval.

Usage: python tools/ai_label_report.py <workflow result json> <key.csv> <out labels csv>
"""
import collections
import csv
import html
import json
import math
import sys

FIELDS = ["point_id", "class_2025", "class_2018", "sublabel", "crown_cover", "loss_2018_2025", "loss_year", "loss_cause",
          "imagery_source", "imagery_dates", "confidence", "labeler", "comment"]


def wilson(k, n, z=1.96):
    if n == 0:
        return None, None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def kappa(pairs):
    n = len(pairs)
    po = sum(a == b for a, b in pairs) / n
    ca, cb = collections.Counter(a for a, _ in pairs), collections.Counter(b for _, b in pairs)
    pe = sum(ca[c] * cb[c] for c in set(ca) | set(cb)) / n / n
    return po, (po - pe) / (1 - pe) if pe < 1 else 1.0


def main():
    res_path, key_path, out_path = sys.argv[1:4]
    data = json.load(open(res_path, encoding="utf-8"))
    res = data["result"] if isinstance(data, dict) else data
    key = {r["blind_id"]: r for r in csv.DictReader(open(key_path, encoding="utf-8"))}
    un = lambda x: html.unescape(x) if isinstance(x, str) else x
    pairs = [(r["a"]["loss_2018_2025"], r["b"]["loss_2018_2025"]) for r in res if r.get("a") and r.get("b")]
    po, k = kappa(pairs)
    print(f"A vs B on loss: agreement {po:.2f}, kappa {k:.2f}; adjudicated {sum(1 for r in res if r.get('adjudicated'))} of {len(res)}")
    rows = []
    for r in res:
        f, kk = r["final"], key[r["id"]]
        rows.append({"point_id": kk["point_id"], "class_2025": f["class_2025"], "class_2018": f["class_2018"], "sublabel": un(f["sublabel"]),
                     "crown_cover": un(f["crown_cover"]), "loss_2018_2025": f["loss_2018_2025"], "loss_year": f["loss_year"],
                     "loss_cause": f["loss_cause"], "imagery_source": "esri_wayback", "imagery_dates": f["panel_dates"],
                     "confidence": f["confidence"], "labeler": "claude_blind", "comment": un(f["comment"]),
                     "blind_id": r["id"], "role": kk["role"], "district": kk["district"], "agreed_first_round": r.get("agreed")})
    with open(out_path, "w", newline="", encoding="utf-8") as fo:
        w = csv.DictWriter(fo, fieldnames=FIELDS + ["blind_id", "role", "district", "agreed_first_round"])
        w.writeheader()
        w.writerows(rows)
    for group in sorted({(x["role"], x["district"]) for x in rows}):
        sub = [x for x in rows if (x["role"], x["district"]) == group]
        c = collections.Counter(x["loss_2018_2025"] for x in sub)
        lo, hi = wilson(c["yes"], c["yes"] + c["no"])
        ci = f"{lo:.0%}-{hi:.0%}" if lo is not None else "n/a"
        print(group, dict(c), f"share yes among decided: {c['yes']}/{c['yes'] + c['no']} (95% Wilson {ci})")
    for x in rows:
        if x["loss_2018_2025"] == "yes":
            print("  yes:", x["point_id"], x["district"], x["loss_year"], x["loss_cause"], "|", x["comment"])


if __name__ == "__main__":
    main()
