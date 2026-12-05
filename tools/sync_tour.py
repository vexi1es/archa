"""Make the app's tours from the video storyboard, so the two never drift apart.

The designer's storyboard (storyboard.json in the team's pitch folder, also a valid tour) is the source. The pitch
folder is kept outside the repository: by default ../TEAM/pitch/video next to the checkout, or the folder named by
ARCHA_PITCH_DIR; without it the committed web/public/tour.json stays as it is. This writes the fields
the app plays (id, url, caption, ms, fly_ms, action) plus `spot` (the storyboard's ring overlays, so the app's
spotlight uses the same data-tour names) into web/public/tour.json; the live-demo tour likewise.

    python tools/sync_tour.py                      # default paths below
    python tools/sync_tour.py --check              # exit 1 if web/public differs from the storyboard
    python tools/sync_tour.py --video <storyboard.json> --demo <tour_demo.json>
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PITCH = Path(os.environ.get("ARCHA_PITCH_DIR") or ROOT.parent / "TEAM" / "pitch" / "video")
FIELDS = ("id", "url", "caption", "ms", "fly_ms", "action", "xfade_ms", "drift", "swipe", "scroll_to")  # contract v1 + v2


PENDING = "People are checking random points inside the map, blind"
KNOWN = re.compile(r"^(sites|ha|ha_1|all_sites|all_ha|all_ha_1|baseline_ha|v2_ha|false_alarm|human\.(k|n|ci|tier_high_k|tier_high_n|tier_other_k|tier_other_n)|alerts\.(n_new|n_new_word)|headline\.[a-z0-9_]+"
                   r"|patch\.(id|area|year|cause_label|district)|group\.[a-z_]+\.(ha|sites|pct))$")
BRACKETS = {"[k]": "{human.k}", "[n]": "{human.n}", "[lo–hi]": "{human.ci}", "[lo-hi]": "{human.ci}"}


def problems(tour):
    """Text that must never reach the screen: square-bracket placeholders and unknown {placeholders}."""
    out = []
    for st in tour["steps"]:
        texts = [st.get("caption", ""), st.get("url", "")]
        for v in (st.get("variants") or {}).values():
            texts += [v.get("caption", ""), v.get("url", "")]
        for t in texts:
            if "[" in t or "]" in t:
                out.append(f"{st.get('id')}: bracket text {t!r}")
            for k in re.findall(r"\{([^}]*)\}", t):
                if not KNOWN.match(k):
                    out.append(f"{st.get('id')}: unknown placeholder {{{k}}}")
            if t.count("{") != t.count("}"):
                out.append(f"{st.get('id')}: unbalanced braces {t!r}")
    return out


def app_tour(src):
    out = {"version": src.get("version", 1), "title": src.get("title", "Archa tour"),
           "_generated": "by tools/sync_tour.py from the video storyboard; edit the storyboard, then run it again", "steps": []}
    for s in src.get("steps", []):
        step = {k: s[k] for k in FIELDS if k in s and s[k] is not None}
        for a, b in BRACKETS.items():
            step["caption"] = step.get("caption", "").replace(a, b)
        variants = {k: {f: v[f] for f in ("url", "caption", "skip", "ms") if f in v}
                    for k, v in (s.get("variants") or {}).items() if k in ("pending", "result") and isinstance(v, dict)}
        for v in variants.values():
            for a, b in BRACKETS.items():
                if "caption" in v:
                    v["caption"] = v["caption"].replace(a, b)
        # a people's number without variants: add the pending sentence, true tonight
        if "{human." in step.get("caption", "") and not variants:
            variants = {"pending": {"caption": PENDING}, "result": {"caption": step["caption"]}}
        # the false-alarm site is chosen by rule on the server (/api/tour/state), never typed in
        if step.get("id") == "false-alarm" and "result" in variants:
            variants["result"]["url"] = re.sub(r"patch=[^&]*", "patch={false_alarm}", variants["result"].get("url", step["url"]))
        if variants:
            step["variants"] = variants
            # what is on screen before the variant is chosen must be true as well
            if "pending" in variants and not variants["pending"].get("skip"):
                step["caption"] = variants["pending"].get("caption", step["caption"])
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
            print(f"storyboard not found: {p} (set ARCHA_PITCH_DIR or pass --video / --demo); {dst.name} left as it is")
            continue
        tour = app_tour(json.loads(p.read_text(encoding="utf-8")))
        text = json.dumps(tour, ensure_ascii=False, indent=2) + "\n"
        bad_text = problems(tour)
        for b in bad_text:
            print("  PROBLEM", dst.name, b)
        bad += bool(bad_text)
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
