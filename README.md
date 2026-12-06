# Archa

**Team Archa · Uzspace Hackathon 2026 · Challenge 4: Deforestation Detection**

Archa turns Sentinel-2 summer pictures of Bostanlyk and Zaamin districts (Uzbekistan) into a short list of candidate tree-cover loss sites for 2018–2025, so that a forest inspector knows where to go first. Every site from 0.1 ha has a year, a presumed cause and a field-check priority, and can be exported as GeoJSON, Shapefile, GeoPackage, GeoTIFF or CSV. *Archa* is the local word for juniper.

**In short.** A plain NDVI difference between summer 2018 and summer 2025 flags 34,305 ha as loss, and most of that is meadows and fields. Our rules cut it to 2,299 ha and then to **93.2 ha in 226 sites**: land that had trees in 2018 and stayed bare for two summers in a row. Every cause is presumed from satellite evidence, and every site needs a field check.

![Archa web app: the candidate loss sites of Bostanlyk on the 2025 Sentinel-2 picture, with presumed causes, the list of sites to check and loss by year](docs/img/map.png)

![A site card: 2018 and 2025 pictures, a plain-words summary, the presumed cause and the priority, with the site outlined on the satellite picture](docs/img/site_card.png)

**Quick links:** [run the demo](#6-running-and-reproducing) · [results](results/) · [accuracy report](docs/ACCURACY_REPORT.md) · [headline numbers](#headline-numbers) · [AI disclosure](#7-disclosure-of-ai-assisted-components) · [requirements checklist](#requirements-checklist)

## 1. Team and challenge

Team **Archa**, Uzspace Hackathon 2026 (5–6 December 2026).

We chose **Challenge 4: Deforestation Detection**: satellite monitoring of forest loss and degradation. Our target areas are Bostanlyk district and Zaamin district with Zaamin National Park.

## 2. Team members and roles

| Name | Role |
|---|---|
| Imran | Speaker: presents the project |
| Bobomurod | Research |
| Asad | Labelling, presentation |
| Sodirkhon | Back end (`vexi1es` on GitHub) |
| Azamat | Front end (`zerosky1221` on GitHub) |

In the repository: Sodirkhon runs the pipeline and keeps the repository, and Azamat is responsible for the web app in `web/`. Both worked with an AI coding assistant (section 7). The blind labels were read by Asad (26 points, `labels/people_raw/first_asad.csv`) and Azamat (7 points, `labels/people_raw/first_azamat.csv`, and 20 calibration points, `labels/incoming/labels_azamat_cal_1830.csv`). The rule decisions were taken together.

## 3. Project description and solution

**The problem.** Juniper and other mountain forests cover less than 8 % of Uzbekistan. Under decree UP-177 (26 September 2025), from 2026 illegal tree felling is looked for from space after every calendar year, and each signal has to be investigated on the ground within five days ([Uzcosmos, 2 Oct 2025](https://gov.uz/ru/uzspace/news/view/90291)). There are few people to do it: an eco-police officer in Bostanlyk told UzA that there are only six of them in the district ([UzA, 8 Oct 2026](https://uza.uz/ru/posts/gora-kotoruyu-razdeli_919004)). The standard satellite recipe does not help them much. A plain NDVI difference between summer 2018 and summer 2025 flags 34,305 ha in our two districts, and most of that is meadows and fields that were simply drier in 2025.

**Our solution.** Archa cuts that down to a list that is worth a field trip. It keeps only land that had trees in 2018 and stayed bare for two summers in a row, away from fields and villages. That leaves **226 sites, 93.2 ha**: 201 sites (88.3 ha) in Bostanlyk and 25 sites (4.9 ha) in Zaamin. For each site the web app shows the 2018 and 2025 pictures, the year of the loss, a presumed cause and a field-check priority. Any area or period can be exported for the inspector's own GIS or phone.

The map is a review queue, not a verdict. Nothing here establishes that a clearing was illegal, and every cause stays presumed until someone checks it on the ground.

**What we found.**

- **Construction.** The task names recreational construction among the threats and describes its footprint: tree cover turns into bare soil and then into buildings, NDVI falls, NDBI rises, an OSM road is close. 73 % of the mapped area (139 sites, 68.2 ha) carries exactly that evidence (`cause_group = construction`).
- **Protected areas.** 87 % of the mapped area (81.3 ha in 170 sites) lies inside protected-area outlines from OpenStreetMap, almost all of it in Ugam-Chatkal National Park. The outline says where a site is, not that the clearing is unlawful.
- **Accuracy.** Only people's blind labels count as validation. Where it stands now: <!-- auto:core5-precision -->precision from people: 25 of 27 decided blind points inside the map, preliminary (numbers block)<!-- /auto:core5-precision -->. Recall and F1 from people are not measured. The reasons and the comparison with Hansen are in [Headline numbers](#headline-numbers) and in [`docs/ACCURACY_REPORT.md`](docs/ACCURACY_REPORT.md).

### What it catches and what it misses

- **Caught:** three clusters of `construction` sites in Bostanlyk, at a ski resort, at a hydropower construction site and along a gondola line. We know what they are by their location only; no site visit was made.
- **Missed:** two wildfires reported in the news (`docs/known_events.csv`: date, point, precision, source).
  - Zaamin National Park near Olmali, 1 August 2021, placed by two NASA FIRMS VIIRS hotspots (about ±1 km). Our nearest site, ZAA-2022-0006, is 4.7 km away.
  - Chatkal reserve, 11 July 2023. The report names only sections of the reserve, so the burn can be placed only to about ±12 km. Inside the reserve's OSM outline we have one site, BOS-2021-0052 (0.12 ha, presumed fire, 2021), and nothing in 2022–2025 (`results/loss_by_year_unit.csv`).
  - Why: v3 needs trees by a global tree map in 2018 and NDVI below the forest threshold in both 2024 and 2025. Burnt ground that greens again, and most sparse juniper, drops out.
- **Next step:** a burn-scar layer (dNBR with NASA FIRMS hotspots), checked against these two fires.

Each site card in the app links to Esri World Imagery Wayback for the high-resolution history of the site. Archa does not embed or cache Esri tiles.

## 4. Methodology and data sources

In one sentence: one cloud-masked Sentinel-2 composite per summer, three fixed rules, each stricter than the one before, then a year, a presumed cause and a priority for every site. The maps are computed in Google Earth Engine; everything after that is local Python. In the files a site is called a patch.

### Method

1. **Composites.** Sentinel-2 L1C, 1 July – 31 August of every year 2018–2025. We keep pixels with Cloud Score+ `cs_cdf` ≥ 0.60 and mask snow, water and terrain self-shadow (cos i < 0.25 from the Copernicus DEM) in every scene. A composite pixel is the median of at least 3 clear views (`pipeline/archa/gee/`, `config.py`).
2. **Baseline (the task minimum).** Forest 2018 = summer NDVI ≥ 0.45. Loss = an NDVI drop ≥ 0.15 from 2018 to 2025 inside forest 2018, in patches of at least 10 pixels (0.1 ha, 8-connected). The task gives no NDVI thresholds; these two are ours, set before any label. They are on the L2A scale and converted to L1C (NDVI_L2A = −0.0226 + 1.2293 · NDVI_L1C, fitted on summer 2023; `docs/runs.md` 17:36). Result: 34,305 ha. By this rule the forest area drops from 121,553 ha (2018) to 89,038 ha (2025), and most of that drop is not tree loss: summer NDVI ≥ 0.45 also catches meadows and fields (`docs/rasters.md`).
3. **v2.** The baseline, plus a relative drop of at least 25 %, woody land in 2018 and not cropland: 2,299 ha. This step exists because 84 % (Bostanlyk) and 90 % (Zaamin) of the baseline area lay on WorldCover grassland or cropland (`docs/runs.md` 18:22).
4. **v3, the product.** A pixel is loss when all of this holds (`improved.mask_v3` in `pipeline/archa/improved.py`):
   - it is a baseline loss pixel (forest in 2018, NDVI drop ≥ 0.15 by 2025) with a relative drop ΔNDVI / NDVI_2018 ≤ −25 %;
   - it is not forest in 2025, and in 2024 it was also below the forest threshold, with a drop ≥ 0.15 from 2018 and at least 3 clear views (20 m yearly series);
   - it had trees by a strict prior: Hansen tree cover 2000 ≥ 30 %, or WorldCover 2020 trees, or Dynamic World July–August 2018 P(trees) ≥ 0.5;
   - it is not cropland (WorldCover 2020 cropland or Dynamic World 2018 P(crops) ≥ 0.5);
   - it is not in a 2018 settlement: the mean Dynamic World 2018 P(built) within 100 m (20 m grid) is below 0.15;
   - its patch still has at least 0.1 ha.

   Result: 93.2 ha in 226 patches.
5. **Per patch** (`pipeline/archa/process.py`): year = the break summer (the largest NDVI drop after which NDVI stays at least 0.1 below its earlier mean); presumed cause from NBR, built-up change, FIRMS hotspots and road distance; flags; priority.

**Rules first, labels second.** Each map rule was committed before the labels that checked it: v2 (commit 9acd5d9, 5 Dec 18:25, UTC+5) before the AI labels of its sample S6 (d9a3088, 18:49), and v3 (d9a3088) before the points and AI labels of S7 (2a1e91e, 19:00). The counting rules with sample S8 (57d0bd5, 22:29), the AI tier (6f25ab0, 22:49) and amendments 18–20 (54db35c, 6 Dec 04:27) were committed before any person's label inside v3. One exception: the L1C/L2A rule was committed together with its result (a290066), so git cannot show its order. The clock times in `docs/runs.md` were typed by hand; the record of order is `git log`. v3 was not tuned on labels.

**Why v2 was set aside.** What prompted it was a spot check read by the AI labeller: 0 of 23 decided points were real loss (`docs/runs.md` 19:00). An AI reading is not validation, and this one is a weak witness: where people later read the same points, the AI and the person often disagreed on loss (agreement and kappa are in the numbers block; `docs/ai_usage.md`). The reason we give is the measured one, written down at 18:45 before any label: 1,678 of v2's 2,299 ha drop only in summer 2025, after the greenest summer of the series (median NDVI of Bostanlyk's 2018 tree land 0.496 in 2024, 0.432 in 2025; `docs/runs.md` 18:45). That is where v3's two-summer rule comes from. People also read blind control points inside v2 and outside v3; what they found is in the numbers block ("Controls").

**Parameters**

| Parameter | Value | Why |
|---|---|---|
| Season | 1 Jul – 31 Aug | Task guidance: snow lasts into May–June, grass dries after August |
| Processing level | L1C, all years | Earth Engine's L2A collection gives 7.5 % (Bostanlyk) and 6.8 % (Zaamin) of pixels with ≥ 3 clear views in July–August 2018, L1C 97.6 % and 99.9 % (`docs/runs.md` 17:40) |
| Clear views | ≥ 3 per pixel and summer | A median of fewer views cannot reject a missed cloud |
| Forest NDVI | ≥ 0.45 (L2A) = 0.3845 (L1C) | Set before any label (`results/stats.json` `thresholds`) |
| Loss ΔNDVI | ≤ −0.15 (L2A) = −0.122 (L1C) | Same |
| Minimum patch | 10 pixels = 0.1 ha | The task asks for 0.1–0.5 ha |
| v3 persistence | below the forest NDVI and ΔNDVI ≤ −0.15 (L2A) from 2018, in both 2024 and 2025; ≥ 3 clear views in 2024 | The AI reading of v2 found meadows browned in the single dry summer 2025 |
| v3 settlement mask | mean Dynamic World Jul–Aug 2018 P(built) within 100 m ≥ 0.15 (a built-up density, not a distance buffer) | The AI reading of v2 found yard trees in villages |

### AI models in the data path

The detection rule is not a trained model: it is fixed thresholds on spectral indices plus the rules above. Three pretrained models made by Google touch the data. We trained or tuned none of them.

| Model | What it does here | Code | How its output is used | What it does not do |
|---|---|---|---|---|
| Cloud Score+ S2_HARMONIZED V1 (Google) | Cloud and shadow score of every Sentinel-2 pixel | `pipeline/archa/gee/masks.py` | Pixels with `cs_cdf` < 0.60 are dropped before the summer median | Decide loss |
| Dynamic World V1 (Google, WRI; deep-learning land cover) | Probability of trees, crops, built-up per 10 m pixel | `pipeline/archa/improved.py`, `tools/dw_trees_drop.py` | v3 rule: 2018 P(trees) ≥ 0.5 is one of three tree priors, P(crops) ≥ 0.5 excludes cropland, P(built) marks 2018 settlements; per site `dw_trees_drop` (shown only) | `dw_trees_drop` is in no rule and no accuracy number |
| AlphaEarth Foundations Satellite Embedding V1 Annual (Google, Google DeepMind) | A 64-number summary of each 10 m pixel per year | `tools/embedding_change.py`, `tools/add_ai_evidence.py` | Per site `ai_change` = 1 − cosine similarity 2018 vs 2025; `ai_tier` = high when above the 99th percentile of 150 control pixels of the same district (forest in 2018 by the NDVI rule, outside the baseline loss) (Bostanlyk 0.1347, Zaamin 0.3728; `results/ai_evidence_reference.json`) | Change, filter or rank the map; no label was used to set it |

**What `ai_tier` = "high" means:** a separately trained model, which never saw our NDVI rule, also sees a change at this site. That is the case at 122 of 226 sites, 72.37 ha, all in Bostanlyk (`results/patch_ai_evidence.csv`). **What it does not mean:** that the loss is real. It is a second opinion, not validation; accuracy numbers come only from people's labels.

The tier rule was fixed in `docs/scoring_plan.md` (amendment 17, commit `6f25ab0`, 5 Dec 2026 22:49 UTC+5) before any human label inside v3 was read. The amendment also discloses that its author had seen how other cut-offs split the AI-read labels. People's precision inside each tier is a secondary analysis planned in advance (`labels/point_ai_tier.csv`, `results/validation.json` `v3_precision_by_ai_tier`).

No Zaamin site reaches "high". Zaamin's threshold (0.3728, against 0.1347 in Bostanlyk) is set by its own 150 control pixels, which change more than Bostanlyk's without an NDVI loss (`results/ai_control_pixels.csv`). The control pixels are forest only by the NDVI rule, which also takes in meadows, orchards and irrigated fields, and what they are on the ground was not checked. The low tier in Zaamin says nothing about those sites.

Two other AI uses stay outside every accuracy number: the AI labeller experiment and the AI-read thumbnails of the alert replay (section 7).

### How we differ from the task's data list

- **Sentinel-2 L1C, not L2A.** In the Earth Engine collection `COPERNICUS/S2_SR_HARMONIZED`, July–August 2018 has too few L2A scenes for a 2018 baseline (see the parameter table). Reprocessed L2A for 2018 is published on Copernicus Data Space; we did not download it. This is a deviation from the listed source.
- **Landsat** enters only through Hansen Global Forest Change. **Sentinel-1** is not used; terrain shadow is masked with the Copernicus DEM, as the task allows. **GLAD and RADD** alerts are not used.
- **Month of loss** is not estimated. With July–August composites only, the finest date is "between two summers" (`year_window`).

### Data sources and licences

All map inputs are open data read through Google Earth Engine (noncommercial use). Areas are computed in EPSG:32642 (UTM 42N) at 10 m.

- **Satellite pictures:** Sentinel-2 L1C, July–August 2018–2025, with the Cloud Score+ cloud mask.
- **Terrain and water:** Copernicus DEM GLO-30, JRC Global Surface Water.
- **Tree, crop and built-up priors:** Hansen Global Forest Change, ESA WorldCover, Dynamic World.
- **Evidence for the cause:** NASA FIRMS fire hotspots, OpenStreetMap roads.
- **Outlines:** OpenStreetMap districts and protected areas (snapshot of 5 Dec 2026).
- **Second opinion:** AlphaEarth Foundations satellite embeddings.
- **Reference for the labels:** Esri World Imagery Wayback and Google Earth Pro, viewed only, not stored here.

<details>
<summary>Every source with its Earth Engine ID, period, resolution, licence and credit</summary>

| Source (Earth Engine ID) | Used for | Period | Resolution | Licence and credit |
|---|---|---|---|---|
| Sentinel-2 MSI L1C (`COPERNICUS/S2_HARMONIZED`) | Composites, NDVI, NBR, NDBI | Jul–Aug 2018–2025 | 10–20 m | Copernicus data terms, free and open. "Contains modified Copernicus Sentinel data (2018–2025)" |
| Sentinel-2 MSI L2A (`COPERNICUS/S2_SR_HARMONIZED`) | Only the L1C/L2A choice and the threshold conversion | Jul–Aug 2018, 2023 | 10–20 m | Same |
| Cloud Score+ (`GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED`) | Cloud and shadow mask | same scenes | 10 m | CC BY 4.0, Google |
| Copernicus DEM GLO-30 (`COPERNICUS/DEM/GLO30_2024_1`, fallback `GLO30`) | Terrain shadow, slope, aspect, elevation | static | 30 m | © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA |
| JRC Global Surface Water v1.4 (`JRC/GSW1_4/GlobalSurfaceWater`) | Water mask, distance to water | 1984–2021 | 30 m | Free use. Source: EC JRC/Google |
| Dynamic World V1 (`GOOGLE/DYNAMICWORLD/V1`) | Tree, crop and built-up priors (2018); per-site `dw_trees_drop` (2018 vs 2025, shown only) | Jul–Aug 2018, 2025 | 10 m | CC BY 4.0, Google with National Geographic Society and WRI |
| AlphaEarth Foundations Satellite Embedding V1 Annual (`GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL`) | Per-site `ai_change` and `ai_tier` (second opinion, not validation) | annual 2017, 2018, 2025 | 10 m | CC BY 4.0. "The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind." Brown et al. 2025, arXiv:2507.22291 |
| ESA WorldCover 2020 / 2021 (`ESA/WorldCover/v100`, `v200`) | Tree and cropland priors, sampling strata | 2020, 2021 | 10 m | CC BY 4.0, © ESA WorldCover project |
| Hansen Global Forest Change v1.13 (`UMD/hansen/global_forest_change_2025_v1_13`) | Tree cover 2000 prior, comparison layer | 2000–2025 | 30 m | CC BY 4.0, Hansen/UMD/Google/USGS/NASA |
| NASA FIRMS (`FIRMS`) | Fire hotspots for the cause rule | 2018–2025 | 1 km | NASA open data policy |
| OpenStreetMap | District and protected-area outlines, roads; place names shown in the app (`data/aoi/osm_places_2026-12-05.geojson`) | snapshot 5 Dec 2026 | vector | ODbL 1.0, © OpenStreetMap contributors |
| Esri World Imagery Wayback, Google Earth Pro | Viewed to label reference points; not an input of any map, not stored here | 2012–2025 | < 1 m | Esri and Google terms of use |
| AWS Terrain Tiles, Terrarium encoding (Mapzen/Tilezen, AWS Open Data; blends SRTM, GMTED2010, ETOPO1) | Web app only: 3D relief and hillshade, fetched by the server (`/terrain`) and cached; not an input of any map | static | ~30 m and coarser here | Public-domain sources, credit required: "SRTM and GMTED2010 terrain data courtesy of the U.S. Geological Survey; ETOPO1 courtesy of NOAA" |

</details>

Not used although named in the task: Landsat (except through Hansen), Sentinel-1, GLAD/RADD alerts. SRTM is not an input of any map (slope and elevation come from the Copernicus DEM); it reaches only the web app's relief drawing, through the terrain tiles in the table. Licences in one place: [`docs/data_licences.md`](docs/data_licences.md).

### Validation design

In short: people label points on high-resolution image history without seeing our map; the rules for counting those labels were committed before any person's label inside the map was read; labels read by an AI are reported as an experiment and never counted as validation. The accuracy report is [`docs/ACCURACY_REPORT.md`](docs/ACCURACY_REPORT.md), the rules are in [`docs/scoring_plan.md`](docs/scoring_plan.md).

<details>
<summary>The design in ten points</summary>

1. **Reference labels.** A person reads the high-resolution image history of a point (Esri Wayback, Google Earth Pro) blind: without our map, Hansen or NDVI open. Every label stores its image dates (`labels/`).
2. **Map-independent sample:** 153 points stratified by WorldCover class and elevation (`labels/validation_types_strata.csv`), for the forest / non-forest mask.
3. **Loss sample:** 98 points in five strata: our loss, Hansen loss we missed, near-misses, stable woody land, other (`labels/validation_loss_strata.csv`).
4. **Points inside the maps:** S6, 30 points in v2; S7, 30 points in v3 outside the tuning zone; S8, 30 points in v3 inside the tuning zone (Chimgan–Beldersay–Charvak, the task's first focus sub-zone). S8 enters only the precision of v3 and its own row. The baseline, v2 and Hansen, and every recall and F1, are estimated outside the tuning zone plus 500 m (`docs/scoring_plan.md`, amendment 18).
5. **Estimators:** stratified (Stehman 2014) Precision, Recall and F1 with Wilson intervals; raw counts are always printed next to them (`pipeline/archa/score.py`, `docs/scoring_plan.md`).
6. **Label sources are kept apart.** The scorer recognises AI labels by the labeller's name. An AI label counts only for points of S6 and S7 (inside v2 or v3) that no person labelled. It never counts in S8, in the loss sample S1–S5 or in the map-independent sample; AI labels there are used only for the agreement figures.
7. **AI-read labels are an experiment.** Before the human blind check, every decided label inside the maps was AI-read (strata S6 and S7). These labels are reported only as an experiment, never as validation (see the numbers block).
8. **The human blind check** covers 82 points (61 inside v3 plus 21 controls in v2) under neutral ids (`labels/blind_batch/`); the SHA-256 of the unblinding key is in `docs/runs.md` 22:28. People label in Google Earth Pro and enter the labels through an offline form, `tools/label_form.html` (instructions in Russian: `docs/labelling_ru.md`). The form writes the same CSV that the tally reads and never shows whether a point is inside the map.
9. **Counting rules first.** The rules for counting a point, including second readings of every "yes", were committed before any human label inside v3 was read (`docs/scoring_plan.md`).
10. **What gets printed.** A metric with status "n_too_small" or "indicative" is printed as preliminary with its n. A number with any AI-read label behind it has the status "ai_read" or "partly_ai_read" and is never printed as a result (amendment 19). Recall and F1 are printed only as measured values: they need at least 10 loss points found outside the map and a floor (a rough lower value, not a 95 % limit) of at least half the estimate. The blind batch alone cannot give that, so `results/validation.json` marks them "not_measured" (amendments 1 and 20; see the numbers block).

</details>

### Limitations

- **Sparse juniper is mostly invisible.** A 10 m summer NDVI threshold and global tree maps miss open juniper canopy, the task's own test case in Zaamin. The median summer NDVI of Zaamin's 2018 tree land is 0.357 (`docs/runs.md` 18:45), below the forest threshold of 0.3845. This is a blind spot of the method, not evidence of no loss.
- **Two wildfires reported in the news are missed** (see "What it catches and what it misses").
- **93.2 ha is not all the loss in the two districts.** It is the area of the candidate sites. Recall from people's labels is not measured (see the numbers block).
- **The people's check is smaller than planned.** People read only part of the 82-point blind batch before the deadline, and no "yes" got its second reading. That is fewer than the 50 points the task asks for, so the precision is printed as preliminary (see the numbers block).
- **In the tuning zone only v3's precision is checked, by sample S8** (30 points inside v3; people label them in the blind batch). The zone holds 5,322 of the map's 9,321 pixels (`results/validation.json` sizes; `labels/mask_sizes.csv`). S8 has no point outside the map, so recall and F1 of every map, and every number of the baseline, v2 and Hansen, come from outside the tuning zone plus 500 m (`docs/scoring_plan.md`, amendment 18).
- **Labels read by the AI are not validation.** No precision of the product map is claimed from them; it comes only from people's blind labels (see the numbers block).
- **A loss that first appears in summer 2025 is not shown:** the rule needs the drop in summer 2024 too. The 2 patches with `year` 2025 (0.48 ha) were already below the forest threshold in 2024 (patch-mean NDVI 0.312 and 0.307, `results/patch_series.csv`); their largest drop came in 2025.
- **A loss just before summer 2018 cannot always be told apart:** the reference image pairs of several points start in 2017.
- **`natural_degradation` and the cause confidence are rule outputs** with no independent check yet.
- **Roads.** The OSM road file used for the construction hint (`data/osm/roads.geojson`, downloaded 5 Dec 19:03) is committed. A new download with `tools/osm_roads.py` reflects today's OSM and can change the construction share (section 6 C).

## 5. Dependencies and installation

- **Python 3.10 to 3.13**, tested only on 3.10.6 (Windows 11). Python 3.14 and newer cannot install the pins without compiling: numpy 2.2.6, Pillow 11.2.1, pyproj 3.7.1 and pydantic-core 2.27.2 (required by pydantic 2.10.6) publish wheels only up to 3.13 on PyPI. Use for example `py -3.13 -m venv .venv`.
- **Packages.** Direct dependencies are pinned in `requirements.txt`; theirs are not. `requirements-notebook.txt` adds what only the notebook needs.
- **Node.js is not needed to run the app:** the built front end (`web/dist`) is committed. It is needed only to rebuild it (section 6 B).
- **Accounts.** None to view the results, run the tests or recompute the accuracy numbers. Google Earth Engine is needed only to recompute the maps (section 6 C).

Install (PowerShell, from the repository root):

```powershell
python -m venv .venv; Set-ExecutionPolicy -Scope Process Bypass; .venv\Scripts\Activate.ps1; python -m pip install -r requirements.txt
```

On macOS or Linux, activate the environment with `source .venv/bin/activate` instead.

## 6. Running and reproducing

<!-- run:start -->
**Demo in 5 minutes (PowerShell, repository root; details in A–D below):**

```powershell
python -m venv .venv; Set-ExecutionPolicy -Scope Process Bypass; .venv\Scripts\Activate.ps1; python -m pip install -r requirements.txt
python tools/demo_bundle.py fetch       # demo tile cache: GitHub Release asset, 680 MB, SHA-256 checked
$env:ARCHA_TILE_CACHE = "tile_cache"; python -m server --offline    # open http://127.0.0.1:8010/?tour=1#/map
```

On Windows, `powershell -ExecutionPolicy Bypass -File tools\run_demo.ps1 -Cache tile_cache` does the last step for you: it runs a pre-flight check, restarts the server if it exits and opens the browser. Without the tile cache the app still runs, only without satellite pictures.

**A. Results, tests and accuracy numbers, no accounts (PowerShell, from the repository root):**

```powershell
python -m venv .venv; Set-ExecutionPolicy -Scope Process Bypass; .venv\Scripts\Activate.ps1; python -m pip install -r requirements.txt
python -m pytest tests -q
cd pipeline; python -m archa.cli score; cd ..; python tools/headline.py; python tools/accuracy_report.py
```

On macOS or Linux use `source .venv/bin/activate`. What to expect:

- every test passes;
- `archa score` rewrites `results/validation.json` from the committed labels and map values, and the file must come out unchanged (`git diff results`);
- `tools/headline.py` rewrites `results/headline.json` and the numbers block of this README;
- `tools/accuracy_report.py` rewrites `docs/ACCURACY_REPORT.md`.

To rebuild the vector exports and GeoTIFFs: `python tools/export_products.py`, then `python tools/make_geotiff.py results/loss_patches.geojson results`.

**B. Web app (Python only).** From the repository root, in the venv of A; open http://127.0.0.1:8010 (guided tour: `/?tour=1#/map`). Pick one of three ways:

```powershell
# 1. Demo pictures, no account: download the tile cache (GitHub Release asset, 680 MB) and start offline
python tools/demo_bundle.py fetch; $env:ARCHA_TILE_CACHE = "tile_cache"; python -m server --offline
# 2. Your own Earth Engine account: missing tiles are rendered and cached (needs the Archa assets in your project, see below)
$env:EE_PROJECT = "your-project"; earthengine authenticate; python -m server
# 3. No pictures: sites, statistics, cards, exports and validation work; the map says the imagery is not cached
python -m server --offline
```

- `python -m server --check` lists what the app found.
- Offline the server never calls Earth Engine: a tile that is not in the cache answers 204 and the map shows no picture there.
- Other settings: `ARCHA_PORT` (default 8010), `ARCHA_DATA_DIR` (default `data/`, only `data/aoi/` is read), `ARCHA_TILE_CACHE` (default `data/tiles`), optional `ARCHA_HIRES_TILES` with `ARCHA_HIRES_ATTRIBUTION` (your own high-resolution XYZ source, loaded by the browser, never cached).
- Way 2 renders our stored Earth Engine assets (`projects/<EE_PROJECT>/assets/archa/…`, written by C), not public collections; only the Hansen layer is computed from a public dataset. Without those assets in your project, use way 1.
- The built front end `web/dist` is committed (with `git add -f`; `.gitignore` keeps ignoring it for everyday work). To rebuild it (Node 20.19+ or 22.12+): `cd web; npm ci; npm run build`.

**C. Recompute the maps (not re-run end to end from this README).** Needs an Earth Engine project (noncommercial). The assets costed in `docs/rasters.md` took about 58 EECU-hours on 5 Dec; a Community project has 150 a month. Each export command only queues batch tasks and returns; `python -m archa.cli wait` blocks until every queued `archa_*` task is done (exit code 1 if one failed).

```powershell
$env:EE_PROJECT = "your-project"; $env:PYTHONPATH = "pipeline"; earthengine authenticate
# 1. L1C/L2A check, forest and NDVI-change baseline, true colour, 20 m yearly series; then wait
python -m archa.cli level
python -m archa.cli baseline --level L1C tuning bostanlyk zaamin
python -m archa.cli patches --stage raster bostanlyk zaamin
python -m archa.cli wait
# 2. v2 rasters (the funnel's 2,299 ha), v3 raster and patch tables; then wait
python -m archa.cli v2-export
python -m archa.cli v3-export
python -m archa.cli wait
# 3. year, cause, priority, statistics; then the products of A
python -m archa.cli process bostanlyk zaamin --forest --version v3
```

Gaps we know about:

- Step 3 uses the committed `data/osm/roads.geojson` (the OSM download of 5 Dec 19:03). With it `archa process` reproduces `dist_road_m` of all 226 patches (`tests/test_reproduce.py`). `python tools/osm_roads.py` overwrites the file with today's OSM unless given another output path, which can change `dist_road_m`, `cause_detail` and the 73 % construction share.
- `patches --stage table` builds only the v2 patch tables, which no v3 product reads.
- The forest GeoTIFFs and the Hansen comparison come from these assets through `tools/ee_exports/` (`docs/rasters.md`).

**D. Notebook, offline from `results/` (no Earth Engine):** in the venv of A, `python -m pip install -r requirements-notebook.txt`, then
`jupyter nbconvert --to notebook --execute --inplace notebooks/archa_results.ipynb` (or `jupyter notebook notebooks/archa_results.ipynb`).
It reproduces the funnel, the table by year and district, the charts and map, a period and polygon selection with export to `notebooks/export/`, and the validation numbers.
<!-- run:end -->

### Outputs

| File | Content |
|---|---|
| `results/loss_patches.geojson` / `.gpkg` / `_shp.zip` / `.csv` | 226 loss patches with all attributes |
| `results/loss_year_*_10m.tif`, `results/loss_cause_*_10m.tif` | GeoTIFFs per district, EPSG:32642, 10 m |
| `results/forest_2018_*_10m.tif`, `results/forest_2025_*_10m.tif`, `results/loss_baseline_ndvi_*_10m.tif` | Forest / non-forest 2018 and 2025 and the NDVI-difference loss (task minimum), per district, EPSG:32642, 10 m ([`docs/rasters.md`](docs/rasters.md)) |
| `results/hansen_comparison.csv`, `results/hansen_loss_by_year.csv` | Area comparison with Hansen GFC v1.13 ([`docs/hansen_comparison.md`](docs/hansen_comparison.md)) |
| `results/loss_by_year_unit.csv`, `results/loss_by_year_district_cause.csv` | Loss tables |
| `results/stats.json` | Areas per unit, by year, by cause; thresholds |
| `results/patch_details.json`, `results/patch_series.csv` | Yearly NDVI/NBR series and the cause checklist per patch |
| `docs/ACCURACY_REPORT.md` | Accuracy report (design, P / R / F1, Hansen, cross-checks, what is not measured), generated from `results/validation.json` |
| `results/validation.json`, `results/validation_points.csv` | Accuracy numbers and the label behind every point |
| `results/headline.json` | The headline numbers, one source for README, slides and video |

## 7. Disclosure of AI-assisted components

We used AI a lot, and this section says where.

**AI inside the product.** Three pretrained Google models are part of the data path: Cloud Score+ (cloud mask), Dynamic World (tree, crop and built-up priors of the v3 rule, and `dw_trees_drop`) and AlphaEarth embeddings (`ai_change`, `ai_tier`, a second opinion fixed before the human check). See "AI models in the data path" in section 4. The detection rule itself is not a trained model.

**AI-assisted.** Claude Code (Anthropic) wrote the first draft of almost all code: `pipeline/`, `server/`, `web/`, `tools/` (exports, GeoTIFFs, headline and accuracy report, AI evidence, morning update, alerts) and `tests/`, the notebook `notebooks/archa_results.ipynb` and the labelling form `tools/label_form.html` with its instructions `docs/labelling_ru.md`. The Tailwind/shadcn redesign of `web/` (commits by `zerosky1221`) was written with Claude Code as well; a team member chose the stack and the look, reviewed the screens and decided what stays. Claude Code also drafted the documents, this README included. The team decides what they say and edits them.

**AI readings that are not validation.** Two AI readings stay outside every accuracy number. An AI labeller read Esri Wayback image chips of 100 points (experiment, not validation; `labels/labels_claude_blind*.csv`, chips not in this repository). In the alert replay an AI read the thumbnails of the 8 candidates (`results/alerts/replay_2025-07-19/ai_preview.json`, [`docs/alerts.md`](docs/alerts.md)). No accuracy number comes from an AI label: `tools/headline.py` and `tools/accuracy_report.py` withhold any metric that counts one.

**Our own work.**

- The decisions: Sentinel-2 L1C over L2A (rule from our planning notes, committed with its result); dropping the plain baseline as the product when 84–90 % of it fell on grassland and cropland; setting v2 aside (prompted by an AI-read spot check; the measured reason is that 1,678 of its 2,299 ha drop only in summer 2025); the v3 rule. The v2 and v3 rules were committed before the labels that checked them (commits 9acd5d9, d9a3088, 2a1e91e).
- The human labels and the counting rules.
- Running the pipeline and reading its outputs.
- The look of the web app (palette, fonts, layout) and the decisions about what it shows.

**Reused.** Google Earth Engine and the open datasets of section 4; Stehman (2014) estimators; Wilson intervals; FastAPI, React, MapLibre, Tailwind CSS, shadcn/ui, Shapely, pyshp, rasterio; AWS Terrain Tiles for the app's relief.

Per component: [`docs/ai_usage.md`](docs/ai_usage.md).

## Headline numbers

This block is written by a script, so the README, the slides and the video quote the same numbers.

<!-- numbers:start -->
- **Funnel:** plain NDVI differencing flags 34,305 ha; the woody-land rule (v2) leaves 2,299 ha; the product (v3) maps **93.2 ha in 226 patches**.
- **By district:** Bostanlyk 201 patches, 88.3 ha; Zaamin 25 patches, 4.9 ha.
- **Inside protected areas, by OSM outlines:** 81.3 ha of 93.2 ha (87 %) in 170 sites (Ugam-Chatkal National Park 80.66 ha in 166 sites; Zaamin National Park 0.37 ha in 2 sites; Chatkal Reserve 0.12 ha in 1 site; Zaamin State Reserve 0.11 ha in 1 site); the outline says where a site is, not that the clearing is unlawful.
- **By presumed cause** (`cause_group`; every cause is presumed from satellite evidence):

| cause_group | patches | area | share of area |
|---|---|---|---|
| Clearing for construction (presumed) | 139 | 68.2 ha | 73 % |
| Tree removal by people, purpose unknown (presumed) | 63 | 20.7 ha | 22 % |
| Natural degradation (presumed) | 22 | 4.1 ha | 4 % |
| Fire (presumed) | 2 | 0.3 ha | 0.3 % |

**Validation**

- **Product map, checked by people:** preliminary precision 25/27 = 0.93, Wilson 95 % CI 0.77–0.98, n = 27 blind human points inside the map.

| yes | no | unclear | yes read once | yes read twice |
|---|---|---|---|---|
| 25 | 2 | 0 | 25 | 0 |

- Manual validation (the task asks for at least 50 points reporting precision, recall and F1): not met yet: 33 points so far. Points with a person's label in `labels/`: 33; decided inside the map: 27.
- Recall and F1 of the product map from people: not measured, because the plan counts them as measured only with at least 10 loss points found outside the map and a floor (a rough lower value, not a 95 % limit) of at least half the estimate (`docs/scoring_plan.md`, amendments 1 and 20), which the blind batch alone (61 points inside v3, 21 in v2 outside v3) cannot give; reported instead: precision from people, the agreement with Hansen below and the two missed wildfires (section "What it catches and what it misses").
- Forest/non-forest mask accuracy (map-independent points labelled by people): not measured yet.
- Controls (points inside v2 but outside v3, labelled by people, blind): 1 missed loss, 4 correct no-loss, 1 unclear, of 6 points.
- AI evidence tier (pre-registered secondary analysis, amendment 17; not a validation of the AI): people confirm 18 of 18 decided points in the high tier; people confirm 7 of 9 decided points in the low tier.
- Agreement with Hansen GFC 2019–2024, tree cover ≥ 10 %, by area (Hansen is not ground truth and is one of v3's tree priors): precision-like 11.6 % (10.80 / 93.21 ha), recall-like 44.2 % (10.80 / 24.43 ha), F1-like 18.4 % (2 × overlap / (ours + Hansen)); Zaamin 0 of 5.68 ha (`results/hansen_comparison.csv`).

**AI second opinion (not validation).** A second, separately trained model (Google's AlphaEarth Foundations satellite embeddings, which never saw our NDVI rule but are computed partly from the same Sentinel-2 images) also sees a strong change 2018→2025 at **122 of 226 sites, 72.4 ha** (all in Bostanlyk); rule fixed before the human check (`docs/scoring_plan.md`, amendment 17). Dynamic World (whose 2018 tree probability is also one of the tree priors of the v3 rule) shows a fall of at least 0.10 in tree probability from summer 2018 to summer 2025 at 185 sites (85.6 ha). Agreement between models is not accuracy; accuracy comes only from people's labels (by tier: see Validation above).

**AI reviewer (experiment, not validation).** An AI labeller read Esri Wayback image chips of points inside the map that people have not labelled yet and called 4 of 13 decided points real loss (4 more were unclear). These labels are not counted as validation and are published as AI labels in `labels/labels_claude_blind*.csv`. On 40 points labelled by both the AI and a person (the 20 calibration points included), they gave the same answer to the loss question 57 % of the time (Cohen's kappa 0.29).

_Generated by `python tools/headline.py` from `results/`; do not edit by hand._
<!-- numbers:end -->

The block above is generated by `python tools/headline.py` from `results/stats.json`, `results/validation.json`, `results/loss_patches.geojson` and `results/patch_ai_evidence.csv`; the same values are in `results/headline.json`.

## Requirements checklist

What the organizers asked for (the Challenge 4 pack and the general submission requirements, shortened here) and where it is in this repository.

| Requirement | Status | Where it is |
|---|---|---|
| **Mandatory minimum:** forest / non-forest map and a 2018 vs 2025 forest loss map by NDVI differencing, at least one district | done, both districts | `pipeline/archa/baseline.py`; `results/forest_2018_<district>_10m.tif`, `results/forest_2025_<district>_10m.tif`, `results/loss_baseline_ndvi_<district>_10m.tif` ([`docs/rasters.md`](docs/rasters.md)); in the app: map layers "Green cover" and "Greenness drop (task baseline)" |
| **Core 1:** raster tree-cover map (GeoTIFF) | done | The forest GeoTIFFs above, plus `results/loss_year_<district>_10m.tif` and `results/loss_cause_<district>_10m.tif`; all EPSG:32642, 10 m ([`docs/rasters.md`](docs/rasters.md)) |
| **Core 2:** vector loss layer (GeoJSON / Shapefile) with `year`, `area`, `presumed_cause` | done | `results/loss_patches.geojson` (GitHub draws it on a map), `results/loss_patches_shp.zip`, `results/loss_patches.gpkg`, `results/loss_patches.csv`; fields in [Patch attributes](#patch-attributes) |
| **Core 3:** summary loss table by year and administrative / forest unit | done | `results/loss_by_year_unit.csv` (2 districts and 5 protected areas × year), `results/loss_by_year_district_cause.csv` (district × year × cause group) |
| **Core 4:** interactive web app or reproducible notebook with period selection and polygon export | done, both | Web app (section 6 B): the year bars select the period, the pen draws a polygon, Export gives GeoJSON, Shapefile, CSV, KML and GPX of the selection. Notebook: `notebooks/archa_results.ipynb` (section 6 D) |
| **Core 5:** accuracy report: comparison against Hansen GFC and manual validation on at least 50 points with Precision, Recall and F1 | partial: report and Hansen comparison done; <!-- auto:core5-precision -->precision from people: 25 of 27 decided blind points inside the map, preliminary (numbers block)<!-- /auto:core5-precision -->; recall and F1 from people not measurable from the blind batch (amendment 1 of `docs/scoring_plan.md`), reported against Hansen by area instead (Hansen is not ground truth) | [`docs/ACCURACY_REPORT.md`](docs/ACCURACY_REPORT.md), generated by `python tools/accuracy_report.py`; [`docs/hansen_comparison.md`](docs/hansen_comparison.md), `results/hansen_comparison.csv`; in the app: Validation page; the current numbers: [Headline numbers](#headline-numbers) |
| **Bonus:** annual / monthly loss dating | partial: annual done, monthly not done | `year`, `year_window` on every patch |
| **Bonus:** logging vs. fire classification | done (rule-based, not validated) | `presumed_cause` and `cause_group` on every patch; rules in `pipeline/archa/process.py`, `pipeline/archa/causes.py` |
| **Bonus:** district statistics | done | `results/stats.json`, `results/loss_by_year_unit.csv`; in the app: area menu, funnel, loss by year and by cause |
| **Bonus:** SAR integration | not done | Sentinel-1 is not used |
| **Bonus:** near-real-time alerts (Telegram / email) on new Sentinel-2 acquisitions | done (experimental, not validated) | `python tools/watch_new_scenes.py check` / `run` / `replay`; the replay of the 19 July 2025 acquisition, its numbers and its gaps: [`docs/alerts.md`](docs/alerts.md); Telegram sending is opt-in (`--send`); in the app: alerts chip on the map (`#/map?alerts=1`) |
| **Section 4 of the task:** deep learning (U-Net, SiamNet) or trajectory algorithms (BFAST, CCDC, LandTrendr) | partial: no model trained by us | Detection and dating are fixed rules on yearly composites; pretrained models in the data path: "AI models in the data path" in section 4 |
| **Section 7 of the task:** cross-check against Hansen GFC, GLAD/RADD and Dynamic World; manual high-resolution validation (≥ 50 points) | partial: Hansen and Dynamic World done, GLAD/RADD not done, <!-- auto:s7-human-points -->33 sample points labelled blind by people<!-- /auto:s7-human-points --> | [`docs/hansen_comparison.md`](docs/hansen_comparison.md); `results/dw_crosscheck.json` (tree probability fell by ≥ 0.10 at 185 of 226 sites) |
| **Deliverables:** exportable results, source code, dependencies, documentation | done | `results/`, sections 5–6; in the app: Export, the Data page and a printable site passport (`#/site/<id>/passport`) |
| **Deliverables:** presentation of up to 10 slides and video of up to 3 minutes | not in this repository | Submitted through the platform and Telegram |
| **README items 1–7** | done | Sections 1–7 |

## Patch attributes

One row of `results/loss_patches.*` is one site. The three attributes the task asks for are `year`, `area` and `presumed_cause`; the rest is context and evidence.

<details>
<summary>All fields</summary>

| Field | Meaning |
|---|---|
| `id` | `BOS-` or `ZAA-`, year, number |
| `year` | Break summer, 2019–2025: of the drops between two consecutive clear summers after which the mean NDVI of the later summers stays at least 0.1 (L2A scale) below the mean of the earlier ones, the largest. The loss happened between the two summers of `year_window`; a site that lost cover in two steps gets the year of the bigger step |
| `area` | Hectares, computed in EPSG:32642 |
| `presumed_cause` | The task's three classes: `logging`, `fire`, `natural_degradation`. Here `logging` means removal of tree cover by people for any purpose, not only timber harvest |
| `cause_group` | Splits `logging` by its evidence: `construction` (built-up or bare-soil rise near a road, `cause_detail = construction`), `other_human_clearing`; plus `fire`, `natural_degradation` |
| `cause_label` | Plain text of `cause_group`, e.g. "Clearing for construction (presumed)" |
| `priority_level`, `priority_score`, `priority_reasons` | Field-check priority and the rules that gave it |
| `district`, `protected_area`, `dist_road_m`, `elev_m`, `slope_deg`, `northness` | GIS context |
| `dist_water_m` | Metres to permanent water (JRC occurrence > 50 %) on a 30 m grid. 32000 is a cap, not a distance: the search reaches 256 pixels × 30 m, so it means "no permanent water within about 7.7 km" (55 of 226 sites) |
| `d_ndvi`, `d_nbr`, `d_ndbi`, `firms_count`, `hansen_overlap`, `hansen_year`, `flags`, `persistence` | Evidence behind the year and the cause |
| `ai_change` | AlphaEarth embedding change 2018→2025 of the site: 1 − mean cosine similarity of the 10 m pixels, 0 (same) to 2, 3 decimals |
| `ai_tier` | `high` (above the 99th percentile of the district's control pixels: forest in 2018 by the NDVI rule, outside the baseline loss) or `low`; a second opinion, not validation |
| `dw_trees_drop` | Dynamic World mean P(trees) summer 2018 minus summer 2025, probability 0–1 (positive = fell), 3 decimals; shown only |

In the Shapefile, names longer than 10 characters are shortened (`presumed_c`, `cause_grp`, `cause_lbl`, `cause_det`, `prio_level`, …; `dw_trees_drop` → `dw_drop`); the list is printed by `tools/export_products.py`, the AI columns are named in `tools/add_ai_evidence.py`.

</details>

## Prepared before the hackathon

<!-- TEAM-CONFIRM: what was prepared before the event (reading, research, logo, palette) -->
- Reading on open datasets and methods for forest monitoring in Uzbekistan, and user research.
- No code, data or results from before the event are in this repository. The first commit is at 17:33 on 5 December 2026 (`git log --reverse`).

## Repository map

| Path | What |
|---|---|
| `pipeline/archa/` | Earth Engine pipeline (`baseline`, `improved`, `patches`, `process`), scoring (`score.py`), cause groups (`causes.py`), CLI (`cli.py`) |
| `server/`, `web/` | Local web app: FastAPI and React/MapLibre (`web/dist` prebuilt; start with `python -m server`) |
| `tools/` | Exports, GeoTIFFs, headline numbers, accuracy report, blind batch and tally, morning update, AI evidence (Earth Engine), alerts, demo tile bundle, OSM roads |
| `tools/ee_exports/` | Earth Engine read-back of the stored assets: forest / non-forest and NDVI-loss GeoTIFFs (`make_rasters.py`), Hansen comparison (`hansen_compare.py`, `write_hansen_md.py`), raster page (`write_readme.py`), EECU log (`ee_usage.py`, `ee_usage.json`, `probe.log`) |
| `tests/` | Offline tests: scorer, products, headline, accuracy report, AI tier, alerts, morning update, statistics, demo bundle |
| `notebooks/` | `archa_results.ipynb`: offline results notebook, committed with its outputs |
| `labels/` | Sample designs, labels (people and AI, kept apart), map values at the points, blind batch |
| `results/` | Every product and report |
| `docs/` | Run log, scoring plan, AI usage, accuracy report, alerts, rasters, Hansen comparison, licences, labelling instructions, `known_events.csv` (the two news-reported wildfires) |
| `data/aoi/` | OSM outlines of the districts and protected areas |
| `data/osm/roads.geojson` | OpenStreetMap roads of 5 Dec 2026 (ODbL), input of `dist_road_m` |

## Licence and attribution

- Code: MIT (`LICENSE`).
- Our results in `results/`: CC BY 4.0, credit "Team Archa, Uzspace Hackathon 2026". The fields `district`, `protected_area`, `dist_road_m` and `cause_detail`, and `data/aoi/osm_aoi_2026-12-05.geojson`, `osm_places_2026-12-05.geojson` and `data/osm/roads.geojson`, are derived from OpenStreetMap and available under ODbL 1.0.
- Third-party data keep their own licences: see [`docs/data_licences.md`](docs/data_licences.md) and the table in section 4. Contains modified Copernicus Sentinel data (2018–2025). No Esri or Google imagery is included.
