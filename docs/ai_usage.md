# AI usage

Claude Code (Claude Opus 5.5) assisted with drafting code and documents. For each component: what AI drafted, what a person changed, and how it was checked.

| Component | Status | What AI drafted | What a person changed | How it was checked |
|---|---|---|---|---|
| `pipeline/archa/config.py`, `aoi.py` | AI draft, reviewed | Settings and OSM outline loading | — | Ran `archa level` and `archa sample-types` |
| `pipeline/archa/gee/masks.py`, `composites.py` | AI draft, to be reviewed by hand | Scene masks (Cloud Score+, snow, water, terrain shadow) and July–August composites | — | L2A/L1C coverage check on both districts |
| `pipeline/archa/level.py` | AI draft, reviewed | L2A vs L1C decision rule of SPEC §9.1 | — | Decision logged in `docs/runs.md` |
| `pipeline/archa/sampling.py` | AI draft, to be reviewed by hand | Map-independent stratified validation sample | — | Point counts per stratum checked |
| `pipeline/archa/baseline.py` | AI draft, to be reviewed by hand | P0 baseline: forest stage A, ΔNDVI, loss with MMU | — | Tuning-zone export first |
