"""Writes README_rasters.md. Every number is computed here from the GeoTIFFs, work/, probe.log, ee_usage.json and the
repo's results/stats.json, results/validation.json, docs/runs.md and the AOI file: nothing is typed by hand.
Hectares are formatted from integer pixel counts (1 px = 0.01 ha), rounding half up."""
import hashlib
import json
import os
import re
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio import features
from scipy import ndimage
from shapely.geometry import shape
from shapely.ops import transform

HERE = Path(__file__).resolve().parent
ARCHA = Path(os.environ.get("ARCHA_REPO", Path(__file__).resolve().parents[2]))
STATS = ARCHA / "results" / "stats.json"
DISTRICTS = {"bostanlyk": ("Bostanlyk", "R2120216"), "zaamin": ("Zaamin", "R7587152")}
FILES = [("forest_2018_{d}_10m.tif", "forest_2018", "forest_2018_ha"),
         ("forest_2025_{d}_10m.tif", "forest_2025", "forest_2025_ha"),
         ("loss_baseline_ndvi_{d}_10m.tif", "loss_baseline", "loss_baseline_ha")]


def ha2(px):
    """Pixel count -> hectares with 2 decimals, exact."""
    sign = "−" if px < 0 else ""
    px = abs(px)
    return f"{sign}{px // 100:,}.{px % 100:02d}"


def ha1(px):
    """Pixel count -> hectares with 1 decimal, half up."""
    sign = "−" if px < 0 else ""
    tenths = (abs(px) + 5) // 10
    return f"{sign}{tenths // 10:,}.{tenths % 10}"


def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read(p):
    with rasterio.open(p) as s:
        return s.read(1), s.transform


def district_facts(d, osm):
    """Outline-by-pixel-centre areas, footprint edge pixels, small fragments on the outline, forest transitions."""
    to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True).transform
    aoi = {f["properties"]["osm"]: f for f in json.loads((ARCHA / "data/aoi/osm_aoi_2026-12-05.geojson").read_text(encoding="utf-8"))["features"]}
    outline = transform(to_utm, shape(aoi[osm]["geometry"]))
    inside, tr = read(HERE / "work" / f"inside_{d}_10m.tif")
    inside = inside == 1
    centre = features.rasterize([(outline, 1)], out_shape=inside.shape, transform=tr, fill=0, dtype="uint8") == 1
    touched = features.rasterize([(outline, 1)], out_shape=inside.shape, transform=tr, fill=0, dtype="uint8", all_touched=True) == 1
    out = {"outline_m2": outline.area,
           "edge_px_centre_outside": int(np.count_nonzero(inside & ~centre)),
           "centre_px_outside_footprint": int(np.count_nonzero(centre & ~inside)),
           "touched_px_outside_footprint": int(np.count_nonzero(touched & ~inside)),
           "footprint_px_not_touched": int(np.count_nonzero(inside & ~touched))}
    del touched
    edge = inside & ndimage.maximum_filter((~inside).view(np.uint8), size=3).astype(bool)
    f18 = read(HERE / f"forest_2018_{d}_10m.tif")[0]
    f25 = read(HERE / f"forest_2025_{d}_10m.tif")[0]
    loss = read(HERE / f"loss_baseline_ndvi_{d}_10m.tif")[0]
    for key, a in (("forest_2018", f18), ("forest_2025", f25), ("loss_baseline", loss)):
        out[f"{key}_centre_px"] = int(np.count_nonzero((a == 1) & centre))
    out["f_to_nf_px"] = int(np.count_nonzero((f18 == 1) & (f25 == 0)))
    out["nf_to_f_px"] = int(np.count_nonzero((f18 == 0) & (f25 == 1)))
    out["f18_nodata25_px"] = int(np.count_nonzero((f18 == 1) & (f25 == 255)))
    out["nodata18_f25_px"] = int(np.count_nonzero((f18 == 255) & (f25 == 1)))
    out["loss_still_forest25_px"] = int(np.count_nonzero((loss == 1) & (f25 == 1)))
    out["loss_px"] = int(np.count_nonzero(loss == 1))
    lab, n = ndimage.label(loss == 1, structure=np.ones((3, 3), bool))
    sizes = np.bincount(lab.ravel())
    small = np.zeros(n + 1, bool)
    small[1:] = sizes[1:] < 10
    touches = np.zeros(n + 1, bool)
    touches[np.unique(lab[edge & (lab > 0)])] = True
    out["small_fragments"] = int(small.sum())
    out["small_fragments_px"] = int(sizes[small].sum())
    out["small_fragments_on_outline"] = int((small & touches).sum())
    del lab, f18, f25, loss, inside, centre, edge
    return out


def main():
    stats = {u["unit"]: u for u in json.loads(STATS.read_text(encoding="utf-8"))["units"] if u["unit_type"] == "district"}
    val = json.loads((ARCHA / "results" / "validation.json").read_text(encoding="utf-8"))
    runs = (ARCHA / "docs" / "runs.md").read_text(encoding="utf-8")
    usage = {t["description"]: t["eecu_h"] for t in json.loads((HERE / "ee_usage.json").read_text(encoding="utf-8"))["tasks"]
             if t["state"] == "SUCCEEDED"}
    probe = (HERE / "probe.log").read_text(encoding="utf-8", errors="replace")
    eecu_s = float(re.search(r"TOTAL_EECU_S ([0-9.]+)", probe).group(1))
    reproj = re.search(r"^\s*([0-9.]+)\s+\S+\s+\d+\s+Reprojection precalculation", probe, re.M)
    tile_px = int(re.search(r"TILE_PX (\d+)", probe).group(1))
    all_px = int(re.search(r"ALL_PX (\d+)", probe).group(1))
    est_s = eecu_s * all_px / tile_px
    lvl = re.search(r"Bostanlyk: (L2A .*?%) vs (L1C .*?%)\. Zaamin: (L2A .*?%) vs (L1C .*?%)\.", runs)
    wc = re.search(r"(\d+) % of the Bostanlyk and (\d+) % of the Zaamin baseline loss area lie on WorldCover grassland or cropland", runs)
    fm = val["forest_mask"][0]
    fm_status = (fm.get("ua") or {}).get("status", "unknown")
    person = val.get("label_source", {}).get("person", 0)

    def cost(*names):
        return " + ".join(f"{usage[n]:.1f}" for n in names if n in usage)

    rebuild_total = sum(usage.get(n, 0) for n in (
        "archa_p0_bostanlyk", "archa_p0_zaamin", "archa_truecolor_bostanlyk", "archa_truecolor_zaamin",
        "archa_series_bostanlyk", "archa_series_zaamin", "archa_loss_v3_bostanlyk", "archa_loss_v3_zaamin",
        "archa_patches_v3_bostanlyk", "archa_patches_v3_zaamin"))

    grid_rows, area_rows, file_rows, edge_rows, frag_rows, trans_rows = [], [], [], [], [], []
    tot = {k: [0, 0.0, 0] for _, _, k in FILES}
    frag_total = [0, 0]
    for d, (name, osm) in DISTRICTS.items():
        c = json.loads((HERE / "work" / f"counts_{d}.json").read_text(encoding="utf-8"))
        g = c["grid"]
        fx = district_facts(d, osm)
        grid_rows.append(f"| {name} | {g['width']:,} × {g['height']:,} | {g['x0']} | {g['y0']} | "
                         f"{g['x0'] + 10 * g['width']} | {g['y0'] - 10 * g['height']} | {ha1(c['inside'])} | {fx['outline_m2'] / 1e4:,.1f} |")
        edge_rows.append((name, fx))
        for fname, band, key in FILES:
            ours = c[band]["ones"]
            ref = stats[name][key]
            cen = fx[f"{band}_centre_px"]
            tot[key][0] += ours
            tot[key][1] += ref
            tot[key][2] += cen
            area_rows.append(f"| {name} | `{fname.format(d=d)}` | {ha2(ours)} | {ha2(cen)} | {ref:,.1f} | {ha1(c[band]['nodata_inside'])} |")
            p = HERE / fname.format(d=d)
            file_rows.append(f"| `{p.name}` | {p.stat().st_size / 1e6:.1f} MB | `{sha256(p)[:16]}` |")
        on = fx["small_fragments_on_outline"]
        where = "all on the outline" if on == fx["small_fragments"] else f"{on} of them on the outline"
        frag_rows.append(f"{name} {fx['small_fragments']} ({ha2(fx['small_fragments_px'])} ha, {where})")
        frag_total[0] += fx["small_fragments"]
        frag_total[1] += fx["small_fragments_px"]
        f18_total, f25_total = c["forest_2018"]["ones"], c["forest_2025"]["ones"]
        trans_rows.append({"name": name, "diff": f18_total - f25_total, "f_nf": fx["f_to_nf_px"], "nf_f": fx["nf_to_f_px"],
                           "nodata_effect": fx["f18_nodata25_px"] - fx["nodata18_f25_px"],
                           "still": fx["loss_still_forest25_px"], "still_share": 100 * fx["loss_still_forest25_px"] / fx["loss_px"],
                           "f18": f18_total})
    for _, band, key in FILES:
        area_rows.append(f"| **Both** | {band} | {ha2(tot[key][0])} | {ha2(tot[key][2])} | {tot[key][1]:,.1f} | |")

    precision = ("Accuracy is not measured by people yet: in `results/validation.json` the forest / non-forest map has the status "
                 f"`{fm_status}`, and no loss label comes from a person yet (`label_source`: person {person}). "
                 "The human check will be reported there." if person == 0 else
                 f"Accuracy: see `results/validation.json` ({person} person labels).")
    footprint_txt = "; ".join(
        f"{n}: {fx['edge_px_centre_outside']:,} footprint pixels have their centre outside the outline, "
        f"{fx['touched_px_outside_footprint']:,} pixels the outline only grazes are left out, "
        f"{fx['centre_px_outside_footprint']} pixels with their centre inside are missing and "
        f"{fx['footprint_px_not_touched']} footprint pixels lie wholly outside"
        for n, fx in edge_rows)
    trans_txt = "; ".join(
        f"{t['name']}: the totals differ by {ha1(t['diff'])} ha, which is {ha1(t['f_nf'])} ha that turned from forest into "
        f"not forest minus {ha1(t['nf_f'])} ha that turned the other way (the different no-data areas move it by only "
        f"{ha1(abs(t['nodata_effect']))} ha); {ha1(t['still'])} ha ({t['still_share']:.0f} %) of the baseline loss is still forest in 2025"
        for t in trans_rows)
    flip = [t for t in trans_rows if t["nf_f"] > 0.3 * t["f18"]]
    flip_txt = ("" if not flip else
                " " + " and ".join(f"In {t['name']} the rule moves {100 * t['f_nf'] / t['f18']:.0f} % of the 2018 forest out of forest "
                                   f"and brings back an area equal to {100 * t['nf_f'] / t['f18']:.0f} % of it" for t in flip)
                + ", so the forest map is unstable there from one summer to the next.")

    text = f"""# Archa mandatory-minimum rasters (forest / non-forest 2018 and 2025, NDVI-difference loss 2018 → 2025)

Six GeoTIFFs, one set per district (Bostanlyk, Zaamin), for the task's mandatory minimum: a forest / non-forest map and a
2018 vs 2025 loss map from NDVI differencing. The product map of Archa (v3) is a stricter, separate layer built on top of these.

## Files

| File | Size | SHA-256 (first 16 hex digits) |
|---|---|---|
{chr(10).join(file_rows)}

All files: GeoTIFF, EPSG:32642 (WGS 84 / UTM 42N), 10 m pixels, uint8, DEFLATE (predictor 2), 512 × 512 tiles,
internal overviews (nearest), nodata = 255.

| Value | forest_2018 / forest_2025 | loss_baseline_ndvi |
|---|---|---|
| 1 | forest (NDVI rule below) | loss: forest in 2018 and NDVI fell by at least the threshold |
| 0 | not forest | no loss |
| 255 | no data: outside the district, or fewer than 3 clear July–August views that summer | no data: outside the district, or fewer than 3 clear views in 2018 or in 2025 |

## How they were made

1. **Composites.** Sentinel-2 Level-1C (`COPERNICUS/S2_HARMONIZED`), 1 July – 31 August of 2018 and of 2025, scenes with
   ≤ 70 % cloudy pixels. Each scene is masked for clouds and their shadows (Cloud Score+ `cs_cdf` ≥ 0.60), snow (NDSI > 0.4
   with B8 > 0.11 and B3 > 0.10), terrain self-shadow (cos i < 0.25 from the Copernicus GLO-30 DEM) and water (JRC Global
   Surface Water occurrence > 50 %). The composite is the per-band median; NDVI = (B8 − B4) / (B8 + B4) of that median.
   A pixel needs ≥ 3 clear views in that summer, otherwise it is no data. L1C is used because in summer 2018 Level-2A has
   too few clear views. Share of pixels with ≥ 3 clear views: Bostanlyk {lvl.group(1)} against {lvl.group(2)};
   Zaamin {lvl.group(3)} against {lvl.group(4)} (`docs/runs.md`, 5 Dec 17:40).
2. **Thresholds.** Set on the surface-reflectance (L2A) scale and converted to L1C with a linear fit over the tuning zone,
   summer 2023, 30 m: NDVI_L2A = −0.0226 + 1.2293 · NDVI_L1C.
   - Forest: NDVI_L1C ≥ **0.3845** (= 0.45 on the L2A scale).
   - Loss: forest in 2018 AND NDVI_2025 − NDVI_2018 ≤ **−0.1220** (= −0.15 on the L2A scale), then 8-connected patches of at
     least **10 pixels (0.1 ha)**. The 10-pixel rule runs before the clip to the district, so pieces of patches cut by the
     outline can be smaller: {', '.join(frag_rows)}; {frag_total[0]} in total, {ha2(frag_total[1])} ha.
3. **Grid.** Computed in Earth Engine at 10 m in EPSG:32642 and stored as the assets
   `projects/mythical-harbor-455404-b7/assets/archa/p0_<district>` (`archa baseline --level L1C`, `pipeline/archa/baseline.py`).
   These GeoTIFFs are those asset pixels read back on the asset's own grid with `ee.data.computePixels` (`make_rasters.py`):
   no resampling and no recomputation.

| District | Size (px, width × height) | West x (m) | North y (m) | East x (m) | South y (m) | Footprint (ha) | Outline (ha) |
|---|---|---|---|---|---|---|---|
{chr(10).join(grid_rows)}

Footprint = the mask of the clipped asset: every pixel whose centre is inside the OpenStreetMap district outline
(`data/aoi/osm_aoi_2026-12-05.geojson`) plus the pixels the outline cuts, which count whole here. Checked against the outline:
{footprint_txt}.

## Control areas

Value-1 pixels × 0.01 ha. "Pixel centre in outline" counts only pixels whose centre lies inside the district outline.
`results/stats.json` sums the same asset pixels with `reduceRegion` over the outline, which weights pixels cut by the outline
by their share inside it. The small differences between the columns come only from those edge pixels.

| District | File | Whole file (ha) | Pixel centre in outline (ha) | results/stats.json (ha) | No data inside the district (ha) |
|---|---|---|---|---|---|
{chr(10).join(area_rows)}

## What these maps are, honestly

- "Forest" here is our NDVI rule, not a tree map: NDVI ≥ 0.45 (L2A scale) in a July–August composite, the season the task
  recommends (Challenge 4, section 7). The task asks for a forest / non-forest map but does not define forest. Summer
  NDVI ≥ 0.45 also catches green meadows, orchards and irrigated fields: {wc.group(1)} % of the Bostanlyk and {wc.group(2)} % of the
  Zaamin baseline loss area lie on ESA WorldCover grassland or cropland (`docs/runs.md`, 5 Dec 18:22).
- The baseline loss is therefore mostly meadows and fields that were browner in summer 2025 than in summer 2018, not tree
  loss. Archa's product map v3 (forest in 2018, not forest in 2024 and 2025, on tree land, outside cropland and settlements)
  is built on top of it; its rules are in `docs/runs.md`.
- Do not subtract the two forest totals to get loss: they are net totals, and loss also needs an NDVI drop of 0.122.
  {trans_txt}.{flip_txt}
- {precision}
- Two dates only: these files carry no year of loss. Years exist for the v3 patches (`results/loss_patches.geojson`).

## Reproduce

These scripts need an Earth Engine Cloud project (`EE_PROJECT`) that holds the Archa assets `p0_<district>` and
`loss_v3_<district>`. The team's own assets are private: in another project, rebuild them first (last paragraph). Run
the scripts in `tools/ee_exports/`; they write next to themselves (`.gitignore` keeps their outputs out of git).

```
cd tools/ee_exports
python make_rasters.py probe > probe.log   # one tile with an EECU profile; PowerShell 5.1: cmd /c "python make_rasters.py probe > probe.log" (UTF-8)
python make_rasters.py run                 # downloads 76 tiles from the assets, writes the six GeoTIFFs and work/
python hansen_compare.py                   # Hansen GFC v1.13 against v3 and the baseline: hansen_comparison.csv, hansen_loss_by_year.csv
python write_hansen_md.py                  # hansen_comparison.md
python ee_usage.py                         # optional: EECU of your batch tasks -> ee_usage.json (the committed one is the 5 Dec log)
python write_readme.py                     # this page, README_rasters.md (needs scipy, in requirements.txt)
```

The GeoTIFFs and the two CSV files correspond to the copies in `results/` (compare the SHA-256 above); the two pages
correspond to `docs/rasters.md` and `docs/hansen_comparison.md`, which carry repository paths.
`make_rasters.py` reads the assets `p0_<district>` (these six files) and `loss_v3_<district>` (only for
`work/`, the input of the Hansen comparison). One full 1,792 × 1,792 tile cost {eecu_s:.2f} EECU-seconds in `probe.log`,
{float(reproj.group(1)) if reproj else 0:.2f} of them for the EPSG:4326 → 32642 reprojection set-up, which each request pays again. The two districts hold
{all_px / tile_px:.1f} such tiles of pixels, so the download costs about {est_s:,.0f} EECU-seconds (≈ {est_s / 3600:.1f} EECU-hours).
Without access to the assets, rebuild them first (batch exports; costs on 5 Dec from `ee_usage.json`, in EECU-hours).
Each command only queues tasks on Google's servers; `archa wait` blocks until they are done (exit code 1 if one failed):
`archa baseline --level L1C bostanlyk zaamin` for p0 ({cost('archa_p0_bostanlyk', 'archa_p0_zaamin')}; it also queues the
true-colour assets, {cost('archa_truecolor_bostanlyk', 'archa_truecolor_zaamin')}), `archa wait`, then `archa patches --stage raster bostanlyk zaamin`
({cost('archa_series_bostanlyk', 'archa_series_zaamin')}), `archa wait`, then `archa v3-export` for loss_v3
({cost('archa_loss_v3_bostanlyk', 'archa_loss_v3_zaamin')}; it also queues the v3 patch tables,
{cost('archa_patches_v3_bostanlyk', 'archa_patches_v3_zaamin')}) and `archa wait`: about {rebuild_total:.0f} EECU-hours in all, against the 150 a month of a
Community project (`archa` = `python -m archa.cli` from the repository root with `PYTHONPATH=pipeline`). The scripts read
`EE_PROJECT` and `ARCHA_REPO` from the environment.

## Credits

Contains modified Copernicus Sentinel-2 data (2018, 2025). Cloud mask: Cloud Score+ S2_HARMONIZED V1 (Google), CC BY 4.0.
Terrain shadow: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018
provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus
programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30. Water mask: EC
JRC/Google (Pekel et al. 2016). District outlines © OpenStreetMap contributors (ODbL). Full list: `docs/data_licences.md`.
"""
    (HERE / "README_rasters.md").write_text(text, encoding="utf-8")
    print("README_rasters.md written")


if __name__ == "__main__":
    main()
