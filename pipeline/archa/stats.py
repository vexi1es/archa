"""Statistics: forest area and analysed share per unit from the P0 assets, loss tables from the patches.

Net-area rule: every loss pixel belongs to exactly one patch with one year, so sums
over units and years equal the raster total. Areas are reported "within the analysed territory".
"""
import csv
import json

import ee
from shapely.geometry import shape

from . import aoi, config

HA_PER_PIXEL = config.SCALE * config.SCALE / 10000  # 0.01 ha


def unit_geometries():
    feats = aoi.features()
    out = [("district", name, aoi.geometry(osm)) for osm, name in config.DISTRICTS.items()]
    out += [("protected_area", name, aoi.geometry(osm)) for osm, name in config.PROTECTED.items() if osm in feats]
    return out


def forest_areas():
    """Forest 2018 and 2025 (ha) and the share of each unit with >= 3 clear views in both summers."""
    names = [n for n in ("bostanlyk", "zaamin") if ee.data.getInfo(f"{config.ASSET_ROOT}/p0_{n}")]
    p0 = ee.ImageCollection([ee.Image(f"{config.ASSET_ROOT}/p0_{n}") for n in names]).mosaic()
    valid = p0.select("n_obs_2018").gte(config.MIN_OBS).And(p0.select("n_obs_2025").gte(config.MIN_OBS)).unmask(0)
    layers = [
        p0.select("forest_2018").eq(1).unmask(0).rename("f18"),
        p0.select("forest_2025").eq(1).unmask(0).rename("f25"),
        p0.select("loss").eq(1).unmask(0).rename("loss_base"),
        valid.rename("valid"),
        ee.Image(1).rename("all"),
    ]
    for kind, band in (("improved", "loss_imp"), ("loss_v3", "loss_v3")):
        have = [n for n in names if ee.data.getInfo(f"{config.ASSET_ROOT}/{kind}_{n}")]
        if have:
            layers.append(ee.ImageCollection([ee.Image(f"{config.ASSET_ROOT}/{kind}_{n}") for n in have]).mosaic()
                          .eq(1).unmask(0).rename(band))
    img = ee.Image.cat(layers)
    rows = []
    for kind, name, geom in unit_geometries():
        s = img.reduceRegion(ee.Reducer.sum(), geom, config.SCALE, crs=config.CRS, maxPixels=1e12, tileScale=8).getInfo()
        total = s["all"] or 1
        rows.append({
            "unit": name, "unit_type": kind,
            "forest_2018_ha": round(s["f18"] * HA_PER_PIXEL, 1),
            "forest_2025_ha": round(s["f25"] * HA_PER_PIXEL, 1),
            "loss_baseline_ha": round(s["loss_base"] * HA_PER_PIXEL, 1),
            "loss_v2_candidates_ha": round(s["loss_imp"] * HA_PER_PIXEL, 1) if "loss_imp" in s else None,
            "loss_v3_raster_ha": round(s["loss_v3"] * HA_PER_PIXEL, 1) if "loss_v3" in s else None,
            "analysed_share": round(s["valid"] / total, 4),
        })
    return rows


def analysed_share(districts, outlines):
    """Share of the two districts' area that was analysed: each district's share weighted by its outline area
    (true m² on EPSG:32642). A plain mean of the two shares (the earlier formula) gave 0.9861 instead of 0.9826."""
    if not districts:
        return None
    import pyproj
    from shapely.ops import transform

    to_utm = pyproj.Transformer.from_crs("EPSG:4326", config.CRS, always_xy=True).transform
    w = {u["unit"]: transform(to_utm, outlines[u["unit"]]).area for u in districts if u["unit"] in outlines}
    if len(w) != len(districts):
        return sum(u["analysed_share"] for u in districts) / len(districts)
    return sum(u["analysed_share"] * w[u["unit"]] for u in districts) / sum(w.values())


def loss_tables(fc, units_rows):
    """Summary, by year, by cause and by unit from the patch layer (OSM outlines, approximate)."""
    feats = fc["features"]
    years = list(range(config.BASE_YEAR + 1, config.END_YEAR + 1))
    by_year = [{"year": y, "loss_ha": round(sum(f["properties"]["area"] for f in feats if f["properties"]["year"] == y), 2),
                "patches": sum(1 for f in feats if f["properties"]["year"] == y)} for y in years]
    by_cause = [{"cause": c, "loss_ha": round(sum(f["properties"]["area"] for f in feats if f["properties"]["presumed_cause"] == c), 2),
                 "patches": sum(1 for f in feats if f["properties"]["presumed_cause"] == c)}
                for c in ("logging", "fire", "natural_degradation")]
    shapes = [(kind, name, shape(aoi.features()[osm]["geometry"]))
              for kind, mapping in (("district", config.DISTRICTS), ("protected_area", config.PROTECTED))
              for osm, name in mapping.items() if osm in aoi.features()]
    by_unit = []
    for kind, name, g in shapes:
        inside = [f for f in feats if g.contains(shape(f["geometry"]).representative_point())]
        for y in years:
            by_unit.append({"unit": name, "unit_type": kind, "year": y,
                            "loss_ha": round(sum(f["properties"]["area"] for f in inside if f["properties"]["year"] == y), 2)})
    loss_ha = round(sum(f["properties"]["area"] for f in feats), 2)
    last_only = round(sum(f["properties"]["area"] for f in feats if "last_summer_only" in (f["properties"].get("flags") or [])), 2)
    districts = [u for u in units_rows if u["unit_type"] == "district"]
    f18 = sum(u["forest_2018_ha"] for u in districts) or None
    f25 = sum(u["forest_2025_ha"] for u in districts) or None
    share = analysed_share(districts, {name: g for kind, name, g in shapes if kind == "district"})
    base = sum(u.get("loss_baseline_ha") or 0 for u in districts) or None
    cand = sum(u.get("loss_v2_candidates_ha") or 0 for u in districts) or None
    summary = {"forest_2018_ha": f18, "forest_2025_ha": f25, "loss_ha": loss_ha, "loss_baseline_ha": base,
               "loss_v2_candidates_ha": cand,
               "loss_version": "v3: forest in 2018, not forest in 2024 and 2025, on tree land, outside cropland and settlements (docs/runs.md)",
               "loss_pct_forest_2018": round(100 * loss_ha / f18, 3) if f18 else None,
               "patches": len(feats), "analysed_share": round(share, 4) if share is not None else None,
               "loss_ha_last_summer_only": last_only,
               "patches_confirmed": sum(1 for f in feats if f["properties"].get("persistence") == "confirmed")}
    return {"summary": summary, "units": units_rows, "by_year": by_year, "by_cause": by_cause, "by_unit": by_unit}


def write(results_dir, tables, thresholds):
    tables = {**tables, "thresholds": thresholds}
    (results_dir / "stats.json").write_text(json.dumps(tables, ensure_ascii=False, indent=1), encoding="utf-8")
    with open(results_dir / "loss_by_year_unit.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["unit", "unit_type", "year", "loss_ha"])
        for r in tables["by_unit"]:
            w.writerow([r["unit"], r["unit_type"], r["year"], r["loss_ha"]])
        w.writerow([])
        w.writerow(["# Loss of tree cover still visible in summer 2025, by its break summer (largest lasting NDVI drop); within the analysed territory."])
        w.writerow(["# Boundaries: OpenStreetMap (ODbL), approximate."])
