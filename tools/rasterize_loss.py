"""Loss-year GeoTIFFs from the committed loss polygons. No Earth Engine, no network.

    python tools/rasterize_loss.py results/loss_patches.geojson data/aoi/osm_aoi_2026-12-05.geojson results/rasters

One file per district, EPSG:32642 (UTM 42N), 10 m, uint8, DEFLATE, tiled:
    0        inside the district, no mapped loss (includes the few pixels with < 3 clear summer views)
    19..25   loss with break summer 2019..2025 (largest lasting NDVI drop) (Hansen-style year coding)
    255      outside the district (no data)
The pixel grid is snapped to multiples of 10 m, the grid of the Earth Engine exports.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin
from shapely.geometry import shape
from shapely.ops import transform

CRS, PIXEL = "EPSG:32642", 10
DISTRICTS = {"R2120216": "Bostanlyk", "R7587152": "Zaamin"}
ATTRIBUTION = "Archa, Uzspace Hackathon 2026. Contains modified Copernicus Sentinel data (2018-2025). District outlines (c) OpenStreetMap contributors (ODbL)."


def main(patches_path, aoi_path, out_dir):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    to_utm = Transformer.from_crs("EPSG:4326", CRS, always_xy=True).transform
    feats = json.loads(Path(patches_path).read_text(encoding="utf-8"))["features"]
    aoi = {f["properties"]["osm"]: f for f in json.loads(Path(aoi_path).read_text(encoding="utf-8"))["features"]}
    for osm, name in DISTRICTS.items():
        outline = transform(to_utm, shape(aoi[osm]["geometry"]))
        west, south, east, north = outline.bounds
        west, south = math.floor(west / PIXEL) * PIXEL, math.floor(south / PIXEL) * PIXEL
        east, north = math.ceil(east / PIXEL) * PIXEL, math.ceil(north / PIXEL) * PIXEL
        width, height = int((east - west) / PIXEL), int((north - south) / PIXEL)
        grid = from_origin(west, north, PIXEL, PIXEL)
        img = features.rasterize([(outline, 0)], out_shape=(height, width), transform=grid, fill=255, dtype="uint8")
        own = [f for f in feats if f["properties"]["district"] == name]
        shapes = [(transform(to_utm, shape(f["geometry"])), f["properties"]["year"] - 2000) for f in own]
        if shapes:
            features.rasterize(shapes, out=img, transform=grid)  # pixel-centre rule, the same as the vectorising step
        path = out_dir / f"loss_year_2018_2025_{name.lower()}.tif"
        with rasterio.open(path, "w", driver="GTiff", height=height, width=width, count=1, dtype="uint8", crs=CRS,
                           transform=grid, nodata=255, compress="deflate", tiled=True, blockxsize=512, blockysize=512) as dst:
            dst.write(img, 1)
            dst.update_tags(TITLE=f"Archa forest loss by year, {name} district, summers 2018 to 2025",
                            VALUES="0 no mapped loss; 19..25 loss with break summer 2019..2025 (largest lasting NDVI drop); 255 outside the district",
                            METHOD="v3: forest in summer 2018, not forest in summers 2024 and 2025 (docs/runs.md)",
                            SOURCE="rasterised from results/loss_patches.geojson", ATTRIBUTION=ATTRIBUTION)
            dst.build_overviews([2, 4, 8, 16, 32], rasterio.enums.Resampling.mode)
        loss_px = int(np.count_nonzero((img >= 19) & (img <= 25)))
        poly_ha = sum(f["properties"]["area"] for f in own)
        print(f"{name}: {width} x {height} px, {len(own)} patches, raster loss {loss_px * PIXEL * PIXEL / 10000:.2f} ha "
              f"vs polygons {poly_ha:.2f} ha -> {path} ({path.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main(*sys.argv[1:4])
