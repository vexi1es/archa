# AI usage

Claude Code (Claude Opus 5.5) assisted with drafting code and documents. For each component: what AI drafted, what a person changed, and how it was checked.

| Component | Status | What AI drafted | What a person changed | How it was checked |
|---|---|---|---|---|
| `pipeline/archa/config.py`, `aoi.py` | AI draft, reviewed | Settings and OSM outline loading | — | Ran `archa level` and `archa sample-types` |
| `pipeline/archa/gee/masks.py`, `composites.py` | AI draft, to be reviewed by hand | Scene masks (Cloud Score+, snow, water, terrain shadow) and July–August composites | — | L2A/L1C coverage check on both districts |
| `pipeline/archa/level.py` | AI draft, reviewed | L2A vs L1C decision rule of SPEC §9.1 | — | Decision logged in `docs/runs.md` |
| `pipeline/archa/sampling.py` | AI draft, to be reviewed by hand | Map-independent stratified validation sample | — | Point counts per stratum checked |
| `pipeline/archa/baseline.py` | AI draft, to be reviewed by hand | P0 baseline: forest stage A, ΔNDVI, loss with MMU | — | Tuning-zone export first |
| `pipeline/archa/patches.py`, `process.py`, `stats.py`, `chain.py` | AI draft, reviewed against outputs | Two-step yearly series (20 m asset, then patch means), dating, causes, flags, priority, statistics | — | EECU per task logged in `docs/runs.md`; patch counts and areas compared with the rasters |
| `pipeline/archa/improved.py` | AI draft from rules decided with the team | Improved loss v2 and v3 masks | The team chose v2 at 18:22 and v3 at 18:55 after the blind checks | Each rule written in `docs/runs.md` before its check points were drawn |
| `pipeline/archa/score.py`, `tests/test_score.py` | AI draft, adversarially reviewed by separate AI reviewers | Stehman estimators, S1 split by v2 and v3, bootstrap, agreement | — | Unit tests (identical map → 1, everything mapped → recall 1, empty map → recall 0, weights) |
| `tools/wayback_chips.py`, `tools/ai_label_report.py`, `tools/osm_roads.py` | AI draft | Esri Wayback image chips for labelling, label summaries, OSM roads | — | Chips checked by eye |
| Labels of strata S6 and S7 (`labels/labels_claude_blind*.csv`) | **Labelled by AI**, blind | Two independent AI labellers per point looked only at Esri Wayback chips (no map, no strata), a third decided where they differed | — | Agreement between the two AI labellers (loss kappa 0.82 and 0.90); agreement with the team on the overlap points is reported in `results/validation.json` |
| Web app (`web/`), API (`server/`) | AI draft, reviewed in the browser | Map, list, patch card, export, validation and about views | Design by the team (palette, fonts, layout) | Screenshots at 1440 px and 390 px |
