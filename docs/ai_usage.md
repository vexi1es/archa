# AI usage

Tool: Claude Code (Anthropic; model Claude Opus 5.5, `claude-opus-5-5`), used on 5 and 6 December 2026.

In short: the AI assistant drafted the code of every module and the first drafts of the documents in this repository, and gave a blind AI reading of 100 sample points on the evening of 5 December. People decided what to build and what counts as a pass, ran the pipeline, read its outputs and label the validation points by hand. Three pretrained AI models made by Google run inside the data path (Cloud Score+, Dynamic World, AlphaEarth embeddings; see "AI models inside the product" below); the detection rule itself is not a trained model. No accuracy number in the README is taken from an AI label: AI labels appear only in a paragraph marked "AI reviewer (experiment, not validation)".

Every fact below can be traced to the git history (`git log`), `docs/runs.md` or the files named. Where only the team can say what happened, the line starts with `TEAM-CONFIRM:`.

## What AI wrote

| Component | What AI drafted | What a person did | How it was checked |
|---|---|---|---|
| `pipeline/archa/config.py`, `aoi.py`, `gee/data.py` | Settings, OSM outline loading, dataset ids | Ran `archa level` and `archa sample-types` | Coverage numbers logged in `docs/runs.md` 17:40 |
| `pipeline/archa/gee/masks.py`, `gee/composites.py` | Scene masks (Cloud Score+, snow, water, terrain shadow) and July–August median composites | Chose the July–August window and L1C (rule from our planning notes, committed with its result in a290066) | L2A/L1C coverage on both districts |
| `pipeline/archa/level.py` | L2A vs L1C decision rule | The rule comes from our planning notes; it was committed together with the coverage result (a290066), so git cannot show the order | Decision logged in `docs/runs.md` 17:40 |
| `pipeline/archa/baseline.py` | P0 baseline: forest NDVI ≥ 0.45, ΔNDVI ≤ −0.15, 0.1 ha MMU, L1C conversion | Ran the tuning zone first, then both districts | Converted thresholds in `results/stats.json` (`thresholds`) |
| `pipeline/archa/sampling.py` | Map-independent stratified sample (153 points) and loss sample (98 points) | Drew the samples before any label | Point counts per stratum in `labels/*_strata.csv` |
| `pipeline/archa/patches.py`, `process.py`, `stats.py`, `chain.py` | Yearly series per patch, dating, causes, flags, priority, statistics | Stopped the first series version after it used 24.19 EECU-hours on the tuning zone and had it rebuilt in two steps (`docs/runs.md` 18:07, 18:12) | Patch counts and areas compared with the rasters (`tests/test_products.py`) |
| `pipeline/archa/improved.py` | v2 and v3 masks, from rules decided with the team | v2 chosen as product at 18:22 before its check (`docs/runs.md` 18:22); v2 set aside after an AI-read spot check (not evidence; the measured reason: 1,678 of its 2,299 ha drop only in summer 2025, `docs/runs.md` 18:45) and v3 written down with stratum S7 (commit d9a3088, 18:49); v3 kept after its check (commit 2a1e91e, 19:00) | Each map rule was committed before the labels that checked it (commits 9acd5d9, d9a3088, 2a1e91e) |
| `pipeline/archa/score.py`, `tests/test_score.py` | Stehman estimators, Wilson intervals, label sources, agreement; later a patch from an AI review | Applied the review patch in the same commit as the scoring-plan amendments (57d0bd5, 22:29), before any person's label inside v3 | 20 unit tests |
| `server/`, `web/` | API, map, list, patch card, export, validation and about views | Design choices (palette, fonts, layout) | Screenshots at 1440 px and 390 px |
| `tools/wayback_chips.py`, `tools/ai_label_report.py`, `tools/osm_roads.py`, `tools/make_blind_batch.py`, `tools/tally_blind_batch.py` | Image chips for the AI labeller, AI label summary, OSM roads, blind batch for people and its tally | Ran them | Blind batch reproducible byte for byte; key SHA-256 in `docs/runs.md` 22:28 |
| Release files of the night of 5–6 December: `pipeline/archa/causes.py`, `tools/export_products.py`, `tools/make_geotiff.py`, `tools/rasterize_loss.py`, `tools/headline.py`, `tests/test_products.py`, `tests/test_headline.py`, `requirements.txt`, `README.md`, `LICENSE`, `docs/data_licences.md`, this file | Drafted by an AI agent overnight from rules the team set (no new detection logic, AI labels never shown as validation); the team decides what they say, reads and corrects them before submission | TEAM-CONFIRM: who read the README and this file before submission, and what was corrected | Tests (`python -m pytest tests`), products re-opened with GDAL, a clean clone run from the README |
| Night of 5–6 December, later files: `tools/embedding_change.py`, `tools/add_ai_evidence.py`, `tools/dw_trees_drop.py`, `tools/point_ai_tier.py`, `tools/accuracy_report.py`, `tools/morning_update.py`, `tools/make_geotiff.py`, `tools/demo_bundle.py`, `pipeline/archa/alerts.py`, `tools/watch_new_scenes.py`, `notebooks/archa_results.ipynb`, their tests, `docs/ACCURACY_REPORT.md` (generated), `docs/alerts.md` | Drafted by AI agents from rules the team set; the AI tier rule was committed before any human label inside v3 was read (amendment 17, commit 6f25ab0, 22:49) | TEAM-CONFIRM: who read these files | Tests; the tier and Dynamic World counts reproduced from `results/patch_ai_evidence.csv` |
| `tools/label_form.html`, `docs/labelling_ru.md` (both in Russian) | Offline labelling form (one point per screen, writes the labeller's CSV in the sheet's format, shows no map, stratum or NDVI) and its instructions | The labellers use it; the labels are theirs | Its CSV is read by `tools/tally_blind_batch.py` and `tools/morning_update.py` |
| Web app after the night merge (`server/`, `web/`, branch `night/app`) | Server, map, card, tour, validation, data and about pages; the Tailwind/shadcn redesign of `web/` (commits by `zerosky1221`) was written with Claude Code as well, like the later changes | A team member chose the stack and the look (palette, fonts, layout), reviewed the screens and decided what stays | Typecheck and build; screenshots at 1440 px and 390 px |
| `docs/runs.md`, `docs/scoring_plan.md` | Text and tables from the session's commands and results | The decisions recorded there are the team's | Numbers traced to files in `results/` and `labels/` |

TEAM-CONFIRM: which modules a person read line by line (name, file, what was checked or fixed). The core modules `gee/masks.py`, `gee/composites.py`, `sampling.py` and `baseline.py` have no recorded human line-by-line review yet.

## What AI labelled

| Labels | Points | How | Use |
|---|---|---|---|
| `labels/labels_claude_blind.csv` | 70 rows: S6 (30 points inside v2), 20 overlap points of the loss sample, 20 calibration points | Two runs of the same model with the same prompt per point on Esri World Imagery Wayback chips built by `tools/wayback_chips.py` (no map, no stratum shown); a third run where they differed | Screening of v2 only; never validation |
| `labels/labels_claude_blind_v3.csv` | 30 points: S7, inside v3 outside the tuning zone | Same protocol | Screening of v3 only; reported as "AI reviewer (experiment, not validation)": 10 of 22 decided S7 points real loss (10 of 23 with P-258 of S6, the figure for all points inside v3 in `results/validation.json`) |

- The two AI runs agreed with each other (loss kappa 0.82 on S6, recorded in the first version of this file, commit c8b864d; 0.90 on S7, `docs/runs.md` 19:00). Two runs of one model are not two independent labellers.
- Against a person: on the 20 calibration points the AI and Azamat agree on forest/non-forest 2018 for 85 % (kappa 0.69) and on loss for 55 % (kappa 0.00): Azamat answered "no" on all 20, the AI "no" on 11 and "unclear" on 9 (`results/validation.json`, `agreement`, as of commit 6067754). This does not test the AI on real loss. After people read the blind batch on 6 Dec the comparison covers 40 points, these 20 included: the same answer on forest/non-forest 2018 at 33 of 40 points (kappa 0.66) and on loss at 23 of 40 (kappa 0.29; `results/validation.json`, `agreement`). Of the 12 points inside v3 that a person called loss, the AI called 6 loss, 4 unclear and 2 no loss (`results/product_points.csv`).
- The chips were downloaded by a script; Esri documents World Imagery for people collecting data, not for automated reading. This is why these labels are disclosed and not used as validation. The chips are not in this repository.
- TEAM-CONFIRM: the chips were deleted and never published.
- TEAM-CONFIRM: whether the AI's review of the calibration sheet and its tips for labellers reached the people before they labelled.

## AI models inside the product

| Model | Where | Output | Use | Not used for |
|---|---|---|---|---|
| Cloud Score+ S2_HARMONIZED V1 (Google) | `pipeline/archa/gee/masks.py` | `cs_cdf` per Sentinel-2 pixel | Pixels below 0.60 are masked before compositing | Deciding loss |
| Dynamic World V1 (Google, WRI, National Geographic Society) | `pipeline/archa/improved.py`, `tools/dw_trees_drop.py` | P(trees), P(crops), P(built) per 10 m pixel | Tree, crop and settlement priors of the v3 rule (2018); per site `dw_trees_drop` (2018 minus 2025), shown only | Any accuracy number |
| AlphaEarth Foundations Satellite Embedding V1 Annual (Google, Google DeepMind) | `tools/embedding_change.py`, `tools/add_ai_evidence.py` | `ai_change`, `ai_tier` per site | A second opinion shown with each site; people's precision by tier is a pre-registered secondary analysis (`docs/scoring_plan.md` amendment 17, commit 6f25ab0, 5 Dec 22:49) | Changing, filtering or ranking the map; validation |

The tier means that a separately trained model, which never saw our NDVI rule, also sees a change at a site. It does not mean the loss is real. 122 of 226 sites (72.37 ha) are "high", all in Bostanlyk (`results/patch_ai_evidence.csv`); no Zaamin site reaches "high" because Zaamin's threshold comes from its own control pixels, which change more than Bostanlyk's without an NDVI loss (README section 4, "AI models in the data path"); the low tier there says nothing about those sites. Amendment 17 discloses that its author had seen how other cut-offs split the AI-read labels of S7 before choosing the rule; the AUC of 0.71 against those AI labels is AI against AI, not validation.

## AI in the alert replay

In the near-real-time alert replay of 19 July 2025 an AI model (Claude) looked at the before/after thumbnails of the 8 candidate sites and wrote a short note for each (`results/alerts/replay_2025-07-19/ai_preview.json`, `docs/alerts.md`). The notes are labelled as not validation and are used in no number.

## What people decided and did

- Chose Sentinel-2 L1C over L2A with a rule from our planning notes (`pipeline/archa/level.py`), committed together with the coverage result at 17:33 (commit a290066; the `docs/runs.md` row is stamped 17:40), so git cannot show which came first.
- Dropped the plain NDVI-difference map as the product when 84–90 % of its area fell on grassland and cropland, kept it as the task's mandatory layer (`docs/runs.md` 18:22).
- Chose v2, then set it aside after an AI-read spot check (not evidence) and the measured fact that 1,678 of its 2,299 ha drop only in summer 2025 (`docs/runs.md` 18:45), then wrote v3 down before its check and kept it (commits 9acd5d9, d9a3088, 2a1e91e).
- Stopped a pipeline step that was burning the Earth Engine quota (24.19 EECU-hours on the tuning zone) and had it rebuilt in two steps (`docs/runs.md` 18:07, 18:12).
- Committed the counting rules for human labels, the new sample S8 and the blind batch before any human label inside v3 was read (commit 57d0bd5, 22:29).
- Labelled by hand: 20 calibration points (Azamat, `labels/incoming/labels_azamat_cal_1830.csv`).
- TEAM-CONFIRM: the 251 validation points P-001…P-251 (Imran, Asad, Azamat) and the 82-point blind batch (`labels/blind_batch/`): who labelled which, in which viewer, and when the sheets were committed. None of these sheets is in the repository at the time of writing.
- TEAM-CONFIRM: each labeller's one-line answer to "did you use AI while labelling, and how (none / translation / wording of notes / suggested labels)".
- TEAM-CONFIRM: interface design, user research and pitch: who did what.

## How AI output was checked

- Every map rule was committed before the labels that checked it, and the counting rules before any person's label inside v3; the record is `git log`, not the hand-typed times in `docs/runs.md`.
- Products are checked against each other by tests: GeoTIFF pixel counts equal the v3 pixel counts in `labels/mask_sizes.csv` and `results/validation.json`; areas of the GeoPackage and Shapefile read back equal the GeoJSON; the year table equals `results/stats.json` (`tests/test_products.py`).
- The scorer is tested on synthetic cases (`tests/test_score.py`), and the headline numbers are generated from `results/` by one script with tests that forbid AI labels in the validation lines (`tests/test_headline.py`).
- The AI labeller was compared with a person, first on 20 calibration points (loss kappa 0.00, which says nothing because the person answered "no" on all 20), then on 40 points after people read the blind batch (loss kappa 0.29). Both results are published, not hidden.
- Human blind labels inside the map will replace the AI reading as the only validation of the product (`docs/scoring_plan.md`).
