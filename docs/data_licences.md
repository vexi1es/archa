# Data licences

## Our results

The products in `results/` (loss patches in every format, GeoTIFFs, tables, statistics, validation report) are released under **CC BY 4.0**. Credit: "Team Archa, Uzspace Hackathon 2026".

Exception: the fields `district`, `protected_area`, `dist_road_m` and `cause_detail` (and `cause_group` / `cause_label`, which derive from `cause_detail`) of the loss patches in every format, and the files `data/aoi/osm_aoi_2026-12-05.geojson`, `data/aoi/osm_places_2026-12-05.geojson` and `data/osm/roads.geojson`, are derived from OpenStreetMap. They are © OpenStreetMap contributors and available under the Open Database License 1.0 (https://opendatacommons.org/licenses/odbl/1-0/, see https://www.openstreetmap.org/copyright). The method that derives them is in `tools/osm_roads.py` and `pipeline/archa/process.py`.

The labels in `labels/` are released under CC BY 4.0. Labels made by the AI labeller are marked as such (`labeler` column, files `labels_claude_blind*.csv`).

## Third-party sources

| Source | Product (Earth Engine ID) | How we use it | Licence | Credit line |
|---|---|---|---|---|
| Copernicus Sentinel-2 MSI L1C | `COPERNICUS/S2_HARMONIZED` | July–August composites 2018–2025, all indices | Copernicus Sentinel data terms (free, full and open) | Contains modified Copernicus Sentinel data (2018–2025) |
| Copernicus Sentinel-2 MSI L2A | `COPERNICUS/S2_SR_HARMONIZED` | L1C/L2A coverage check and threshold conversion only | Same | Contains modified Copernicus Sentinel data (2018, 2023) |
| Cloud Score+ | `GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED` | Cloud and shadow mask | CC BY 4.0 | Cloud Score+ S2_HARMONIZED V1 (Google) |
| Copernicus DEM GLO-30 | `COPERNICUS/DEM/GLO30_2024_1` (fallback `COPERNICUS/DEM/GLO30`) | Terrain shadow, slope, aspect, elevation | Copernicus DEM licence (free, with notice) | Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30 |
| JRC Global Surface Water v1.4 | `JRC/GSW1_4/GlobalSurfaceWater` | Water mask, distance to water (`dist_water_m`; 32000 = no permanent water within about 7.7 km, the search limit) | Free use | Source: EC JRC/Google (Pekel et al. 2016) |
| Dynamic World V1 | `GOOGLE/DYNAMICWORLD/V1` | Tree, crop and built-up priors; per-site `dw_trees_drop` (shown only) | CC BY 4.0 | Produced for the Dynamic World Project by Google in partnership with National Geographic Society and the World Resources Institute |
| AlphaEarth Foundations Satellite Embedding V1 Annual | `GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL` | Per-site `ai_change`, `ai_tier` (second opinion, not validation) | CC BY 4.0 | The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind (Brown et al. 2025, arXiv:2507.22291) |
| ESA WorldCover 2020 and 2021 | `ESA/WorldCover/v100`, `ESA/WorldCover/v200` | Tree and cropland priors, sampling strata | CC BY 4.0 | © ESA WorldCover project 2020 and 2021 / Contains modified Copernicus Sentinel data (2020, 2021) processed by ESA WorldCover consortium |
| Hansen Global Forest Change v1.13 | `UMD/hansen/global_forest_change_2025_v1_13` | Tree cover 2000 prior, comparison layer | CC BY 4.0 | Source: Hansen/UMD/Google/USGS/NASA (Hansen et al. 2013) |
| NASA FIRMS (MODIS active fire) | `FIRMS` | Fire hotspots for the cause rule | NASA open data policy | NASA FIRMS |
| OpenStreetMap | Relations 2120216, 7587152, 2973056, 2973255, 15635713, 8792200, 8792201; roads (`highway=*`); places (`data/aoi/osm_places_2026-12-05.geojson`) | Outlines, road distance, place names in the web app | ODbL 1.0 | © OpenStreetMap contributors |
| AWS Terrain Tiles (Terrarium) | `s3.amazonaws.com/elevation-tiles-prod/terrarium` (Mapzen/Tilezen, AWS Open Data) | Web app only: 3D relief and hillshade; not an input of any map | Public-domain sources, credit requested | SRTM and GMTED2010 terrain data courtesy of the U.S. Geological Survey; ETOPO1 courtesy of NOAA |
| Esri World Imagery Wayback | Esri Wayback app | Viewed by people to label reference points | Esri terms of use | Esri, Vantor, Earthstar Geographics, and the GIS User Community |
| Google Earth Pro historical imagery | Desktop app | Viewed by people where Wayback had no usable date | Google Earth terms | Google Earth; the imagery provider shown in the image |

No Esri or Google imagery is included in this repository. `tools/wayback_chips.py` built temporary Esri Wayback image chips for the AI labeller during development (see `docs/ai_usage.md`); the chips are not published, and the AI labels built on them are not used as validation.

Processing ran in Google Earth Engine under its noncommercial terms.
