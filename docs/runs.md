# Run log

One line per run: what changed, why, and the numbers before and after. Decision rules are written here before results are seen.

| Time (UTC+5) | Command | What changed / decided | Result |
|---|---|---|---|
| 5 Dec 17:40 | `archa level` | Rule written before the run (SPEC §9.1): use L2A only if its July–August 2018 share of pixels with ≥ 3 clear views reaches 95 % of the L1C share in both districts | Bostanlyk: L2A 6 scenes, 7.5 % vs L1C 77 scenes, 97.6 %. Zaamin: L2A 4 scenes, 6.8 % vs L1C 62 scenes, 99.9 %. Decision: **L1C for all years** (D16) |
| 5 Dec 17:36 | `archa baseline --level L1C tuning` | L1C → L2A NDVI fit on summer 2023 over the tuning zone (30 m): NDVI_L2A = −0.0226 + 1.2293 · NDVI_L1C. Converted thresholds (SPEC §9.1 step 6): forest NDVI_L1C ≥ 0.3845 (= 0.45 on L2A), loss ΔNDVI_L1C ≤ −0.1220 (= −0.15 on L2A) | Tuning-zone exports queued to measure EECU |
| 5 Dec 17:40 | `archa baseline --level L1C bostanlyk zaamin` | Same thresholds; P0 and true-colour assets for both districts | Queued; EECU of the tuning zone was ≈ 1 EECU-hour while still running, far below the 150 EECU-hour Community quota |
| 5 Dec 18:00 | — (pre-registration) | **Improved loss version, written before any validation label is read** (SPEC §9.4, D28): improved = baseline loss pixel AND relative drop ΔNDVI / NDVI_2018 ≤ −25 % AND ≥ 3 clear views in both summers AND not water, snow or terrain shadow (already masked per scene). Persistence stays an attribute, not a filter. Flags (D38) never remove patches unless the loss tuning set shows that removing flagged patches raises precision; that check is logged here before the final scoring. Baseline and improved are scored once each, on the same validation points | — |
| 5 Dec 17:55 | `archa baseline` (Bostanlyk) | P0 and true-colour exports finished | EECU: true colour 7.6 h; P0 ≈ 20 h (Community quota 150 h/month) |
