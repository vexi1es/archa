# Accuracy scoring plan (`archa score`)

What the scoring step computes after the labels are committed at 23:00 (SPEC §10.3, §11). Written before any label was read.

## Inputs

| File | Content |
|---|---|
| `labels/validation_types_strata.csv` | Map-independent sample: `point_id`, `district`, `stratum` (10 × WorldCover group + elevation band), `lon`, `lat`, `N_h` (stratum size in 30 m pixels) |
| `labels/validation_loss_strata.csv` | Loss sample: `point_id`, `district`, `stratum` (1 our loss, 2 Hansen loss we missed, 3 near-miss, 4 stable woody, 5 non-woody in frame), `lon`, `lat`, `N_h` (10 m pixels) |
| `labels/labels_<name>.csv` | One row per labelled point (sheet of SPEC §7.2). For double-labelled points the first independent label counts; the second is used only for Cohen's kappa |

## Map values at the points

Sample, at every point and at 10 m, from the Earth Engine assets: baseline `loss`, the improved mask (pre-registered rule in `docs/runs.md`), `forest_2018`, Hansen loss 2019–2025 (`lossyear` 19–25 with `treecover2000` ≥ 10 %), WorldCover 2020 class 10, Dynamic World July–August 2018 P(trees) > 0.3. Write them to `labels/map_values.csv` (committed together with the method-freeze tag).

## Estimators (Stehman 2014)

For a map M and reference R, with W_h = N_h / N over the strata h of one sample:

- P̂ = Σ W_h · p̂_h(M ∧ R) / Σ W_h · p̂_h(M)
- R̂ = Σ W_h · p̂_h(M ∧ R) / Σ W_h · p̂_h(R)
- F1 = 2 P̂ R̂ / (P̂ + R̂)

`unclear` labels are excluded and counted as `uncertain`. Points with `loss_2018_2025 = yes` are reference loss.

## Intervals

Stratified bootstrap: resample points within each stratum with replacement, keep W_h fixed, 1,000 replicates, seed 42; report the 2.5 and 97.5 percentiles. Wilson intervals only for unweighted single-stratum shares. Raw counts (correct, false alarms, misses, uncertain) are always reported next to the estimates.

## What is reported (`results/validation.json`, format of SPEC §14.4)

- Loss: baseline, improved and Hansen on the loss sample, by district and combined.
- Forest mask 2018: user's and producer's accuracy and F1 of stage A, Hansen (10 % and 30 %), WorldCover and Dynamic World on the map-independent sample.
- Sparse canopy: the weighted share of juniper points (class 11) that each product does not map as trees, with the raw count; "n too small" below 15 juniper points in Zaamin.
- Year: share of loss points with a visible year where our window (summer t*−1 to summer t*) contains or overlaps the labelled year; cause agreement where the cause is visible; "indicative" with raw counts when n < 10.
- Cohen's kappa on the double-labelled points.

## Supplementary stratum S6 (added 5 Dec 18:22, before any label was read)

- S6 = pixels of the improved version v2 (`pipeline/archa/improved.py`), a part of S1. `labels/validation_loss_extra_strata.csv` holds its points (P-252…P-281) and its size N_h in 10 m pixels.
- At scoring time S1 is split into S1 ∩ S6 and S1 \ S6, with N_h from the same masks. The original S1 points falling in S6 and the S6 points are both simple random samples of S1 ∩ S6, so they are pooled there.
- The S6 points are labelled by an AI labeller (Claude), blind: it gets a shuffled list of S6 points mixed with about 20 points already labelled by the team, no strata, no map, and only Esri World Imagery Wayback chips with their capture dates. Agreement with the team on the mixed-in points (raw agreement and Cohen's kappa) is reported next to every number that uses S6, and the README says which labels came from the AI.

## Stratum S7 for v3 (added 5 Dec 19:00, before any v3 point was drawn)

- S7 = pixels of v3 (`improved.mask_v3`). Points P-282 onward in `labels/validation_loss_v3_strata.csv`, with N_h in 10 m pixels.
- They are labelled like S6 (blind AI labeller, two labels and an adjudicator), and the team checks as many as time allows. The precision of v3 is reported with the share of S7 points labelled by people.
- The S6 result (v2) stays in the report as the reason for v3.
- S6 was drawn from v2 before the second 0.1 ha MMU (its N_h are those counts); the labelled points are the ones in `validation_loss_extra_strata.csv`. The sizes of the S1 split use the final v2 and v3 maps (`labels/mask_sizes.csv`). An S6 point that falls on a fragment removed by the second MMU is scored in the cell its map values give.

## Tests before the real labels

- Every pixel mapped as loss gives recall 1; an empty map gives recall 0.
- A map identical to the reference gives P = R = F1 = 1.

## Amendments (5 Dec, 22:28: after the AI labels of S6, S7, the S6/S7 overlap and the calibration points and the 20 team calibration labels (`labels/incoming/labels_azamat_cal_1830.csv`) were read; before any other team label and before any human label inside the v3 map was read)

1. **Recall and F1.** Real loss is about 0.01 % of the validation frame, so one loss point found in a large stratum stands for 900 to 11,000 ha. Area-weighted recall and F1 are reported with a floor: the recall if the strata where the sample saw no loss held as much loss as a 95 % bound allows (ln 20 times the largest N_h / n_h), never above the bootstrap lower limit. The floor does not include the sampling error of the loss points that were found. Recall and F1 count as measured only with at least 10 loss points found outside the map and a floor of at least half the estimate. The plain shares of the checked points (sample precision, recall, F1) are shown next to them and are not area estimates.
   Note (6 Dec, before 07:00): the floor is a rough lower value, not a 95 % limit when several strata found no loss: it puts ln 20 · N_h / n_h loss pixels into the one stratum with the largest N_h / n_h among those where the sample found no loss. The computation is unchanged.
2. **Unclear labels** stay out of the estimates. Every precision is also given for "every unclear point inside the map is no loss" and "… is loss".
3. **Intervals.** Precision of the baseline, v2 and v3 (maps made of whole cells) combines the Wilson limits of the cells, so a cell with 0 of n has a width. Recall gets no Wilson interval.
4. **S6 points on fragments that the final v2 dropped** (8 of 30) are listed but not scored: inside "S1 rest" they would be about ten times over-represented. This replaces the last sentence of the S7 section, which was added at 19:25, after the S6 labels were read.
5. **Stratum sizes.** S1 to S5 were counted on a geographic grid (1.31 to 1.34 times the number of true 10 m pixels). They are converted with the mean cos(latitude) of each stratum's points. The v2 and v3 sizes are true 10 m pixels.
6. **Year agreement** uses only loss points whose reference window is at most three calendar years.
7. **People label every point inside v3.** The 31 earlier sample points inside v3 (P-258, P-282 to P-311) are labelled by people, blind: mixed with the S8 points and with the 21 S6 points inside v2 only, under neutral ids R-001 to R-082 (`tools/make_blind_batch.py`, seed 2026). Labellers know that the batch holds map points, not which ones; the web app stays closed while they label. A person's label replaces the AI label. The AI labels stay in the repository as a disclosed screening and are not counted as validation.
8. **Second reading of every "yes".** Every point that a person labels "yes", inside or outside the map (the 251 team points included), is read again, blind, by a second person. It counts as loss if both say "yes"; if they differ it is "unclear". A "yes" that got no second reading by the time of scoring is counted and reported as "single label". "No" needs no second reading.
9. **One labelling rule for this batch, for people and for the AI labeller** (the rules the AI labeller used; the 251 team points were labelled under the stricter team guide, where a missing 2018 or 2025 image means "unclear"). The 2018 state is the image closest to summer 2018 dated 2017 or 2018; a later image that still shows the trees is noted as well. "Yes": tree crowns covered at least half of the 30 m block then and are gone from at least half of it on a later image. "No": there was no tree cover in 2018, or it still stands on an image dated July 2024 or later. Otherwise "unclear". `loss_year` holds the window "last image with trees .. first image without". A "yes" whose last image with trees is older than June 2018 is counted, and the number of such points is reported as "loss before summer 2018 not excluded by the reference imagery".
10. **The tuning box and the new sample S8.** The S7 frame left out the tuning box (69.85–70.15° E, 41.45–41.70° N) plus 500 m: 5,322 of the 9,321 pixels of v3 (53.2 of 93.2 ha). No label from the box was used to build v3. S8 is 30 random 10 m pixels of v3 inside the box plus 500 m, at least 100 m apart and 100 m from every earlier sample point (P-312 to P-341; `tools/make_blind_batch.py`, seed 8, drawn locally from `results/loss_patches.geojson`): the design of S7 on the complement of its frame. S8 is labelled by people only and scored as its own cell (district "Bostanlyk TZ" in `labels/validation_loss_v3_tz_strata.csv`). The precision of the whole map is the area-weighted mean of three cells: Bostanlyk outside the box (3,510 px), Zaamin (489 px), Bostanlyk inside the box (5,322 px).
11. **Hypothesis written before S8 is labelled.** In S7 (AI labels, exploratory) real loss was 7 of 7 decided points in patches of 1 ha or more and 3 of 16 in smaller patches. Prediction for S8: the share of real loss is higher in patches of 1 ha or more than in smaller ones. The map v3 is not changed whatever S8 shows.
    Note (6 Dec): the 7 of 7 and 3 of 16 count the 23 decided AI-read points inside v3 (S7 and P-258 of S6); S7 alone gives 3 of 15.
12. **What is reported.** Forest / non-forest masks: precision, recall and F1 on the 153 map-independent points. Loss map: a table of counts (confirmed loss, false alarm, missed loss, correct no-loss, unclear), the precision of v3 by area with its interval and the two bounds for "unclear", and recall and F1 as in point 1 with the number of loss points they rest on.
13. **Label files.** A label counts as AI when the labeller name contains "claude" (or is "ai", "llm", "ai_*"); the file name decides only when the file has no labeller column. Point ids are normalised (P-5, p_005 and Cyrillic look-alike letters become P-005). Values that cannot be read are listed under limitations and counted as unclear, not guessed.
14. **Degenerate bootstrap.** When every bootstrap replicate gives the same value, no interval is shown; the earlier fallback to a Wilson interval on raw counts is removed. This also applies to the forest-mask and sparse-juniper figures.
15. **Strata without any decided label** are added in full to the unseen loss behind the recall floor. A map with sample points in such a stratum is only partly checked: its precision is marked "n too small" and the strata are listed.
16. **Counts.** counts.uncertain is the number of unclear points inside that map; n_points no longer includes the 8 unscored S6 points. One row per point is written to results/validation_points.csv.

## Amendment 17 (5 Dec, 22:49: AI evidence tier, fixed before any human label inside v3 was read)

17. **AI evidence tier, pre-registered.**
    - *Rule.* A v3 patch is in the **high** AI evidence tier when its mean AlphaEarth embedding change 2018→2025 (1 − cosine similarity of the 64-band `GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL` vectors, mean over the patch's 10 m pixels) is above the 99th percentile of the same change in 150 stable-forest control pixels of its district (forest_2018 = 1 and baseline loss = 0; 4,000 random points, seed 7, first 150 kept): Bostanlyk 0.1347, Zaamin 0.3728; otherwise it is in the **low** tier. Result: 122 of 226 patches, 72.37 of 93.21 ha, all in Bostanlyk (`tools/embedding_change.py`, `results/patch_ai_evidence.csv`, `results/ai_evidence_reference.json`).
    - *No label is used.* The threshold comes from the control pixels only. The tier of every validation point inside v3 is fixed now in `labels/point_ai_tier.csv` (S7 P-282…P-311, P-258, S8 P-312…P-341; `tools/point_ai_tier.py`): Bostanlyk 19 high / 6 low, Zaamin 0 / 6, Bostanlyk TZ 28 / 2.
    - *Disclosure.* The rule was chosen after its author had seen how alternative rules (district p95, pooled p95, pooled p99) split the AI-read labels of S7 inside v3; it is justified by the different noise of the two districts in embedding space, not by those labels. The AUC of 0.71 (bootstrap 95 % interval 0.48–0.92) of the patch change against the 23 AI-read labels is an AI-versus-AI comparison, not validation.
    - *Pre-registered secondary analysis.* Precision of v3 inside the high tier and inside the low tier, from people's blind labels on S7, P-258 and S8 only (AI labels are not used), with the same estimator and intervals as the main precision: area-weighted over the three cells of point 10, with the pixel count of each tier in each cell from the patches on the 10 m grid, Wilson limits per cell combined by the MOVER rule; "n too small" or "not measured" where a cell has tier pixels but no decided person label. Expectation written now: precision in the high tier is higher than in the low tier. The low tier has 14 points, so its interval will be wide.
    - *What does not change.* The main result stays the precision of the whole v3 map. The tier is an attribute: it never changes the map and removes no patch, whatever the labels show.

## Amendments 18–20 (6 Dec, 04:27: after an independent review of the scorer and after the AI labels of S6 and S7 and the statuses they gave had been read (see the example in 19); before any person's label on a sample point, P-001 to P-341, was read; the blind batch is labelled from 07:00)

18. **The tuning-box cell scores v3 only.** S8 is drawn inside v3 only (point 10), so the cell "Bostanlyk TZ" holds no point of the baseline, v2 or Hansen loss outside v3 in the box, although those maps also map loss there. Until now the scorer put the S8 points into the estimates of all four maps, which added a v3-only cell to the frames of the other three. From now on the cell enters v3 only: the precision of v3 (point 10) with its counts, its own v3 row (precision only), the precision by AI evidence tier (point 17) and the year and cause agreement. The baseline, v2 and Hansen are estimated outside the tuning box plus 500 m, where S1–S7 were drawn. Recall and F1 of every map, v3 included, are estimated outside the box, because S8 sees no loss outside the map; the "Bostanlyk TZ" row has no recall or F1, and the F1 of v3 combines its recall with its precision outside the box. That precision of v3 outside the box is also reported (`precision.outside_box`), so that v3 can be compared with the other maps on one frame; the main result stays the precision of the whole map. S8 shares the stratum number 7 with S7 in its design file; the scorer now tells them apart by district, so an AI label never counts in S8 (labelled by people only, point 10) and S8 is not counted as S7. With the labels committed so far (no person's label in S8) no estimate or interval changes: the lists of unchecked strata of the baseline, v2 and Hansen lose "Bostanlyk TZ S1 v3"; it was v2's only one, so v2's precision is no longer partly checked (point 15) and its status before point 19 is now `measured` (before: `n_too_small`).
19. **AI-read numbers have their own status.** The precision, recall and F1 of the loss maps (overall and by district) and the year and cause agreement record who made the decided labels behind them (`labels`): for precision the points inside the map, for recall and F1 every decided point of the frame (each one enters the stratum means of the reference). A number with any AI-read label among them has the status `ai_read` (all of them AI-read) or `partly_ai_read` (some), never `measured`, `n_too_small` or `indicative`; a number that is not measured at all keeps `not_measured`. `status_n` keeps the status the number would have without this point (from its sample size and, point 15, from strata without a decided label). The forest-mask, sparse-juniper and AI-tier figures use people's labels only and carry no `labels`. Such a number is an experiment, not validation. No estimate changes. Before, for example, the Bostanlyk precision of v3 from 17 AI-read labels had the status `measured`.
20. **Recall, F1 and the 50-point requirement in words.** When point 1 is not met (fewer than 10 loss points found outside the map, or a floor below half the estimate), recall and F1 get the status `not_measured` (before: `n_too_small`); their value stays in `results/validation.json` for the record only, and the console line of `archa score` says only that they are not measured. The task's requirement, manual validation "on at least 50 points reporting Precision, Recall, and F1", is called met only when at least 50 sample points carry a person's label and the precision, recall and F1 of v3 are measured from people's labels; "partly met" with at least 50 points and a measured precision of v3 from people's labels only; otherwise "not met yet" (`tools/headline.py`, `results/headline.json` requirement_50; `tools/accuracy_report.py` prints the same line).

## Note on references (5 Dec, 22:52)

References of the form "SPEC §..." in this file and in `docs/runs.md` point to the team's internal planning document, which is not published. The method and the validation design they refer to are described in `README.md`, section 4.
