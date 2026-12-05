"""Make the app's tours from the video storyboard, so the two never drift apart.

The designer's storyboard (TEAM/pitch/video/storyboard.json, also a valid tour) is the source. This writes the fields
the app plays (id, url, caption, ms, fly_ms, action) plus `spot` (the storyboard's ring overlays, so the app's
spotlight uses the same data-tour names) into web/public/tour.json; the live-demo tour likewise.

    python tools/sync_tour.py                      # default paths below
    python tools/sync_tour.py --check              # exit 1 if web/public differs from the storyboard
    python tools/sync_tour.py --video <storyboard.json> --demo <tour_demo.json>
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PITCH = Path("D:/Hackathon/UzSpace/TEAM/pitch/video")
FIELDS = ("id", "url", "caption", "ms", "fly_ms", "action", "xfade_ms", "drift", "swipe")  # contract v1 + v2


def app_tour(src):
    out = {"version": src.get("version", 1), "title": src.get("title", "Archa tour"),
           "_generated": "by tools/sync_tour.py from the video storyboard; edit the storyboard, then run it again", "steps": []}
    for s in src.get("steps", []):
        step = {k: s[k] for k in FIELDS if k in s and s[k] is not None}
        rings = [o for o in s.get("overlay") or [] if isinstance(o, dict) and o.get("type") == "ring"]
        spot = []
        for o in rings:
            m = re.search(r"data-tour=[\"']?([\w-]+)", str(o.get("target", "")))
            if m:
                spot.append({"target": m.group(1), "at_ms": int(o.get("at_ms", 0)), **({"ms": int(o["ms"])} if "ms" in o else {})})
        if spot or s.get("spot"):
            step["spot"] = spot or s["spot"]
        # numbers on screen come from the data: flag digits typed into a caption (outside {placeholders})
        # (quantities only: shares, hectares, counts; years and gate numbers are words here)
        text = re.sub(r"\{[^}]*\}", "", step.get("caption", ""))
        typed = [m.strip() for m in re.findall(r"\d[\d,.]*\s*(?:%|ha|sites?|points?)", text)]
        if typed:
            print(f"  note: step {step.get('id')} caption types numbers {typed}; use placeholders (tour_contract.md §3, v2)")
        out["steps"].append(step)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", default=str(PITCH / "storyboard.json"))
    ap.add_argument("--demo", default=str(PITCH / "tour_demo.json"))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    bad = 0
    for src, dst in ((a.video, ROOT / "web/public/tour.json"), (a.demo, ROOT / "web/public/tour_demo.json")):
        p = Path(src)
        if not p.exists():
            print("missing", p)
            continue
        tour = app_tour(json.loads(p.read_text(encoding="utf-8")))
        text = json.dumps(tour, ensure_ascii=False, indent=2) + "\n"
        if a.check:
            same = dst.exists() and json.loads(dst.read_text(encoding="utf-8"))["steps"] == tour["steps"]
            print(("same      " if same else "DIFFERENT ") + f"{dst.name} <- {p.name}")
            bad += not same
        else:
            dst.write_text(text, encoding="utf-8", newline="\n")
            print(f"{dst.relative_to(ROOT)}: {len(tour['steps'])} steps, {sum(s['ms'] for s in tour['steps']) / 1000:.0f} s <- {p}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
