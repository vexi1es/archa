# Archa mandatory-minimum rasters (forest / non-forest 2018 and 2025, NDVI-difference loss 2018 → 2025)

Six GeoTIFFs, one set per district (Bostanlyk, Zaamin), for the task's mandatory minimum: a forest / non-forest map and a
2018 vs 2025 loss map from NDVI differencing. The product map of Archa (v3) is a stricter, separate layer built on top of these.

## Files

| File | Size | SHA-256 (first 16 hex digits) |
|---|---|---|
| `results/forest_2018_bostanlyk_10m.tif` | 4.8 MB | `491685026f86f984` |
| `results/forest_2025_bostanlyk_10m.tif` | 3.7 MB | `8e00281095d42f65` |
| `results/loss_baseline_ndvi_bostanlyk_10m.tif` | 2.5 MB | `b2f60d9100a6e062` |
| `results/forest_2018_zaamin_10m.tif` | 1.4 MB | `3000d353e8997154` |
| `results/forest_2025_zaamin_10m.tif` | 1.4 MB | `68897b6e55acbaa0` |
| `results/loss_baseline_ndvi_zaamin_10m.tif` | 0.8 MB | `0dbc5c4e79344b90` |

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
   too few clear views. Share of pixels with ≥ 3 clear views: Bostanlyk L2A 6 scenes, 7.5 % against L1C 77 scenes, 97.6 %;
   Zaamin L2A 4 scenes, 6.8 % against L1C 62 scenes, 99.9 % (`docs/runs.md`, 5 Dec 17:40).
2. **Thresholds.** Set on the surface-reflectance (L2A) scale and converted to L1C with a linear fit over the tuning zone,
   summer 2023, 30 m: NDVI_L2A = −0.0226 + 1.2293 · NDVI_L1C.
   - Forest: NDVI_L1C ≥ **0.3845** (= 0.45 on the L2A scale).
   - Loss: forest in 2018 AND NDVI_2025 − NDVI_2018 ≤ **−0.1220** (= −0.15 on the L2A scale), then 8-connected patches of at
     least **10 pixels (0.1 ha)**. The 10-pixel rule runs before the clip to the district, so pieces of patches cut by the
     outline can be smaller: Bostanlyk 134 (4.05 ha, all on the outline), Zaamin 14 (0.45 ha, all on the outline); 148 in total, 4.50 ha.
3. **Grid.** Computed in Earth Engine at 10 m in EPSG:32642 and stored as the assets
   `projects/mythical-harbor-455404-b7/assets/archa/p0_<district>` (`archa baseline --level L1C`, `pipeline/archa/baseline.py`).
   These GeoTIFFs are those asset pixels read back on the asset's own grid with `ee.data.computePixels` (`tools/ee_exports/make_rasters.py`):
   no resampling and no recomputation.

| District | Size (px, width × height) | West x (m) | North y (m) | East x (m) | South y (m) | Footprint (ha) | Outline (ha) |
|---|---|---|---|---|---|---|---|
| Bostanlyk | 13,837 × 12,026 | 548980 | 4684600 | 687350 | 4564340 | 491,937.8 | 491,572.4 |
| Zaamin | 6,478 × 8,200 | 406290 | 4457760 | 471070 | 4375760 | 288,451.4 | 288,270.6 |

Footprint = the mask of the clipped asset: every pixel whose centre is inside the OpenStreetMap district outline
(`data/aoi/osm_aoi_2026-12-05.geojson`) plus the pixels the outline cuts, which count whole here. Checked against the outline:
Bostanlyk: 36,425 footprint pixels have their centre outside the outline, 3,492 pixels the outline only grazes are left out, 0 pixels with their centre inside are missing and 0 footprint pixels lie wholly outside; Zaamin: 18,022 footprint pixels have their centre outside the outline, 1,745 pixels the outline only grazes are left out, 0 pixels with their centre inside are missing and 0 footprint pixels lie wholly outside.

## Control areas

Value-1 pixels × 0.01 ha. "Pixel centre in outline" counts only pixels whose centre lies inside the district outline.
`results/stats.json` sums the same asset pixels with `reduceRegion` over the outline, which weights pixels cut by the outline
by their share inside it. The small differences between the columns come only from those edge pixels.

| District | File | Whole file (ha) | Pixel centre in outline (ha) | results/stats.json (ha) | No data inside the district (ha) |
|---|---|---|---|---|---|
| Bostanlyk | `results/forest_2018_bostanlyk_10m.tif` | 85,590.94 | 85,568.69 | 85,568.8 | 13,241.3 |
| Bostanlyk | `results/forest_2025_bostanlyk_10m.tif` | 53,631.47 | 53,623.29 | 53,623.3 | 10,198.4 |
| Bostanlyk | `results/loss_baseline_ndvi_bostanlyk_10m.tif` | 21,090.73 | 21,082.45 | 21,082.4 | 13,407.3 |
| Zaamin | `results/forest_2018_zaamin_10m.tif` | 35,962.21 | 35,950.95 | 35,950.8 | 187.3 |
| Zaamin | `results/forest_2025_zaamin_10m.tif` | 35,406.91 | 35,397.94 | 35,397.7 | 172.4 |
| Zaamin | `results/loss_baseline_ndvi_zaamin_10m.tif` | 13,225.14 | 13,222.41 | 13,222.4 | 187.3 |
| **Both** | forest_2018 | 121,553.15 | 121,519.64 | 121,519.6 | |
| **Both** | forest_2025 | 89,038.38 | 89,021.23 | 89,021.0 | |
| **Both** | loss_baseline | 34,315.87 | 34,304.86 | 34,304.8 | |

## What these maps are, honestly

- "Forest" here is our NDVI rule, not a tree map: NDVI ≥ 0.45 (L2A scale) in a July–August composite, the season the task
  recommends (Challenge 4, section 7). The task asks for a forest / non-forest map but does not define forest. Summer
  NDVI ≥ 0.45 also catches green meadows, orchards and irrigated fields: 84 % of the Bostanlyk and 90 % of the
  Zaamin baseline loss area lie on ESA WorldCover grassland or cropland (`docs/runs.md`, 5 Dec 18:22).
- The baseline loss is therefore mostly meadows and fields that were browner in summer 2025 than in summer 2018, not tree
  loss. Archa's product map v3 (forest in 2018, not forest in 2024 and 2025, on tree land, outside cropland and settlements)
  is built on top of it; its rules are in `docs/runs.md`.
- Do not subtract the two forest totals to get loss: they are net totals, and loss also needs an NDVI drop of 0.122.
  Bostanlyk: the totals differ by 31,959.5 ha, which is 40,728.8 ha that turned from forest into not forest minus 8,775.7 ha that turned the other way (the different no-data areas move it by only 6.4 ha); 2,939.1 ha (14 %) of the baseline loss is still forest in 2025; Zaamin: the totals differ by 555.3 ha, which is 17,288.2 ha that turned from forest into not forest minus 16,732.1 ha that turned the other way (the different no-data areas move it by only 0.8 ha); 1,178.3 ha (9 %) of the baseline loss is still forest in 2025. In Zaamin the rule moves 48 % of the 2018 forest out of forest and brings back an area equal to 47 % of it, so the forest map is unstable there from one summer to the next.
- Accuracy is not measured by people yet: in `results/validation.json` the forest / non-forest map has the status `not_measured`, and no loss label comes from a person yet (`label_source`: person 0). The human check will be reported there.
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
`work/`, the input of the Hansen comparison). One full 1,792 × 1,792 tile cost 5.24 EECU-seconds in `probe.log`,
1.34 of them for the EPSG:4326 → 32642 reprojection set-up, which each request pays again. The two districts hold
68.4 such tiles of pixels, so the download costs about 358 EECU-seconds (≈ 0.1 EECU-hours).
Without access to the assets, rebuild them first (batch exports; costs on 5 Dec from `ee_usage.json`, in EECU-hours).
Each command only queues tasks on Google's servers; `archa wait` blocks until they are done (exit code 1 if one failed):
`archa baseline --level L1C bostanlyk zaamin` for p0 (16.4 + 5.2; it also queues the
true-colour assets, 7.6 + 3.0), `archa wait`, then `archa patches --stage raster bostanlyk zaamin`
(14.7 + 6.9), `archa wait`, then `archa v3-export` for loss_v3
(1.1 + 0.3; it also queues the v3 patch tables,
2.1 + 0.9) and `archa wait`: about 58 EECU-hours in all, against the 150 a month of a
Community project (`archa` = `python -m archa.cli` from the repository root with `PYTHONPATH=pipeline`). The scripts read
`EE_PROJECT` and `ARCHA_REPO` from the environment.

## Credits

Contains modified Copernicus Sentinel-2 data (2018, 2025). Cloud mask: Cloud Score+ S2_HARMONIZED V1 (Google), CC BY 4.0.
Terrain shadow: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018
provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus
programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30. Water mask: EC
JRC/Google (Pekel et al. 2016). District outlines © OpenStreetMap contributors (ODbL). Full list: `docs/data_licences.md`.
