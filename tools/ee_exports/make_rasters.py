"""Mandatory-minimum rasters and the Hansen comparison inputs, read from the stored Archa assets.

Nothing is recomputed from Sentinel-2: every value comes from the assets the pipeline already
exported (p0_<district>, loss_v3_<district>) and from the public Hansen GFC v1.13 image, read on
the exact 10 m grid of the assets (EPSG:32642) with ee.data.computePixels, tile by tile.

    python make_rasters.py probe            one 1792 x 1792 tile with an EECU profile, nothing written
    python make_rasters.py run [district]   download all tiles (resumable), then write the GeoTIFFs

Tiles are cached in work/tiles/*.npz, so a rerun continues where it stopped.
"""
import io
import json
import os
import re
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np

PROJECT = os.environ.get("EE_PROJECT", "mythical-harbor-455404-b7")
ROOT = f"projects/{PROJECT}/assets/archa"
HANSEN = "UMD/hansen/global_forest_change_2025_v1_13"
CRS = "EPSG:32642"
PX = 10
T = 1792  # tile side: EE counts 2 bytes per uint8 pixel (value + mask), 7 bands x 2 B x 1792^2 = 45 MB < 48 MB
HERE = Path(__file__).resolve().parent
WORK = HERE / "work"
TILES = WORK / "tiles"
LOG = HERE / "make_rasters.log"
DISTRICTS = ("bostanlyk", "zaamin")
BANDS = ("forest_2018", "forest_2025", "loss_baseline", "loss_v3", "inside", "hansen_lossyear", "hansen_treecover2000")
ATTRIBUTION = ("Archa, Uzspace Hackathon 2026. Contains modified Copernicus Sentinel-2 data (2018, 2025). "
               "Cloud mask: Cloud Score+ S2_HARMONIZED V1 (Google), CC BY 4.0. Terrain shadow: produced using Copernicus "
               "WorldDEM-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS "
               "by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law "
               "or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30. "
               "Water mask: EC JRC/Google (Pekel et al. 2016). "
               "District outlines (c) OpenStreetMap contributors (ODbL). Full list: docs/data_licences.md.")
RULE = ("forest = NDVI of the July-August Sentinel-2 L1C median composite >= 0.3845 (= 0.45 on the L2A scale), "
        "with >= 3 clear views that summer")


def file_tags(d):
    """TITLE and VALUES of the three deliverables of a district (used when writing and by retag)."""
    name = d.capitalize()
    return {
        f"forest_2018_{d}_10m.tif": ("1 forest, 0 not forest, 255 no data", f"Forest / non-forest, summer 2018, {name} district. {RULE}."),
        f"forest_2025_{d}_10m.tif": ("1 forest, 0 not forest, 255 no data", f"Forest / non-forest, summer 2025, {name} district. {RULE}."),
        f"loss_baseline_ndvi_{d}_10m.tif": ("1 loss, 0 no loss, 255 no data",
                                            f"Baseline NDVI-difference loss 2018 -> 2025, {name} district: forest in 2018 and "
                                            "NDVI_2025 - NDVI_2018 <= -0.1220 (= -0.15 on the L2A scale), 8-connected patches "
                                            ">= 10 px (0.1 ha), applied before the clip to the district."),
    }


def log(*parts):
    msg = time.strftime("%H:%M:%S ") + " ".join(str(p) for p in parts)
    print(msg, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(msg + "\n")


def init():
    import ee

    ee.Initialize(project=PROJECT)
    return ee


def grid_of(ee, d):
    g = ee.data.getAsset(f"{ROOT}/p0_{d}")["bands"][0]["grid"]
    t = g["affineTransform"]
    assert t["scaleX"] == PX and t["scaleY"] == -PX and g["crsCode"] == CRS, g
    return int(t["translateX"]), int(t["translateY"]), int(g["dimensions"]["width"]), int(g["dimensions"]["height"])


def expression(ee, d):
    p0 = ee.Image(f"{ROOT}/p0_{d}")
    v3 = ee.Image(f"{ROOT}/loss_v3_{d}").select("improved")
    h = ee.Image(HANSEN)

    def u8(img, name):
        return img.unmask(255).toUint8().rename(name)  # 255 = masked: outside the district or < 3 clear views

    return ee.Image.cat([
        u8(p0.select("forest_2018"), "forest_2018"),
        u8(p0.select("forest_2025"), "forest_2025"),
        u8(p0.select("loss"), "loss_baseline"),
        u8(v3, "loss_v3"),
        p0.select("n_obs_2018").mask().gt(0).unmask(0).toUint8().rename("inside"),  # footprint of the clipped asset
        h.select("lossyear").unmask(0).toUint8().rename("hansen_lossyear"),  # masked where no loss -> 0
        u8(h.select("treecover2000"), "hansen_treecover2000"),
    ])


def tile_grid(x0, y0, W, H, i, j):
    w, h = min(T, W - j * T), min(T, H - i * T)
    return {
        "dimensions": {"width": w, "height": h},
        "affineTransform": {"scaleX": PX, "shearX": 0, "translateX": x0 + j * T * PX,
                            "shearY": 0, "scaleY": -PX, "translateY": y0 - i * T * PX},
        "crsCode": CRS,
    }


_EE = None


def _worker_init():
    global _EE
    _EE = init()


def fetch(d, x0, y0, W, H, i, j):
    out = TILES / f"{d}_{i}_{j}.npz"
    if out.exists():
        return str(out), 0.0, "cached"
    ee = _EE or init()
    img = expression(ee, d)
    grid = tile_grid(x0, y0, W, H, i, j)
    t0 = time.time()
    for attempt in range(6):
        try:
            arr = ee.data.computePixels({"expression": img, "fileFormat": "NUMPY_NDARRAY", "grid": grid})
            break
        except Exception as e:  # noqa: BLE001
            msg = repr(e)[:300]
            log(f"retry {d} tile {i},{j} attempt {attempt + 1}: {msg}")
            time.sleep(15 * (attempt + 1))
    else:
        raise RuntimeError(f"tile {d} {i},{j} failed 6 times")
    tmp = out.with_name(out.stem + ".part")
    with open(tmp, "wb") as f:
        np.savez_compressed(f, **{b: np.ascontiguousarray(arr[b]) for b in BANDS})
    tmp.replace(out)
    return str(out), time.time() - t0, "downloaded"


def probe():
    ee = init()
    d = "bostanlyk"
    x0, y0, W, H = grid_of(ee, d)
    i, j = (H // T) // 2, (W // T) // 2
    img = expression(ee, d)
    buf = io.StringIO()
    t0 = time.time()
    with ee.profilePrinting(destination=buf):
        arr = ee.data.computePixels({"expression": img, "fileFormat": "NUMPY_NDARRAY", "grid": tile_grid(x0, y0, W, H, i, j)})
    dt = time.time() - t0
    print("probe tile", d, i, j, arr.shape, f"{dt:.1f}s")
    for b in BANDS:
        v, c = np.unique(arr[b], return_counts=True)
        print(" ", b, dict(zip(v.tolist()[:12], c.tolist()[:12])))
    prof = buf.getvalue()
    print(prof[:4000])
    total = sum(float(m.group(1)) for m in re.finditer(r"^\s*([0-9]+\.[0-9]+)\s", prof, re.M))
    grids = [grid_of(ee, n) for n in DISTRICTS]
    tiles_total = sum(-(-g[2] // T) * -(-g[3] // T) for g in grids)
    px_total = sum(g[2] * g[3] for g in grids)
    print("tiles in both districts:", tiles_total)
    print(f"TOTAL_EECU_S {total:.3f}")
    print(f"TILE_PX {arr.shape[0] * arr.shape[1]}")
    print(f"ALL_PX {px_total}")


def write_tif(path, arr, x0, y0, tags, nodata=255, description=None):
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin

    H, W = arr.shape
    with rasterio.open(path, "w", driver="GTiff", height=H, width=W, count=1, dtype="uint8", crs=CRS,
                       transform=from_origin(x0, y0, PX, PX), nodata=nodata, compress="deflate", zlevel=9,
                       predictor=2, tiled=True, blockxsize=512, blockysize=512, BIGTIFF="IF_SAFER") as dst:
        dst.write(arr, 1)
        if description:
            dst.set_band_description(1, description)
        dst.update_tags(**tags)
        dst.build_overviews([2, 4, 8, 16, 32], Resampling.nearest)
        dst.update_tags(ns="rio_overview", resampling="nearest")


def assemble_and_write(ee, d):
    x0, y0, W, H = grid_of(ee, d)
    ny, nx = -(-H // T), -(-W // T)
    full = {b: np.full((H, W), 0 if b == "inside" else 255, np.uint8) for b in BANDS}
    for i in range(ny):
        for j in range(nx):
            z = np.load(TILES / f"{d}_{i}_{j}.npz")
            for b in BANDS:
                a = z[b]
                full[b][i * T:i * T + a.shape[0], j * T:j * T + a.shape[1]] = a
    common = {"ATTRIBUTION": ATTRIBUTION, "GRID": f"{CRS}, 10 m, origin x={x0} y={y0} (the grid of the Earth Engine assets)",
              "SOURCE_ASSET": f"{ROOT}/p0_{d}"}
    band_of = {"forest_2018": "forest_2018", "forest_2025": "forest_2025", "loss_baseline_ndvi": "loss_baseline"}
    outs = {fname: (full[band_of[fname.rsplit(f"_{d}_", 1)[0]]], values, title) for fname, (values, title) in file_tags(d).items()}
    for fname, (arr, values, title) in outs.items():
        write_tif(HERE / fname, arr, x0, y0, {**common, "TITLE": title, "VALUES": values,
                                              "NODATA_MEANING": "outside the district, or fewer than 3 clear summer views"},
                  description=values)
        log("wrote", fname, f"{(HERE / fname).stat().st_size / 1e6:.1f} MB")
    for b, desc in (("loss_v3", "1 v3 loss, 0 no loss, 255 outside"), ("inside", "1 inside the district asset footprint, 0 outside"),
                    ("hansen_lossyear", "Hansen GFC v1.13 lossyear (0 none, 1..25 = 2001..2025), nearest neighbour on our grid"),
                    ("hansen_treecover2000", "Hansen GFC v1.13 treecover2000 (%), nearest neighbour on our grid")):
        nod = None if b == "inside" else 255
        write_tif(WORK / f"{b}_{d}_10m.tif", full[b], x0, y0, {**common, "TITLE": desc}, nodata=nod, description=desc)
    counts = {}
    inside = full["inside"] == 1
    for b in ("forest_2018", "forest_2025", "loss_baseline", "loss_v3"):
        a = full[b]
        counts[b] = {"ones": int(np.count_nonzero(a == 1)), "zeros": int(np.count_nonzero(a == 0)),
                     "nodata_inside": int(np.count_nonzero((a == 255) & inside)),
                     "nodata_outside": int(np.count_nonzero((a == 255) & ~inside)),
                     "ones_outside_footprint": int(np.count_nonzero((a == 1) & ~inside))}
    counts["inside"] = int(np.count_nonzero(inside))
    counts["grid"] = {"x0": x0, "y0": y0, "width": W, "height": H}
    (WORK / f"counts_{d}.json").write_text(json.dumps(counts, indent=1), encoding="utf-8")
    log("counts", d, json.dumps(counts))
    del full


def retag():
    """Rewrite TITLE / VALUES / ATTRIBUTION of the six deliverables in place (pixels untouched)."""
    import rasterio

    for d in DISTRICTS:
        for fname, (values, title) in file_tags(d).items():
            with rasterio.open(HERE / fname, "r+") as dst:
                dst.update_tags(TITLE=title, VALUES=values, ATTRIBUTION=ATTRIBUTION)
            log("retagged", fname)


def run(districts):
    ee = init()
    TILES.mkdir(parents=True, exist_ok=True)
    jobs = []
    for d in districts:
        x0, y0, W, H = grid_of(ee, d)
        ny, nx = -(-H // T), -(-W // T)
        log(f"{d}: grid x0={x0} y0={y0} {W} x {H} px, {ny} x {nx} tiles")
        jobs += [(d, x0, y0, W, H, i, j) for i in range(ny) for j in range(nx)]
    todo = [j for j in jobs if not (TILES / f"{j[0]}_{j[5]}_{j[6]}.npz").exists()]
    log(f"tiles: {len(jobs)} total, {len(jobs) - len(todo)} cached, {len(todo)} to download")
    done = 0
    with ProcessPoolExecutor(max_workers=3, initializer=_worker_init) as pool:
        futs = {pool.submit(fetch, *job): job for job in todo}
        for fut in as_completed(futs):
            job = futs[fut]
            path, dt, how = fut.result()
            done += 1
            log(f"tile {done}/{len(todo)} {job[0]} {job[5]},{job[6]} {how} in {dt:.0f}s")
    for d in districts:
        assemble_and_write(ee, d)
    log("DONE rasters")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "probe"
    if cmd == "probe":
        probe()
    elif cmd == "retag":
        retag()
    elif cmd == "run":
        try:
            run(tuple(sys.argv[2:]) or DISTRICTS)
        except Exception as e:  # noqa: BLE001
            import traceback

            log("FAILED", repr(e)[:500])
            log(traceback.format_exc()[-2000:])
            raise
