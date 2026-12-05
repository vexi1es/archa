"""Writes hansen_comparison.md from work/hansen_compare_raw.json and the repo's results/validation.json.
Every number on the page, the findings included, is computed here: rerun after hansen_compare.py."""
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
ARCHA = Path(os.environ.get("ARCHA_REPO", Path(__file__).resolve().parents[2]))
HA = 0.01


def pct(k, n):
    if not n:
        return "–"
    if k == n:
        return "100 %"
    v = 100 * k / n
    if v == 0:
        return "0 %"
    if v >= 99.95:
        return "> 99.9 %"
    return f"{v:.2f} %" if v < 1 else f"{v:.1f} %"


def ha(px):
    return f"{px * HA:,.2f}"


def main():
    raw = json.loads((HERE / "work" / "hansen_compare_raw.json").read_text(encoding="utf-8"))
    val = json.loads((ARCHA / "results" / "validation.json").read_text(encoding="utf-8"))
    rows, facts, by_year = raw["rows"], raw["facts"], raw["by_year"]
    order = {"Bostanlyk": 0, "Zaamin": 1, "Both": 2}

    def pick(years, tcmin=None):
        rs = [r for r in rows if r["hansen_years"] == years and (tcmin is None or r["hansen_treecover2000_min"] == tcmin)]
        return sorted(rs, key=lambda r: (r["hansen_treecover2000_min"], order[r["district"]], r["our_map"] != "v3"))

    def get(district, years, tcmin, m):
        return next(r for r in rows if (r["district"], r["hansen_years"], r["hansen_treecover2000_min"], r["our_map"]) == (district, years, tcmin, m))

    def table(rs):
        out = ["| District | Hansen tree cover 2000 | Hansen loss (ha) | Our map | Our loss (ha) | Overlap (ha) | Overlap / ours | Overlap / Hansen | Ours within 30 m of Hansen loss |",
               "|---|---|---|---|---|---|---|---|---|"]
        for r in rs:
            out.append(f"| {r['district']} | ≥ {r['hansen_treecover2000_min']} % | {ha(r['hansen_px'])} | {r['our_map']} | {ha(r['ours_px'])} | "
                       f"{ha(r['overlap_px'])} | {pct(r['overlap_px'], r['ours_px'])} | {pct(r['overlap_px'], r['hansen_px'])} | "
                       f"{pct(r['ours_near_px'], r['ours_px'])} |")
        return "\n".join(out)

    def year_table():
        out = ["| District | Hansen years | Tree cover 2000 | Overlap pixels with a v3 year | Same year | Ours or one earlier | Within ±1 year | v3 patches with a Hansen loss pixel | v3 patches within 30 m |",
               "|---|---|---|---|---|---|---|---|---|"]
        for years in ("2019–2024", "2019–2025"):
            for r in pick(years):
                if r["our_map"] != "v3":
                    continue
                out.append(f"| {r['district']} | {years} | ≥ {r['hansen_treecover2000_min']} % | {r['year_px']:,} | "
                           f"{pct(r['year_exact_px'], r['year_px'])} | {pct(r['year_window_px'], r['year_px'])} | "
                           f"{pct(r['year_within1_px'], r['year_px'])} | {r['patches_with_hansen']}/{r['patches']} | "
                           f"{r['patches_near_hansen']}/{r['patches']} |")
        return "\n".join(out)

    def hansen_year_table():
        out = ["| District | Tree cover 2000 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 |", "|---|---|---|---|---|---|---|---|---|"]
        for d in ("Bostanlyk", "Zaamin"):
            for tcmin in (10, 30):
                vals = [r["hansen_loss_ha"] for r in by_year if r["district"] == d and r["hansen_treecover2000_min"] == tcmin]
                out.append(f"| {d} | ≥ {tcmin} % | " + " | ".join(f"{v:,.2f}" for v in vals) + " |")
        return "\n".join(out)

    # ---------- findings, all computed ----------
    M = "2019–2024"
    b_v3, z_v3, t_v3 = get("Bostanlyk", M, 10, "v3"), get("Zaamin", M, 10, "v3"), get("Both", M, 10, "v3")
    b_bl, z_bl, t_bl = get("Bostanlyk", M, 10, "baseline"), get("Zaamin", M, 10, "baseline"), get("Both", M, 10, "baseline")
    b30, z30 = get("Bostanlyk", M, 30, "v3"), get("Zaamin", M, 30, "v3")

    def years_of(d, tcmin=10, last=2024):
        ys = [(r["hansen_year"], r["hansen_loss_ha"]) for r in by_year
              if r["district"] == d and r["hansen_treecover2000_min"] == tcmin and r["hansen_loss_ha"] > 0 and r["hansen_year"] <= last]
        return ys

    def years_text(d):
        ys = years_of(d)
        if len(ys) == 1:
            return f"all in {ys[0][0]}"
        big = max(ys, key=lambda t: t[1])
        return f"{big[1]:,.2f} ha of it in {big[0]}"

    ov_years = sorted({int(y) for d in ("Bostanlyk", "Zaamin") for y, n in get(d, M, 10, "v3")["overlap_px_by_our_year"].items() if n > 0})
    top = facts["districts"]["Bostanlyk"].get("top_overlap_patches", [])
    top_txt = f"{top[0]['overlap_px']:,} of them are in one {top[0]['area_ha']:.2f} ha patch, {top[0]['id']}" if top else ""
    v3_after = sum(v for y, v in facts["v3_ha_by_year_stats"].items() if int(y) > ov_years[-1]) if ov_years else None
    late_h = [r for r in by_year if r["district"] == "Bostanlyk" and r["hansen_treecover2000_min"] == 10 and r["hansen_year"] >= 2024]
    late_h_ha = sum(r["hansen_loss_ha"] for r in late_h)
    late_h_v3 = sum(r["overlap_v3_ha"] for r in late_h)
    no_hansen_v3 = (t_v3["ours_px"] - t_v3["overlap_px"]) * HA
    person = val.get("label_source", {}).get("person", 0)
    years_label = ", ".join(str(y) for y in ov_years)
    late_txt = ((f"none of Hansen's 2024–2025 loss in Bostanlyk ({late_h_ha:,.2f} ha at ≥ 10 %) is in v3" if late_h_v3 == 0 else
                 f"{late_h_v3:,.2f} of Hansen's {late_h_ha:,.2f} ha of 2024–2025 loss in Bostanlyk is in v3")
                + "; v3 needs the drop to show already in the July–August 2024 composite, so Hansen loss after August 2024 "
                  "cannot be in v3 by design")
    if z_v3["overlap_px"] == 0:
        zaamin_txt = (f"share no pixel with Hansen's {ha(z_v3['hansen_px'])} ha, and "
                      + ("none of them lies within 30 m of it" if z_v3["patches_near_hansen"] == 0 else
                         f"{z_v3['patches_near_hansen']} of them lie within 30 m of it"))
    else:
        zaamin_txt = f"share {ha(z_v3['overlap_px'])} ha with Hansen's {ha(z_v3['hansen_px'])} ha"
    one_year = len(ov_years) == 1
    src = val.get("label_source", {})
    precision_txt = ("`results/validation.json` has no person label yet "
                     f"(`label_source`: person {person}, AI {src.get('ai', 0)}), and the project claims no precision for v3 until the human labels are in"
                     if person == 0 else
                     f"see `results/validation.json` for the precision measured on {person} person labels")
    findings = f"""## Findings

- **Hansen sees little loss in these districts.** For 2019–2024 at tree cover ≥ 10 % it maps {ha(b_v3['hansen_px'])} ha in Bostanlyk
  ({years_text('Bostanlyk')}) and {ha(z_v3['hansen_px'])} ha in Zaamin ({years_text('Zaamin')}), together {ha(t_v3['hansen_px'])} ha:
  {pct(t_v3['hansen_px'], t_v3['ours_px'])} of the area of our product map v3 ({ha(t_v3['ours_px'])} ha) and {pct(t_bl['hansen_px'], t_bl['ours_px'])}
  of the NDVI baseline ({ha(t_bl['ours_px'])} ha). At ≥ 30 % it maps {ha(b30['hansen_px'])} and {ha(z30['hansen_px'])} ha
  ({ha(b30['hansen_px'] + z30['hansen_px'])} ha).
- **Overlap (2019–2024, ≥ 10 %).** v3 contains {ha(t_v3['overlap_px'])} of Hansen's {ha(t_v3['hansen_px'])} ha ({pct(t_v3['overlap_px'], t_v3['hansen_px'])}:
  {pct(b_v3['overlap_px'], b_v3['hansen_px'])} in Bostanlyk, {pct(z_v3['overlap_px'], z_v3['hansen_px'])} in Zaamin); the baseline contains
  {ha(t_bl['overlap_px'])} ha ({pct(t_bl['overlap_px'], t_bl['hansen_px'])}: {pct(b_bl['overlap_px'], b_bl['hansen_px'])} and
  {pct(z_bl['overlap_px'], z_bl['hansen_px'])}). Seen from our side, {no_hansen_v3:,.2f} of v3's {ha(t_v3['ours_px'])} ha
  ({pct(t_v3['ours_px'] - t_v3['overlap_px'], t_v3['ours_px'])}) and {pct(t_bl['ours_px'] - t_bl['overlap_px'], t_bl['ours_px'])} of the baseline
  have no Hansen loss under them.
- **Year agreement is complete{' but rests on one year' if one_year else ''}.** All {t_v3['year_px']:,} overlap pixels ({ha(t_v3['overlap_px'])} ha) get
  the same year from Hansen and from v3 ({pct(t_v3['year_exact_px'], t_v3['year_px'])}). They lie in {t_v3['patches_with_hansen']} of the
  {b_v3['patches']} Bostanlyk patches, all with v3 year{'s' if not one_year else ''} {years_label}; {top_txt}.""" + (f"""
  No v3 loss dated after {ov_years[-1]} ({v3_after:,.2f} ha, `results/stats.json`) overlaps Hansen loss, and {late_txt}.
  Hansen therefore tests our dating for {years_label} only.""" if one_year and v3_after is not None else "") + f"""
- **Zaamin{' has no overlap' if z_v3['overlap_px'] == 0 else ''}.** v3's {z_v3['patches']} patches ({ha(z_v3['ours_px'])} ha) {zaamin_txt};
  the baseline covers {ha(z_bl['overlap_px'])} ha of it.
  The task itself notes that standard global tree-cover masks often under-detect Zaamin's open juniper woodland (Challenge 4,
  section 7), so Hansen is a weak reference there.
- **Not a fully independent check.** One of v3's three alternative tree priors is Hansen `treecover2000` ≥ 30 %
  (`docs/runs.md`, 5 Dec 19:00), so part of the overlap is built in. Neither the v3 rule nor its dating reads Hansen's
  `lossyear` (it only fills the display attributes `hansen_overlap` / `hansen_year`), so the year agreement is independent.
- **Hansen cannot settle v3's precision.** Hansen maps stand-replacing tree-cover loss from Landsat (about 30 m) and, here, only
  where its year-2000 tree cover reached the threshold; v3 patches are small (median {facts['patch_area_median_ha']:.2f} ha,
  {facts['patches_under_0_5_ha']} of {facts['patches_total']} under 0.5 ha). v3 area without Hansen loss is therefore not evidence of
  error, and not evidence of real loss either: {precision_txt}.
"""

    gj_zero = [p["id"] for p in facts["districts"]["Bostanlyk"].get("overlap_patches", []) if not p["geojson_hansen_overlap"]]
    footnote = (f"The patch field `hansen_overlap` in `results/loss_patches.geojson` (a share computed earlier in Earth Engine on the "
                f"20 m series grid) is above zero for {facts['patches_geojson_hansen_overlap_gt0']} patches. "
                + (f"Here, on the 10 m grid, {t_v3['patches_with_hansen']} patches have a Hansen loss pixel; the extra "
                   f"{'one is' if len(gj_zero) == 1 else 'ones are'} {', '.join(gj_zero)}." if gj_zero else ""))
    n = raw["notes"]
    text = f"""# Archa loss maps against Hansen Global Forest Change (v1.13)

**Method and grid, in one line:** all areas are pixel counts on the 10 m EPSG:32642 grid of the Archa Earth Engine assets
(1 px = 0.01 ha) inside each district's asset footprint (the clip mask of the assets; see `README_rasters.md`); our maps
are the asset pixels themselves, and Hansen GFC v1.13 (`UMD/hansen/global_forest_change_2025_v1_13`: `lossyear`,
`treecover2000`; 0.00025° pixels, about 21 m × 28 m here) is read on that grid by nearest neighbour.

- **Hansen loss:** `lossyear` 19–24 (2019–2024, the main comparison: calendar years that fall wholly between our summer-2018
  and summer-2025 composites) and, as an extra, 19–25 (2019–2025, as the Hansen layer in the Archa app; Hansen's 2025 also
  holds loss after our last image, which lowers overlap / Hansen), each with `treecover2000` ≥ 10 % or ≥ 30 %. For v3, whose
  rule also needs the drop in summer 2024, the window ends with the summer-2024 composite.
- **Our maps:** **v3**, the product map, {ha(t_v3['ours_px'])} ha (`loss_v3_<district>` asset); **baseline**, the NDVI-difference
  mask, {ha(t_bl['ours_px'])} ha on this grid ({facts['baseline_ha_stats']:,} ha in `results/stats.json`, which weights pixels cut by
  the outline by their share inside it; see `README_rasters.md`).
- **v3 is not independent of Hansen:** one of its three alternative tree priors for 2018 is Hansen `treecover2000` ≥ 30 %
  (`docs/runs.md`, 5 Dec 19:00; `pipeline/archa/improved.py`), so part of the overlap is built in. Neither the v3 rule
  (`improved.mask_v3`) nor its dating (`process.date_patch`) reads `lossyear`; it only fills the display attributes
  `hansen_overlap` and `hansen_year` of the patches.
- **Overlap** = pixels marked by both. **Within 30 m** = the centre of our pixel is at most 30 m (3 pixels) from the centre of
  a Hansen loss pixel, to allow for Hansen's coarser grid and geolocation.
- **Year:** the v3 year is the patch's break summer: the summer with the largest NDVI drop after which NDVI stays below its
  earlier mean (`pipeline/archa/process.py`, `date_patch`). A v3 year of 2023 means the drop appeared between the 2022 and 2023
  summer composites, so Hansen should say 2022 or 2023 ("ours or one earlier"); a cloudy summer widens this window (patch field
  `year_window`). The baseline has two dates and no year.
- **v3 patches:** `results/loss_patches.geojson` (commit {raw['patches_commit']}), rasterised on the same grid by pixel centre. Check:
  this reproduces the v3 raster exactly (Bostanlyk {n['Bostanlyk']['both_px']:,} of {n['Bostanlyk']['v3_raster_px']:,} px,
  Zaamin {n['Zaamin']['both_px']:,} of {n['Zaamin']['v3_raster_px']:,} px).
- **Files:** `hansen_comparison.csv` (every row below, shares unrounded), `hansen_loss_by_year.csv` (Hansen loss and its overlap
  with our maps by Hansen year), `hansen_compare.py` (method), `make_rasters.py` (inputs), `write_hansen_md.py` (writes this page).

## Main comparison: Hansen loss 2019–2024

{table(pick('2019–2024'))}

## Extra: Hansen loss 2019–2025 (as the Hansen layer in the app)

{table(pick('2019–2025'))}

## Year agreement on the overlap (v3)

{year_table()}

{footnote}

## Hansen loss by year inside each district (ha)

{hansen_year_table()}

The overlap of each Hansen year with v3 and with the baseline is in `hansen_loss_by_year.csv`.

{findings}
## Credits

Hansen Global Forest Change v1.13: Hansen/UMD/Google/USGS/NASA (Hansen et al. 2013), CC BY 4.0. Our maps contain modified
Copernicus Sentinel-2 data (2018–2025). District outlines © OpenStreetMap contributors (ODbL). Full list: `docs/data_licences.md`.
"""
    (HERE / "hansen_comparison.md").write_text(text, encoding="utf-8")
    print("hansen_comparison.md written")


if __name__ == "__main__":
    main()
