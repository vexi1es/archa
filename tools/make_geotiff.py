"""Offline GeoTIFF export of the loss layer (no Earth Engine): rasterise results/loss_patches.geojson
to 10 m pixels in EPSG:32642, one pair of files per district, cropped to the extent of the district's patches.

    python tools/make_geotiff.py results/loss_patches.geojson results

loss_year_<district>_10m.tif   uint16, year of loss 2019..2025, 0 = no mapped loss (nodata)
loss_cause_<district>_10m.tif  uint8, cause_group: 1 construction, 2 other human clearing, 3 fire,
                               4 natural degradation, 0 = no mapped loss (nodata); all causes are presumed
Run tools/export_products.py first: it adds cause_group to the GeoJSON.
Needs: rasterio, numpy, shapely, pyproj.
"""
import json
import math
import sys
from pathlib import Path

import pyproj
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_origin
from shapely.geometry import shape
from shapely.ops import transform

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))
from archa.causes import CAUSE_GROUP_CODES, cause_group  # noqa: E402

CRS, PX = "EPSG:32642", 10
CAUSE_DESC = "cause_group (presumed): 1 construction, 2 other human clearing, 3 fire, 4 natural degradation; 0 = no loss"


def main(src, out_dir):
    to_utm = pyproj.Transformer.from_crs("EPSG:4326", CRS, always_xy=True).transform
    feats = json.loads(Path(src).read_text(encoding="utf-8"))["features"]
    report = []
    for district in sorted({f["properties"]["district"] for f in feats}):
        items = [(transform(to_utm, shape(f["geometry"])), f["properties"]) for f in feats if f["properties"]["district"] == district]
        xs0, ys0, xs1, ys1 = zip(*(g.bounds for g, _ in items))
        # snap the grid to multiples of 10 m: this is the Sentinel-2 / Earth Engine export grid of the patches
        x0, y1 = math.floor(min(xs0) / PX) * PX - PX, math.ceil(max(ys1) / PX) * PX + PX
        x1, y0 = math.ceil(max(xs1) / PX) * PX + PX, math.floor(min(ys0) / PX) * PX - PX
        w, h = int((x1 - x0) / PX), int((y1 - y0) / PX)
        tr = from_origin(x0, y1, PX, PX)
        year = rasterize(((g, p["year"]) for g, p in items), out_shape=(h, w), transform=tr, fill=0, dtype="uint16")
        cause = rasterize(((g, CAUSE_GROUP_CODES[cause_group(p)]) for g, p in items), out_shape=(h, w), transform=tr,
                          fill=0, dtype="uint8")
        for name, arr, dtype, desc in (("loss_year", year, "uint16", "year of forest loss 2019..2025 (0 = no loss)"),
                                       ("loss_cause", cause, "uint8", CAUSE_DESC)):
            path = Path(out_dir) / f"{name}_{district.lower()}_10m.tif"
            with rasterio.open(path, "w", driver="GTiff", height=h, width=w, count=1, dtype=dtype, crs=CRS, transform=tr,
                               nodata=0, compress="deflate", tiled=True) as dst:
                dst.write(arr, 1)
                dst.set_band_description(1, desc)
                dst.update_tags(source="Archa v3 loss patches (results/loss_patches.geojson)",
                                attribution="Contains modified Copernicus Sentinel data (2018-2025)")
        n = int((year > 0).sum())
        report.append((district, w, h, n, round(n * PX * PX / 1e4, 2), round(sum(p["area"] for _, p in items), 2)))
    for r in report:
        print("%s: %d x %d px, loss pixels %d = %.2f ha (patch table %.2f ha)" % r)


if __name__ == "__main__":
    main(*sys.argv[1:3])
