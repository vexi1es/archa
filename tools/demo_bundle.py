"""Demo tile bundle: the web app's map pictures as one zip, so the app shows imagery without Earth Engine.

    python tools/demo_bundle.py pack --cache <tile cache folder> --out archa_tiles.zip [--keep-stale]
    python tools/demo_bundle.py fetch [--url URL] [--sha256 HEX] [--dest tile_cache]

The tile cache is the folder the server writes to (ARCHA_TILE_CACHE, server/app.py):
    <layer>/<z>/<x>/<y>.png       one 256 px XYZ tile (Earth Engine sends JPEG for opaque tiles; kept as .png)
A layer whose render changed is stored as <layer>_v<n> (server/app.py TILE_VERSION); a folder without the
suffix is version 1. terrain_terrarium/ holds the relief tiles (AWS Terrain Tiles, Terrarium encoding).

pack   zips the cache (tiles stored, not recompressed), adds MANIFEST.json (tile count, bytes, versions, layers,
       creation time) and ATTRIBUTION.txt, and prints the SHA-256 of the zip. Folders of an older render than
       the server's TILE_VERSION (or, if server/app.py has none, older than the newest folder of the same layer)
       are left out unless --keep-stale. The three funnel masks are the exception the server makes (tile_dir):
       their new render exists only at the overview zooms, so the plain folder's closer zooms are packed too.
fetch  downloads the zip (default URL and SHA-256 below), checks the SHA-256, unpacks it into --dest (no
       absolute path, no "..", nothing outside --dest) and prints the command that starts the app with it.
       --url may also be a local file path.

Standard library only; no Earth Engine, no account.
"""
import argparse
import ast
import datetime
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]

# Filled in by the release: the GitHub Release asset of the tile cache and its SHA-256 (printed by `pack`).
DEFAULT_URL = "https://github.com/vexi1es/archa/releases/download/demo-tiles-v1/archa_demo_tiles.zip"
DEFAULT_SHA256 = "852021cd4c37d6319dbc63f9c78772c6de0fdcfc5bec77b9eff32620dad904cd"

MANIFEST, ATTRIBUTION = "MANIFEST.json", "ATTRIBUTION.txt"
TERRAIN_DIR = "terrain_terrarium"
VERSIONED = re.compile(r"^(?P<layer>.+)_v(?P<v>\d+)$")
ATTRIBUTION_TEXT = """Archa demo tile bundle
======================

What the tiles are
- 256 px XYZ map tiles (<layer>/<z>/<x>/<y>.png) rendered by Google Earth Engine from Team Archa's
  Earth Engine assets for Bostanlyk and Zaamin districts: true-colour Sentinel-2 L1C July-August median
  composites of 2018 and 2025, forest / non-forest masks, NDVI change, the loss maps (baseline, v2, v3)
  and Hansen Global Forest Change loss. They are pictures for the web app, not analysis data: the
  products are in results/ of the repository.
- terrain_terrarium/: elevation tiles used only to draw relief (3D and hillshade) in the web app.

Credits and licences
- Contains modified Copernicus Sentinel data (2018-2025). Copernicus Sentinel data terms: free, full and open.
- Hansen/UMD/Google/USGS/NASA, Global Forest Change 2000-2025 v1.13, CC BY 4.0.
- Derived layers (masks, loss maps): Team Archa, Uzspace Hackathon 2026, CC BY 4.0.
- Terrain: Mapzen Terrain Tiles on AWS Open Data (Terrarium encoding). SRTM and GMTED2010 terrain data
  courtesy of the U.S. Geological Survey; ETOPO1 courtesy of NOAA. These sources are public domain;
  credit is requested.
"""


def server_tile_version(app_py=ROOT / "server" / "app.py"):
    """TILE_VERSION of server/app.py ({layer: n}), read without importing the server; {} if not found."""
    try:
        tree = ast.parse(Path(app_py).read_text(encoding="utf-8"))
    except (OSError, SyntaxError):
        return {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == "TILE_VERSION" for t in node.targets):
            try:
                return {str(k): int(v) for k, v in ast.literal_eval(node.value).items()}
            except ValueError:
                return {}
    return {}


def server_overview_rule(app_py=ROOT / "server" / "app.py"):
    """(ANY_LAYERS, ANY_MINZOOM, ANY_MAXZOOM) of server/app.py: for these layers only the overview zooms have a new
    render; outside them the server still reads the version 1 folder (tile_dir). ((), 0, -1) if not found."""
    found = {"ANY_LAYERS": (), "ANY_MINZOOM": 0, "ANY_MAXZOOM": -1}
    try:
        tree = ast.parse(Path(app_py).read_text(encoding="utf-8"))
    except (OSError, SyntaxError):
        return (), 0, -1
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if getattr(t, "id", None) in found:
                    try:
                        found[t.id] = ast.literal_eval(node.value)
                    except ValueError:
                        pass
    try:
        return tuple(found["ANY_LAYERS"]), int(found["ANY_MINZOOM"]), int(found["ANY_MAXZOOM"])
    except (TypeError, ValueError):
        return (), 0, -1


def folder_layer(name):
    """'truecolor_2018_v2' -> ('truecolor_2018', 2); 'loss_v3' -> ('loss_v3', 1) (v3 is part of the layer id);
    'loss_v3_v2' -> ('loss_v3', 2)."""
    m = VERSIONED.match(name)
    if m and name != "loss_v3":
        return m["layer"], int(m["v"])
    return name, 1


def tile_zoom(path, folder):
    """Zoom of <folder>/<z>/<x>/<y>.png, or None."""
    first = path.relative_to(folder).parts[0]
    return int(first) if first.isdigit() else None


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pack(cache, out, keep_stale=False, versions=None, overview=None):
    cache, out = Path(cache), Path(out)
    if not cache.is_dir():
        raise SystemExit(f"no tile cache folder at {cache}")
    if overview is None:  # the server's rule only when its versions are used too
        overview = server_overview_rule() if versions is None else ((), 0, -1)
    versions = server_tile_version() if versions is None else versions
    ov_layers, ov_lo, ov_hi = overview
    folders = sorted(p for p in cache.iterdir() if p.is_dir())
    newest = {}  # without the server's TILE_VERSION, the newest render folder of each layer counts as current
    for d in folders:
        layer, v = folder_layer(d.name)
        newest[layer] = max(v, newest.get(layer, 1))
    layers, skipped, files = [], [], []
    for d in folders:
        layer, v = folder_layer(d.name)
        current = 1 if d.name == TERRAIN_DIR else versions.get(layer, 1) if versions else newest[layer]
        # a funnel mask has its new render only at the overview zooms: closer in the server reads version 1
        close_in = layer in ov_layers and current != 1 and v == 1
        if v != current and not keep_stale and not close_in:
            skipped.append({"folder": d.name, "version": v, "server_version": current})
            continue
        tiles = sorted(p for p in d.rglob("*.png") if p.is_file())
        if close_in and not keep_stale:  # its overview zooms are the older render: left out
            tiles = [p for p in tiles if tile_zoom(p, d) is None or not ov_lo <= tile_zoom(p, d) <= ov_hi]
        if not tiles:
            continue
        zooms = sorted({tile_zoom(p, d) for p in tiles if tile_zoom(p, d) is not None})
        size = sum(p.stat().st_size for p in tiles)
        layers.append({"folder": d.name, "layer": layer, "version": v, "tiles": len(tiles), "bytes": size,
                       "zooms": zooms})
        files += tiles
    if not files:
        raise SystemExit(f"no tiles under {cache}")
    manifest = {
        "what": "Archa web app tile cache (ARCHA_TILE_CACHE)",
        "layout": "<layer>/<z>/<x>/<y>.png, 256 px XYZ; <layer>_v<n> = render version n (server/app.py TILE_VERSION)",
        "created": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "tiles": len(files),
        "bytes": sum(x["bytes"] for x in layers),
        "cache_version": {layer: max(x["version"] for x in layers if x["layer"] == layer)
                          for layer in sorted({x["layer"] for x in layers if x["folder"] != TERRAIN_DIR})},
        "server_tile_version": versions,
        "overview_rule": {"layers": list(ov_layers), "minzoom": ov_lo, "maxzoom": ov_hi,
                          "note": "for these layers <layer>_v<n> holds only these zooms; <layer> holds the others"},
        "layers": layers,
        "skipped_stale_folders": skipped,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".part")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:  # PNG / JPEG are compressed already
        z.writestr(MANIFEST, json.dumps(manifest, indent=1) + "\n")
        z.writestr(ATTRIBUTION, ATTRIBUTION_TEXT)
        for p in files:
            z.write(p, p.relative_to(cache).as_posix())
    os.replace(tmp, out)
    digest = sha256_file(out)
    print(f"{out}: {manifest['tiles']:,} tiles, {manifest['bytes'] / 1e6:,.1f} MB of tiles, "
          f"{out.stat().st_size / 1e6:,.1f} MB zip; layers: {', '.join(x['folder'] for x in layers)}")
    if skipped:
        print("left out (older render than the server):", ", ".join(x["folder"] for x in skipped))
    print(f"sha256 {digest}")
    return digest, manifest


def safe_members(z, dest):
    """Every member's target inside dest; refuse absolute paths, drive letters, backslashes and '..'."""
    dest = Path(dest).resolve()
    for info in z.infolist():
        name = info.filename
        parts = PurePosixPath(name).parts
        if (not name or name.startswith(("/", "\\")) or "\\" in name or ".." in parts
                or (parts and ":" in parts[0])):
            raise SystemExit(f"unsafe path in the bundle, nothing unpacked: {name!r}")
        target = (dest / Path(*parts)).resolve()
        if dest != target and dest not in target.parents:
            raise SystemExit(f"unsafe path in the bundle, nothing unpacked: {name!r}")
        yield info, target


def download(url, to):
    """Copy url (http(s), file:// or a local path) to the file `to`; a large download prints its progress."""
    if urllib.parse.urlparse(url).scheme in ("http", "https", "file"):
        with urllib.request.urlopen(url, timeout=60) as r, open(to, "wb") as f:  # noqa: S310 (fixed or user URL)
            total = int(r.headers.get("Content-Length") or 0)
            done = shown = 0
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if done - shown >= 50 << 20:
                    shown = done
                    print(f"  {done / 1e6:,.0f} MB" + (f" of {total / 1e6:,.0f} MB" if total else ""), flush=True)
    else:
        shutil.copyfile(url, to)


def fetch(url=None, sha256=None, dest="tile_cache"):
    url = url or DEFAULT_URL
    sha256 = (sha256 or (DEFAULT_SHA256 if url == DEFAULT_URL else "")).lower()
    if not url:
        raise SystemExit("bundle not published yet: no default URL in tools/demo_bundle.py; pass --url and --sha256")
    if not sha256:
        raise SystemExit("no SHA-256 to check the bundle against; pass --sha256")
    dest = Path(dest).resolve()
    dest.parent.mkdir(parents=True, exist_ok=True)  # dest itself only once the zip is checked: a failed fetch leaves nothing
    fd, tmp = tempfile.mkstemp(suffix=".zip", dir=dest.parent)
    os.close(fd)
    try:
        print(f"downloading {url}")
        try:
            download(url, tmp)
        except OSError as e:  # no network, HTTP error, missing local file
            raise SystemExit(f"could not get the bundle ({e}); check the network, or download the zip from the "
                             "repository's Releases page in a browser and pass its path with --url") from None
        got = sha256_file(tmp)
        if got != sha256:
            raise SystemExit(f"SHA-256 mismatch: expected {sha256}, got {got}; nothing unpacked")
        dest.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(tmp) as z:
            members = list(safe_members(z, dest))
            for info, target in members:
                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(info) as src, open(target, "wb") as f:
                    shutil.copyfileobj(src, f, 1 << 20)
            manifest = json.loads(z.read(MANIFEST)) if MANIFEST in z.namelist() else {}
    finally:
        Path(tmp).unlink(missing_ok=True)
    n = manifest.get("tiles", sum(1 for _ in dest.rglob("*.png")))
    print(f"unpacked {n:,} tiles into {dest} (sha256 ok)")
    print("start the app with it (PowerShell, from the repository root):")
    print(f'  $env:ARCHA_TILE_CACHE="{dest.as_posix()}"; python -m server --offline')
    print(f"  (macOS / Linux: ARCHA_TILE_CACHE={dest.as_posix()} python -m server --offline)")
    print("then open http://127.0.0.1:8010 (guided tour: http://127.0.0.1:8010/?tour=1#/map)")
    return dest, manifest


def main(argv=None):
    p = argparse.ArgumentParser(prog="demo_bundle", description=__doc__.split("\n\n")[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("pack", help="zip a tile cache folder with MANIFEST.json and ATTRIBUTION.txt")
    a.add_argument("--cache", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--keep-stale", action="store_true", help="also pack folders of an older render version")
    b = sub.add_parser("fetch", help="download, check and unpack the published bundle")
    b.add_argument("--url")
    b.add_argument("--sha256")
    b.add_argument("--dest", default="tile_cache")
    args = p.parse_args(argv)
    if args.cmd == "pack":
        pack(args.cache, args.out, args.keep_stale)
    else:
        fetch(args.url, args.sha256, args.dest)


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    main()
