# Near-real-time alerts on new Sentinel-2 acquisitions

The loss map v3 is a one-off answer for 2018 → 2025 and stays frozen. This feature turns it into a monitoring
tool: every few days it looks for new Sentinel-2 L1C acquisitions over Bostanlyk and Zaamin, and for each clear
summer acquisition it lists **candidate sites** where forest of the last product summer lost NDVI in that one
scene. It is the bonus item "automated near-real-time alerts (Telegram/email) on new Sentinel-2 acquisitions"
of the Challenge 4 brief (section 6).

Code: `pipeline/archa/alerts.py` (rules), `tools/watch_new_scenes.py` (command line), `tests/test_alerts.py`
(offline, Earth Engine and Telegram mocked). Nothing in the product pipeline or in `results/loss_patches.*` is
changed; the module imports the pipeline's thresholds, masks and assets.

## What it does

| Step | What | Earth Engine cost |
|---|---|---|
| `check` | Acquisition days over each district newer than `data/alerts_state.json` (git-ignored; first run: last 30 days). For each day: MGRS tiles, tile cloud %, whether Cloud Score+ exists yet, the share of the district's forest-2018 pixels inside the footprint (`coverage`) and the share of those that are clear (`valid_share`) after the product's own per-scene masks (`gee/masks.make_masker`: Cloud Score+ cs_cdf ≥ 0.60, snow NDSI > 0.4, terrain self-shadow cos i < 0.25, JRC water), on a 100 m grid like `level.clear_share`. | metadata + one 100 m mean per day; 28 days of summer 2025 for Bostanlyk took 40 s |
| `detect` | One acquisition day, one district. NDVI of the masked scene (L1C, the product scale) minus the reference. Details below. | a check of the 20 days before, two 20 m reductions and one 10 m vectorisation: about 2 min per district (interactive calls; a 5-minute limit applies) |
| `notify` | Short message per assessed acquisition; Telegram only with `--send` and both variables; always writes `results/alerts/latest.json` and a GeoJSON of the candidates. | none |
| `run` | `check` + `detect` for every assessable new acquisition + `notify`. The command to schedule. | as above |
| `replay` | `detect` + `notify` on a past date, for demonstration. | as `detect` |

### Detection rule (all thresholds are the product's own)

- **Reference** = per-pixel median of the product's July–August NDVI composites from 2018 to the last summer
  before the scene (`series_<district>` asset, summers with ≥ 3 clear views): 2018–2024 for a 2025 scene,
  2018–2025 from 2026 on. The first version compared with the last summer alone; on the 2025-08-28 replay that
  gave 2,384 sites, because summer 2024 was the greenest of the series (docs/runs.md, 18:45). The median gave
  1,917. `ARCHA_ALERTS_REFERENCE=last` switches back.
- **Forest domain** = forest 2018 in P0 (`p0_<district>`, NDVI_L1C ≥ 0.3845 = 0.45 on L2A) AND forest in the
  last summer before the scene (same threshold) AND trees in 2018 by the v3 prior (Hansen treecover2000 ≥ 30 % OR WorldCover
  2020 trees OR Dynamic World 2018 P(trees) ≥ 0.5) AND not cropland AND not within 100 m of a 2018 settlement
  (`improved.mask_v3` constants).
- **Scene offset** = median of (scene NDVI − reference NDVI) over the clear forest domain. A single scene is
  hazier or browner as a whole than a two-month median; the offset is subtracted from every pixel first.
- **Candidate pixel** = domain AND corrected drop ≤ −0.122 (= −0.15 on L2A, `config.LOSS_DNDVI`) AND corrected
  drop / reference NDVI ≤ −25 % (`improved.REL_DROP`) AND scene NDVI below the forest threshold, on clear pixels
  only.
- **Candidate site** = 8-connected group of ≥ 10 pixels at 10 m (0.1 ha, `config.MMU_PIXELS`).
- **Seen again**: the latest clear acquisition of the same season in the 20 days before (≥ 90 % of the forest
  in its footprint, passes the guard) is run through the same pixel rule with its own offset. `repeat_share` = share
  of a site's pixels that are candidates there too; `confirmed` = `repeat_share` ≥ 0.5. Confirmed sites are listed
  first. This is an attribute, not a filter: the site list is still from one acquisition.
- **New or known**: a site that intersects a patch of the frozen v3 map (`results/loss_patches.geojson`) is listed
  under `known_v3` with the patch ids; only the others count as new.
- **Guard**: outside June–September, or when the footprint holds < 20 % of the district's forest, or when
  < 50 % of the forest inside the footprint is clear, or when Cloud Score+ is not published yet, the result is
  **"no assessment"** with the reason, never "no loss". In the snow season `detect` returns before any Earth
  Engine call.

Every candidate carries `status: "requires_review"`.

## Commands

From the repository root, with Earth Engine authenticated (`EE_PROJECT` as in `.env.example`):

```powershell
python tools/watch_new_scenes.py check                       # new acquisitions since the state file; updates it
python tools/watch_new_scenes.py check --since 2025-06-30 --today 2025-08-31 --no-save --district bostanlyk
python tools/watch_new_scenes.py detect --date 2025-08-28 --district bostanlyk     # dry run
python tools/watch_new_scenes.py replay --date 2025-08-28 --district bostanlyk     # dry run, keeps replay_<date>.json
python tools/watch_new_scenes.py run                         # check + detect + notify, dry run
python tools/watch_new_scenes.py run --send --env-file .env  # the same, and send to Telegram
python tools/watch_new_scenes.py notify --send --env-file .env   # send the messages of results/alerts/latest.json
```

**Sending is opt-in.** A message goes to Telegram only when the command has `--send` AND both
`TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set (in the environment, or read from the file given with
`--env-file`, which takes only those two lines). Without `--send` every command prints the message and writes the
JSON, even when the variables are present. The token and chat id are never printed or written to JSON. Only
assessed acquisitions are sent; "no assessment" records are kept in the JSON.

## Scheduling every five days (Sentinel-2 revisit)

Nothing is installed by this repository; these are examples.

Windows Task Scheduler (one line, run from the repository folder):

```powershell
schtasks /Create /TN "Archa alerts" /SC DAILY /MO 5 /ST 09:00 /TR "cmd /c cd /d D:\path\to\archa && python tools\watch_new_scenes.py run --send --env-file .env >> data\alerts.log 2>&1"
```

cron (Linux/macOS), 09:00 every fifth day:

```cron
0 9 */5 * * cd /path/to/archa && EE_PROJECT=your-project python tools/watch_new_scenes.py run --send --env-file .env >> data/alerts.log 2>&1
```

GitHub Actions (text only, not added to the repository; needs a service account for Earth Engine and
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `EE_SERVICE_ACCOUNT_KEY` as repository secrets):

```yaml
name: archa-alerts
on:
  schedule: [{cron: "0 4 */5 * *"}]   # 09:00 Tashkent
  workflow_dispatch: {}
jobs:
  alerts:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: {python-version: "3.10"}
      - run: pip install -r requirements.txt
      - run: echo '${{ secrets.EE_SERVICE_ACCOUNT_KEY }}' > key.json
      - run: python tools/watch_new_scenes.py run --send
        env:
          EE_PROJECT: your-project
          GOOGLE_APPLICATION_CREDENTIALS: key.json
          TELEGRAM_BOT_TOKEN: ${{ secrets.TELEGRAM_BOT_TOKEN }}
          TELEGRAM_CHAT_ID: ${{ secrets.TELEGRAM_CHAT_ID }}
```

On a runner the state file does not persist between runs; keep `data/alerts_state.json` as a workflow artifact or
cache, or the run falls back to the last 30 days.

## Replay on record

All runs on 5 Dec 2026 23:00–23:45 (UTC+5), interactive Earth Engine calls only; outputs in `results/alerts/`.

| Run | Result |
|---|---|
| `check --district bostanlyk --since 2025-06-30 --today 2025-08-31 --no-save` → `check_summer2025_bostanlyk.json` | 28 acquisition days: 3 no assessment for cloud (07-09, 07-27, 08-23), 25 assessable, 12 of which cover only a third to two thirds of the forest (the other orbit) |
| `replay --date 2025-07-19 --district bostanlyk zaamin` → `replay_2025-07-19.json`, `latest.json`, two GeoJSON | **Bostanlyk**: 100 % clear; 334 new candidate sites, 72.2 ha; 170 of them (42.1 ha) seen again on 2025-07-14; 9 more touch v3 patches dated 2019–2024. **Zaamin**: 92 % of the forest in the footprint, 100 % clear; 6 sites, 0.8 ha (4 seen again on 2025-07-17) |
| `replay --date 2025-08-28 --district bostanlyk` → `replay_2025-08-28.json` | 98 % clear; scene offset −0.074; **1,917 sites, 621 ha**, 1,780 seen again on 2025-08-18: late-August browning and lower sun, not loss. A single late-summer scene against July–August medians is mostly phenology |
| `check --today 2026-12-05` → `check_2026-12-05.json`, state file written | 13 acquisition days per district since 6 Nov 2026, all **no assessment (outside June–September)**, though some had 75–83 % clear pixels |

What it does not do: it did not re-find the two v3 patches the frozen map dates to 2025 (`BOS-2025-0001`, 0.22 ha;
`ZAA-2025-0001`, 0.26 ha). By construction it cannot re-find v3 patches dated 2019–2024, because their pixels were
no longer forest in summer 2024 and so are outside the domain. None of the candidates has been looked at in imagery;
the 3.2 ha site at 41.5405, 69.6994 (drop −0.64, seen twice) is the first one to check.

## Limits

- **Single-scene noise.** One acquisition is compared with July–August medians. Haze, thin cloud missed by Cloud
  Score+, sun angle in late summer and drought browning all lower NDVI. The 2025-08-28 replay shows how far this
  goes: 621 ha of candidates in one scene, against 93 ha in the whole 2018–2025 v3 map. Mid-July
  scenes are far quieter (72 ha); treat late-August and September alerts with suspicion. "Seen again" does not
  filter phenology, which repeats too. The scene offset removes the part common to
  the whole district, not local effects. Candidates are leads for a look at the imagery, not loss.
- **Snow season.** From October to May the districts' forests are under snow or leaf-off; there is no assessment,
  by design. A real monitoring year has about four useful months.
- **Unvalidated.** No candidate has been checked against imagery or on the ground. The product map v3 itself was
  checked (45 % of decided points real loss in the AI check, human check pending); the alerts have no accuracy
  figure at all.
- **Cloud Score+ lag.** Cloud Score+ appears a few days after an acquisition; until then the day is "no assessment"
  and is not re-checked automatically once the state file has moved past it. Re-run `detect --date` for such days.
- **Reference age.** From 2026 on every scene is compared with summer 2025, so a loss in 2026 stays a candidate in
  every later scene until the reference is updated by a new product run.

## `results/alerts/latest.json` (schema `archa-alerts/1`)

```jsonc
{
  "schema": "archa-alerts/1",
  "generated_at": "2026-12-06T01:23:45+00:00",  // UTC
  "mode": "replay",                              // "live" (run) | "replay" | "detect"
  "disclaimer": "Candidates from a single acquisition, not validated",
  "method": { "level": "L1C", "forest_ndvi_l1c": 0.3845, "loss_dndvi_l1c": -0.122, "mmu_ha": 0.1,
              "season_months": [6, 7, 8, 9], "valid_min": 0.5, "reference": "...", "domain": "...",
              "scene_offset": "...", "candidate": "...", "masks": "...", "known": "..." },
  "acquisitions": [
    {
      "district": "Bostanlyk", "key": "bostanlyk", "date": "2025-08-28",
      "status": "assessed",                    // "assessed" | "no_assessment"
      "reason": null,                          // text when status is "no_assessment"
      "reference_summer": 2024,
      "coverage": 1.0,                         // forest inside the footprint / district forest (0-1)
      "valid_share": 0.98,                     // clear / forest inside the footprint (0-1)
      "domain_ha": 12345.6, "scene_offset": -0.03,
      "n_raw": 120, "truncated": false,        // polygons from Earth Engine; truncated at 3000
      "n_new": 100, "n_known_v3": 20, "new_area_ha": 45.6,
      "confirm_date": "2025-08-18",            // previous clear acquisition used for "seen again", or null
      "n_new_confirmed": 60, "new_confirmed_area_ha": 30.1,
      "geojson": "results/alerts/candidates_bostanlyk_2025-08-28.geojson",
      "candidates": [                          // new sites: confirmed first, then largest first
        { "id": "ALR-BOS-20250828-001", "area_ha": 1.23, "lon": 70.01, "lat": 41.61,
          "mean_drop": -0.31,                  // mean offset-corrected NDVI change, L1C scale
          "valid_share": 0.97,                 // clear share of the forest within 100 m (cloud-edge check)
          "repeat_share": 0.8, "confirmed": true,  // share of pixels also dropped in confirm_date; >= 0.5
          "status": "requires_review",
          "links": { "scene": "https://browser.dataspace.copernicus.eu/...", "map": "https://www.openstreetmap.org/..." } }
      ],
      "known_v3": [ { "id": "KNOWN-BOS-20250828-001", "v3_ids": ["BOS-2023-0002"], "v3_years": [2023], "...": "as above" } ]
    }
  ],
  "messages": ["Archa forest alert: Bostanlyk, ..."],
  "delivery": [ { "district": "Bostanlyk", "date": "2025-08-28", "channel": "dry_run", "sent": false, "detail": "printed only" } ]
}
```

A "no assessment" record has the same keys with empty lists (`coverage`, `domain_ha`, `scene_offset` may be
missing). The GeoJSON next to it holds the polygons (EPSG:4326) with the same properties plus `kind`
(`new` | `known_v3`), `district`, `date` and `scene_link`.
`results/alerts/replay_<date>.json` is a copy of `latest.json` from a replay; `check_*.json` are `check` lists.
