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
