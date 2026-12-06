# Archa loss maps against Hansen Global Forest Change (v1.13)

**Method and grid, in one line:** all areas are pixel counts on the 10 m EPSG:32642 grid of the Archa Earth Engine assets
(1 px = 0.01 ha) inside each district's asset footprint (the clip mask of the assets; see `docs/rasters.md`); our maps
are the asset pixels themselves, and Hansen GFC v1.13 (`UMD/hansen/global_forest_change_2025_v1_13`: `lossyear`,
`treecover2000`; 0.00025° pixels, about 21 m × 28 m here) is read on that grid by nearest neighbour.

- **Hansen loss:** `lossyear` 19–24 (2019–2024, the main comparison: calendar years that fall wholly between our summer-2018
  and summer-2025 composites) and, as an extra, 19–25 (2019–2025, as the Hansen layer in the Archa app; Hansen's 2025 also
  holds loss after our last image, which lowers overlap / Hansen), each with `treecover2000` ≥ 10 % or ≥ 30 %. For v3, whose
  rule also needs the drop in summer 2024, the window ends with the summer-2024 composite.
- **Our maps:** **v3**, the product map, 93.21 ha (`loss_v3_<district>` asset); **baseline**, the NDVI-difference
  mask, 34,315.87 ha on this grid (34,304.8 ha in `results/stats.json`, which weights pixels cut by
  the outline by their share inside it; see `docs/rasters.md`).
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
- **v3 patches:** `results/loss_patches.geojson` (commit fca4ed0), rasterised on the same grid by pixel centre. Check:
  this reproduces the v3 raster exactly (Bostanlyk 8,832 of 8,832 px,
  Zaamin 489 of 489 px).
- **Files:** `results/hansen_comparison.csv` (every row below, shares unrounded), `results/hansen_loss_by_year.csv` (Hansen loss and its overlap
  with our maps by Hansen year), `tools/ee_exports/hansen_compare.py` (method), `tools/ee_exports/make_rasters.py` (inputs), `tools/ee_exports/write_hansen_md.py` (writes this page). Rerun: `cd tools/ee_exports`, then the commands of `docs/rasters.md`, section Reproduce.

## Main comparison: Hansen loss 2019–2024

| District | Hansen tree cover 2000 | Hansen loss (ha) | Our map | Our loss (ha) | Overlap (ha) | Overlap / ours | Overlap / Hansen | Ours within 30 m of Hansen loss |
|---|---|---|---|---|---|---|---|---|
| Bostanlyk | ≥ 10 % | 18.75 | v3 | 88.32 | 10.80 | 12.2 % | 57.6 % | 21.0 % |
| Bostanlyk | ≥ 10 % | 18.75 | baseline | 21,090.73 | 13.24 | 0.06 % | 70.6 % | 0.12 % |
| Zaamin | ≥ 10 % | 5.68 | v3 | 4.89 | 0.00 | 0 % | 0 % | 0 % |
| Zaamin | ≥ 10 % | 5.68 | baseline | 13,225.14 | 2.70 | 0.02 % | 47.5 % | 0.03 % |
| Both | ≥ 10 % | 24.43 | v3 | 93.21 | 10.80 | 11.6 % | 44.2 % | 19.9 % |
| Both | ≥ 10 % | 24.43 | baseline | 34,315.87 | 15.94 | 0.05 % | 65.2 % | 0.09 % |
| Bostanlyk | ≥ 30 % | 17.94 | v3 | 88.32 | 10.58 | 12.0 % | 59.0 % | 20.7 % |
| Bostanlyk | ≥ 30 % | 17.94 | baseline | 21,090.73 | 12.79 | 0.06 % | 71.3 % | 0.12 % |
| Zaamin | ≥ 30 % | 5.68 | v3 | 4.89 | 0.00 | 0 % | 0 % | 0 % |
| Zaamin | ≥ 30 % | 5.68 | baseline | 13,225.14 | 2.70 | 0.02 % | 47.5 % | 0.03 % |
| Both | ≥ 30 % | 23.62 | v3 | 93.21 | 10.58 | 11.4 % | 44.8 % | 19.6 % |
| Both | ≥ 30 % | 23.62 | baseline | 34,315.87 | 15.49 | 0.05 % | 65.6 % | 0.08 % |

## Extra: Hansen loss 2019–2025 (as the Hansen layer in the app)

| District | Hansen tree cover 2000 | Hansen loss (ha) | Our map | Our loss (ha) | Overlap (ha) | Overlap / ours | Overlap / Hansen | Ours within 30 m of Hansen loss |
|---|---|---|---|---|---|---|---|---|
| Bostanlyk | ≥ 10 % | 25.00 | v3 | 88.32 | 10.80 | 12.2 % | 43.2 % | 21.0 % |
| Bostanlyk | ≥ 10 % | 25.00 | baseline | 21,090.73 | 14.02 | 0.07 % | 56.1 % | 0.13 % |
| Zaamin | ≥ 10 % | 5.68 | v3 | 4.89 | 0.00 | 0 % | 0 % | 0 % |
| Zaamin | ≥ 10 % | 5.68 | baseline | 13,225.14 | 2.70 | 0.02 % | 47.5 % | 0.03 % |
| Both | ≥ 10 % | 30.68 | v3 | 93.21 | 10.80 | 11.6 % | 35.2 % | 19.9 % |
| Both | ≥ 10 % | 30.68 | baseline | 34,315.87 | 16.72 | 0.05 % | 54.5 % | 0.09 % |
| Bostanlyk | ≥ 30 % | 21.82 | v3 | 88.32 | 10.58 | 12.0 % | 48.5 % | 20.7 % |
| Bostanlyk | ≥ 30 % | 21.82 | baseline | 21,090.73 | 13.48 | 0.06 % | 61.8 % | 0.12 % |
| Zaamin | ≥ 30 % | 5.68 | v3 | 4.89 | 0.00 | 0 % | 0 % | 0 % |
| Zaamin | ≥ 30 % | 5.68 | baseline | 13,225.14 | 2.70 | 0.02 % | 47.5 % | 0.03 % |
| Both | ≥ 30 % | 27.50 | v3 | 93.21 | 10.58 | 11.4 % | 38.5 % | 19.6 % |
| Both | ≥ 30 % | 27.50 | baseline | 34,315.87 | 16.18 | 0.05 % | 58.8 % | 0.09 % |

## Year agreement on the overlap (v3)

| District | Hansen years | Tree cover 2000 | Overlap pixels with a v3 year | Same year | Ours or one earlier | Within ±1 year | v3 patches with a Hansen loss pixel | v3 patches within 30 m |
|---|---|---|---|---|---|---|---|---|
| Bostanlyk | 2019–2024 | ≥ 10 % | 1,080 | 100 % | 100 % | 100 % | 17/201 | 18/201 |
| Zaamin | 2019–2024 | ≥ 10 % | 0 | – | – | – | 0/25 | 0/25 |
| Both | 2019–2024 | ≥ 10 % | 1,080 | 100 % | 100 % | 100 % | 17/226 | 18/226 |
| Bostanlyk | 2019–2024 | ≥ 30 % | 1,058 | 100 % | 100 % | 100 % | 17/201 | 18/201 |
| Zaamin | 2019–2024 | ≥ 30 % | 0 | – | – | – | 0/25 | 0/25 |
| Both | 2019–2024 | ≥ 30 % | 1,058 | 100 % | 100 % | 100 % | 17/226 | 18/226 |
| Bostanlyk | 2019–2025 | ≥ 10 % | 1,080 | 100 % | 100 % | 100 % | 17/201 | 18/201 |
| Zaamin | 2019–2025 | ≥ 10 % | 0 | – | – | – | 0/25 | 0/25 |
| Both | 2019–2025 | ≥ 10 % | 1,080 | 100 % | 100 % | 100 % | 17/226 | 18/226 |
| Bostanlyk | 2019–2025 | ≥ 30 % | 1,058 | 100 % | 100 % | 100 % | 17/201 | 18/201 |
| Zaamin | 2019–2025 | ≥ 30 % | 0 | – | – | – | 0/25 | 0/25 |
| Both | 2019–2025 | ≥ 30 % | 1,058 | 100 % | 100 % | 100 % | 17/226 | 18/226 |

The patch field `hansen_overlap` in `results/loss_patches.geojson` (a share computed earlier in Earth Engine on the 20 m series grid) is above zero for 16 patches. Here, on the 10 m grid, 17 patches have a Hansen loss pixel; the extra one is BOS-2019-0038.

## Hansen loss by year inside each district (ha)

| District | Tree cover 2000 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 |
|---|---|---|---|---|---|---|---|---|
| Bostanlyk | ≥ 10 % | 16.36 | 0.19 | 0.00 | 0.00 | 0.00 | 2.20 | 6.25 |
| Bostanlyk | ≥ 30 % | 15.73 | 0.19 | 0.00 | 0.00 | 0.00 | 2.02 | 3.88 |
| Zaamin | ≥ 10 % | 0.00 | 0.00 | 0.00 | 5.68 | 0.00 | 0.00 | 0.00 |
| Zaamin | ≥ 30 % | 0.00 | 0.00 | 0.00 | 5.68 | 0.00 | 0.00 | 0.00 |

The overlap of each Hansen year with v3 and with the baseline is in `results/hansen_loss_by_year.csv`.

## Findings

- **Hansen sees little loss in these districts.** For 2019–2024 at tree cover ≥ 10 % it maps 18.75 ha in Bostanlyk
  (16.36 ha of it in 2019) and 5.68 ha in Zaamin (all in 2022), together 24.43 ha:
  26.2 % of the area of our product map v3 (93.21 ha) and 0.07 %
  of the NDVI baseline (34,315.87 ha). At ≥ 30 % it maps 17.94 and 5.68 ha
  (23.62 ha).
- **Overlap (2019–2024, ≥ 10 %).** v3 contains 10.80 of Hansen's 24.43 ha (44.2 %:
  57.6 % in Bostanlyk, 0 % in Zaamin); the baseline contains
  15.94 ha (65.2 %: 70.6 % and
  47.5 %). Seen from our side, 82.41 of v3's 93.21 ha
  (88.4 %) and > 99.9 % of the baseline
  have no Hansen loss under them.
- **Year agreement is complete but rests on one year.** All 1,080 overlap pixels (10.80 ha) get
  the same year from Hansen and from v3 (100 %). They lie in 17 of the
  201 Bostanlyk patches, all with v3 year 2019; 621 of them are in one 8.84 ha patch, BOS-2019-0001.
  No v3 loss dated after 2019 (60.35 ha, `results/stats.json`) overlaps Hansen loss, and none of Hansen's 2024–2025 loss in Bostanlyk (8.45 ha at ≥ 10 %) is in v3; v3 needs the drop to show already in the July–August 2024 composite, so Hansen loss after August 2024 cannot be in v3 by design.
  Hansen therefore tests our dating for 2019 only.
- **Zaamin has no overlap.** v3's 25 patches (4.89 ha) share no pixel with Hansen's 5.68 ha, and none of them lies within 30 m of it;
  the baseline covers 2.70 ha of it.
  The task itself notes that standard global tree-cover masks often under-detect Zaamin's open juniper woodland (Challenge 4,
  section 7), so Hansen is a weak reference there.
- **Not a fully independent check.** One of v3's three alternative tree priors is Hansen `treecover2000` ≥ 30 %
  (`docs/runs.md`, 5 Dec 19:00), so part of the overlap is built in. Neither the v3 rule nor its dating reads Hansen's
  `lossyear` (it only fills the display attributes `hansen_overlap` / `hansen_year`), so the year agreement is independent.
- **Hansen cannot settle v3's precision.** Hansen maps stand-replacing tree-cover loss from Landsat (about 30 m) and, here, only
  where its year-2000 tree cover reached the threshold; v3 patches are small (median 0.20 ha,
  189 of 226 under 0.5 ha). v3 area without Hansen loss is therefore not evidence of
  error, and not evidence of real loss either: only people's blind labels can say that (`docs/ACCURACY_REPORT.md`, section 2; `label_source` in `results/validation.json`), and the project claims no precision for v3 from anything else.

## Credits

Hansen Global Forest Change v1.13: Hansen/UMD/Google/USGS/NASA (Hansen et al. 2013), CC BY 4.0. Our maps contain modified
Copernicus Sentinel-2 data (2018–2025). District outlines © OpenStreetMap contributors (ODbL). Full list: `docs/data_licences.md`.
