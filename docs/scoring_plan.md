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

## Tests before the real labels

- Every pixel mapped as loss gives recall 1; an empty map gives recall 0.
- A map identical to the reference gives P = R = F1 = 1.
