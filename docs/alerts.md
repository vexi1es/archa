# Near-real-time alerts on new Sentinel-2 acquisitions

The loss map v3 is a one-off answer for 2018 → 2025 and stays frozen. This feature turns it into a monitoring
tool: every few days it looks for new Sentinel-2 L1C acquisitions over Bostanlyk and Zaamin, and for each clear
summer acquisition it lists **candidate sites** where forest of the last product summer lost NDVI, and by default
it keeps only the sites that show the same drop on the previous clear acquisition as well and are at least 0.5 ha. It is the bonus item "automated near-real-time alerts (Telegram/email) on new Sentinel-2 acquisitions"
of the Challenge 4 brief (section 6).

Code: `pipeline/archa/alerts.py` (rules), `tools/watch_new_scenes.py` (command line), `tests/test_alerts.py`
(offline, Earth Engine and Telegram mocked). Nothing in the product pipeline or in `results/loss_patches.*` is
changed; the module imports the pipeline's thresholds, masks and assets.

## What it does

| Step | What | Earth Engine cost |
|---|---|---|
| `check` | Acquisition days over each district newer than `data/alerts_state.json` (git-ignored; first run: last 30 days). For each day: MGRS tiles, tile cloud %, whether Cloud Score+ exists yet, the share of the district's forest-2018 pixels inside the footprint (`coverage`) and the share of those that are clear (`valid_share`) after the product's own per-scene masks (`gee/masks.make_masker`: Cloud Score+ cs_cdf ≥ 0.60, snow NDSI > 0.4, terrain self-shadow cos i < 0.25, JRC water), on a 100 m grid like `level.clear_share`. | metadata + one 100 m mean per day; 28 days of summer 2025 for Bostanlyk took 40 s |
| `detect` | One acquisition day, one district. NDVI of the masked scene (L1C, the product scale) minus the reference, confirmed on the previous clear acquisition, then the size floor. Details below. | a check of the 20 days before, two 20 m reductions and one 10 m vectorisation: about 2 min per district (interactive calls; a 5-minute limit applies) |
| `notify` | Short message per assessed acquisition; Telegram only with `--send` and both variables; always writes `results/alerts/latest.json` and a GeoJSON of the candidates. | none |
| `run` | `check` + `detect` for every assessable new acquisition + `notify`. The command to schedule. | as above |
| `replay` | `detect` + `notify` on a past date, for demonstration. | as `detect` |

### Detection rule (all thresholds are the product's own)

- **Reference** = per-pixel median of the product's July–August NDVI composites from 2018 to the last summer
  before the scene (`series_<district>` asset, summers with ≥ 3 clear views): 2018–2024 for a 2025 scene,
  2018–2025 from 2026 on. The first version compared with the last summer alone; on the 2025-08-28 replay that
  gave 2,384 sites, because summer 2024 was the greenest of the series (docs/runs.md, 18:45). The median gave
  1,917. `ARCHA_ALERTS_REFERENCE=last` switches back.
- **Forest (candidate pixels)** = forest 2018 in P0 (`p0_<district>`, NDVI_L1C ≥ 0.3845 = 0.45 on L2A) AND
  above the same threshold in the latest previous product summer (2024 for a 2025 acquisition).
- **Product tree land** (`_tree_land`, the masks of the v3 rule, `improved.mask_v3`) = trees in 2018 by the strict
  prior (Hansen treecover2000 ≥ 30 % OR WorldCover 2020 trees OR Dynamic World July–August 2018 P(trees) ≥ 0.5) AND
  not cropland (WorldCover 2020 class 40 OR Dynamic World 2018 P(crops) ≥ 0.5) AND outside 2018 settlements (mean Dynamic World
  2018 P(built) within 100 m below 0.15) AND not a pixel of an existing v3 site (`loss_v3_<district>` asset). The guard and the scene offset are
  computed on forest AND tree land.
- **Scene offset** = median of (scene NDVI − reference NDVI) over the clear forest on tree land. A single scene is
  hazier or browner as a whole than a two-month median; the offset is subtracted from every pixel first.
- **Candidate pixel** = forest AND corrected drop ≤ −0.122 (= −0.15 on L2A, `config.LOSS_DNDVI`) AND corrected
  drop / reference NDVI ≤ −25 % (`improved.REL_DROP`) AND scene NDVI below the forest threshold, on clear pixels
  only.
- **Candidate site** = 8-connected group of ≥ 10 pixels at 10 m (0.1 ha, `config.MMU_PIXELS`).
- **Two-date confirmation (default of `detect`, `run`, `replay`)**: the product's rule "the drop must hold",
  applied to acquisitions. The previous clear acquisition (latest one of the same season in the 20 days before
  with ≥ 90 % of the forest in its footprint that passes the guard, or `--confirm-date`) goes through the same pixel
  rule with its own offset. `repeat_share` = share of a site's pixels that are candidates there too; a site counts
  only if `repeat_share` ≥ 0.5 (`confirmed`). Without such an acquisition the answer is "no assessment".
  `--single-date` switches confirmation off.
- **Tree-land step (default)**: a site counts only if ≥ 50 % of its pixels are product tree land
  (`tree_share`, `on_tree_land`). `--loose` skips this step (forest by NDVI alone, the first version).
- **Size floor**: the tree-land part of the site (`tree_area_ha` = area × `tree_share`) must be ≥ 0.5 ha
  (`--min-ha`, `MIN_ALERT_HA`). Sites keep the product's 0.1 ha MMU shape.
- **Funnel**: every record counts the sites at each step (`funnel`: single date → two dates → tree land → size
  floor), and
  the GeoJSON keeps every site with its `stage`, so the app can show the narrowing.
- **New or known**: a site that intersects a patch of the frozen v3 map (`results/loss_patches.geojson`) is listed
  under `known_v3` with the patch ids; only the others count as new.
- **Season window: 1 June – 15 August.** Outside it the answer is "no assessment (season)". Evidence: on the
  late-August scene of 2025-08-28 (98 % clear) the single-date rule flagged **1,917 sites, 621 ha** in Bostanlyk,
  and 1,780 of them repeated on 2025-08-18; on 2025-07-19 the same first-version rule flagged 334 sites, 72 ha. Late-summer browning and
  lower sun repeat from scene to scene, so confirmation alone does not remove them; the window does. (First version,
  commit 927e9c3, `results/alerts/replay_2025-08-28.json` there.)
- **Guard**: outside the season window, or when the footprint holds < 20 % of the district's forest, or when
  < 50 % of the forest inside the footprint is clear, or when Cloud Score+ is not published yet, the result is
  **"no assessment"** with the reason, never "no loss". Outside the window `detect` returns before any Earth
  Engine call.

Every candidate carries `status: "requires_review"`.

## Commands

From the repository root, with Earth Engine authenticated (`EE_PROJECT` as in `.env.example`):

```powershell
python tools/watch_new_scenes.py check                       # new acquisitions since the state file; updates it
python tools/watch_new_scenes.py check --since 2025-06-30 --today 2025-08-31 --no-save --district bostanlyk
python tools/watch_new_scenes.py detect --date 2025-07-19 --district bostanlyk     # dry run, two dates, >= 0.5 ha
python tools/watch_new_scenes.py replay --date 2025-07-19 --district bostanlyk zaamin   # dry run, keeps replay_<date>.json
python tools/watch_new_scenes.py replay --date 2025-07-19 --confirm-date 2025-07-14 --district bostanlyk
python tools/watch_new_scenes.py detect --date 2025-07-19 --single-date --min-ha 0.1    # the noisy single-date list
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

Interactive Earth Engine calls only, 5–6 Dec 2026 (UTC+5); outputs in `results/alerts/`.

| Run | Result |
|---|---|
| `replay --date 2025-07-19 --district bostanlyk zaamin` → `replay_2025-07-19.json`, `latest.json`, two GeoJSON, thumbnails in `replay_2025-07-19/` | **Bostanlyk** (100 % clear, confirmed by 2025-07-14; **list cut at 3,000 polygons**, `truncated: true`, all returned sites west of 70.35° E, so the eastern 43 % of the district was not assessed and these counts are a lower bound): **2,983 sites on the single date → 1,429 on two dates → 127 on product tree land → 8 at ≥ 0.5 ha** (13.3 ha). **Zaamin** (92 % of the forest in the footprint, confirmed by 2025-07-17): 796 → 759 → 5 → 0, so the message reads "No new candidates on tree-covered land; 754 changes on other land ignored, 5 on tree land smaller than 0.5 ha" |
| `check --district bostanlyk --since 2025-06-30 --today 2025-08-31 --no-save` → `check_summer2025_bostanlyk.json` | 28 acquisition days in July–August 2025: 18 assessable, 2 too cloudy (07-09, 07-27), 8 after 15 August (season) |
| `check --since 2026-11-05 --today 2026-12-05` → `check_2026-12-05.json`, state file written | 13 acquisition days per district, all **no assessment (season)**, though some had 75–83 % clear pixels |

Overlap with the frozen v3 map (offline): none of the 8 alerts touches a v3 patch (v3 pixels are excluded from
tree land, and sites that touch a v3 polygon are listed separately: 17 single-date sites, none an alert). The two v3
patches dated 2025 (`BOS-2025-0001`, 0.22 ha; `ZAA-2025-0001`, 0.26 ha) were not re-found. By construction, v3
patches dated 2019–2024 cannot be re-found, because their pixels were no longer forest in summer 2024.

The first version (commit 2a71b2f, the reference was the same) cut candidate pixels from forest on tree land directly
and gave 334 → 170 → 13. The new default counts the tree-land step separately and also excludes v3 pixels.

### What the 8 alerts look like: AI-read preview, NOT validation

`python tools/watch_new_scenes.py thumbs --out results/alerts/replay_2025-07-19` saves two 800 m true-colour
thumbnails per alert: the summer 2024 composite (masked, white = water or cloud) and the 2025-07-19 scene, with the
site outline in yellow. An AI model (Claude) looked at them. The notes are in `replay_2025-07-19/ai_preview.json`
and are attached to the candidates as `ai_preview` (`preview` command), labelled as not validation.

| Alert | ha | AI-read note |
|---|---|---|
| ALR-BOS-20250719-0023 | 5.12 | green plot by a road became four dark rectangular blocks (ponds, panels or structures): construction, probably not forest |
| ALR-BOS-20250719-0092 | 1.64 | no visible change; shaded ravine, a little browner; weakest drop |
| ALR-BOS-20250719-0104 | 1.52 | new buildings and terraced earthworks along a road; green strip thinner: plausible loss to development |
| ALR-BOS-20250719-0106 | 1.49 | field, green in 2024, bare or harvested in 2025: cropland |
| ALR-BOS-20250719-0134 | 1.23 | narrow strip along a wooded gully, faint lighter line: track or dry stream bed? unclear |
| ALR-BOS-20250719-0143 | 1.14 | field next to 0106: cropland |
| ALR-BOS-20250719-0261 | 0.61 | reservoir shoreline strip below a built-up area turned bare: water level or shore works |
| ALR-BOS-20250719-0308 | 0.52 | garden or yard inside a lakeside village |

Reading (the eight alerts in the western part of Bostanlyk): none of them is a clear forest clearing at 10 m; one (0104) shows plausible tree or shrub loss to development. Two are real human land changes (0023 and 0104,
construction), one is unclear (0134), and five are fields, a garden, a shoreline or no visible change. These are
cases where the product's 2018 tree prior is wrong at field scale. Tree-land filtering removes 91 % of the two-date
changes, but the remaining alerts still need a human look.

## Limits

- **Scene noise.** Each acquisition is compared with July–August medians. Haze, thin cloud missed by Cloud
  Score+, sun angle and drought browning all lower NDVI. On 2025-07-19, in the part of Bostanlyk that the polygon cap kept (west of about 70.35° E), two-date confirmation halves the list (2,983 →
  1,429), product tree land keeps 127 and the size floor 8. Of those 8, the AI-read preview reads two as construction sites (one with plausible tree or shrub loss, ALR-BOS-20250719-0104), five as false alarms and one as unclear. Phenology repeats between scenes, which is why the season ends on 15 August
  (621 ha on 2025-08-28 against 93 ha in the whole 2018–2025 v3 map). The scene offset removes only the part
  common to the whole district. Alerts are leads for a look at the imagery, not loss.
- **Polygon cap.** `detect` keeps the first 3,000 polygons Earth Engine returns (`MAX_FEATURES` in
  `pipeline/archa/alerts.py`), before the two-date, tree-land and size steps. On 2025-07-19 Bostanlyk reached the cap
  (`truncated: true`) and the list stops at about 70.35° E, so the eastern 43 % of the district (213,541 of 491,572 ha)
  was not assessed and the counts are a lower bound. The first version of the rule (commit 2a71b2f) returned a complete
  list on the same date (343 polygons, `truncated: false`), with 113 sites and one alert (ALR-BOS-20250719-0011,
  0.59 ha) east of that line. A complete run needs a higher cap or one run per Sentinel-2 tile. The Telegram text
  does not mention the cap yet.
- **Short season.** Assessment runs from 1 June to 15 August: about ten weeks a year, with no assessment from
  mid-August to May, by design.
- **Unvalidated.** No person has looked at any candidate on high-resolution imagery or on the ground; the
  AI-read thumbnail notes above are not a check. The accuracy of the product map v3 comes only from people's blind
  labels and is reported in `docs/ACCURACY_REPORT.md`; the alerts have no accuracy figure at all.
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
  "disclaimer": "Candidates seen on two acquisitions, none validated",   // single-date mode: "Candidates from a single acquisition, not validated"
  "method": { "level": "L1C", "forest_ndvi_l1c": 0.3845, "loss_dndvi_l1c": -0.122, "mmu_ha": 0.1,
              "season": "06-01..08-15", "min_alert_ha": 0.5, "confirmation": "...", "valid_min": 0.5,
              "reference": "...", "domain": "...", "scene_offset": "...", "candidate": "...", "masks": "...", "known": "..." },
  "acquisitions": [
    {
      "district": "Bostanlyk", "key": "bostanlyk", "date": "2025-07-19",
      "status": "assessed",                    // "assessed" | "no_assessment"
      "reason": null,                          // text when status is "no_assessment" (starts with "season:" outside the window)
      "mode": "two_dates",                     // "two_dates" (default) | "single_date"
      "min_alert_ha": 0.5,
      "reference_summer": 2024,
      "coverage": 1.0,                         // forest inside the footprint / district forest (0-1)
      "valid_share": 0.98,                     // clear / forest inside the footprint (0-1)
      "domain_ha": 12345.6, "scene_offset": -0.03,
      "n_raw": 3000, "truncated": true,        // polygons from Earth Engine; true when the list reached MAX_FEATURES (3000): the funnel below is then a lower bound
      "confirm_date": "2025-07-14", "confirm_scene_offset": -0.0038,   // null in single-date mode
      "land": "product_tree_land",             // "product_tree_land" (default) | "forest_ndvi" (--loose)
      "funnel": {                              // new sites (not touching v3) after each step; n and area_ha
        "single_date": {"n": 2983, "area_ha": 1361.03},
        "two_dates":   {"n": 1429, "area_ha": 809.11},   // null in single-date mode
        "tree_land":   {"n": 127,  "area_ha": 35.77},    // null with --loose
        "size_floor":  {"n": 8,    "area_ha": 13.27},    // = the alerts
        "known_v3": {"single_date": {"n": 17, "area_ha": 15.36}, "alerts": {"n": 0, "area_ha": 0}}
      },
      "n_new": 8, "new_area_ha": 13.27, "n_known_v3": 0,   // alerts only
      "geojson": "results/alerts/candidates_bostanlyk_2025-07-19.geojson",   // every site, with its stage
      "candidates": [                          // the alerts, largest first
        { "id": "ALR-BOS-20250719-0023", "area_ha": 5.12, "lon": 69.70, "lat": 41.54, "stage": "alert",
          "tree_share": 0.625, "on_tree_land": true, "tree_area_ha": 3.2,
          "ai_preview": "Real land change, probably not forest: ...",   // only after the preview command
          "mean_drop": -0.31,                  // mean offset-corrected NDVI change, L1C scale
          "valid_share": 0.97,                 // clear share of the forest within 100 m (cloud-edge check)
          "repeat_share": 1.0, "confirmed": true,  // share of pixels also dropped on confirm_date; >= 0.5
          "status": "requires_review",
          "links": { "scene": "https://browser.dataspace.copernicus.eu/...", "map": "https://www.openstreetmap.org/..." } }
      ],
      "known_v3": [ { "id": "KNOWN-BOS-20250719-0001", "v3_ids": ["BOS-2019-0015"], "v3_years": [2019], "...": "as above; alerts that touch v3" } ]
    }
  ],
  "messages": ["Archa forest alert: Bostanlyk, ..."],
  "delivery": [ { "district": "Bostanlyk", "date": "2025-07-19", "channel": "dry_run", "sent": false, "detail": "printed only" } ]
}
```

A "no assessment" record has the same keys with empty lists and `funnel: null` (`coverage`, `domain_ha`,
`scene_offset` may be missing). The GeoJSON next to it holds **every** site of the acquisition (EPSG:4326) with the
same properties plus `stage` (`single_date` | `two_dates` | `tree_land` | `alert`, the last step it passed), `kind`
(`new` | `known_v3`), `district`, `date` and `scene_link`.

Top level also carries `ai_preview` {`source`, `note`} once AI-read notes are attached; its `note` says it is not
validation.

The message (Telegram or printed) reads: district and date; "N candidates on two dates (…; X on this date alone);
T on tree-covered land, M of them above 0.5 ha; K changes on other land ignored; none validated." (or "No new
candidates on tree-covered land; K changes on other land ignored, S on tree land smaller than 0.5 ha.") and the five
largest alerts with area, coordinates and a Copernicus Browser link;
the count of alerts touching v3; "Candidates seen on two acquisitions, none validated."
`results/alerts/replay_<date>.json` is a copy of `latest.json` from a replay; `check_*.json` are `check` lists.
