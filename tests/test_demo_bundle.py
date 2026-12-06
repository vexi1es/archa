"""tools/demo_bundle.py: pack a tiny tile cache, fetch it back from a local file, refuse unsafe bundles. No network."""
import importlib.util
import json
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("demo_bundle", ROOT / "tools" / "demo_bundle.py")
db = importlib.util.module_from_spec(spec)
spec.loader.exec_module(db)

PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 40


def tiny_cache(root):
    for rel in ("truecolor_2018_v2/14/1/2.png", "truecolor_2018_v2/15/2/4.png", "truecolor_2018/14/1/2.png",
                "loss_v3/12/3/4.png", "terrain_terrarium/10/5/6.png"):
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(PNG)
    return root


def test_pack_and_fetch_round_trip(tmp_path, capsys):
    cache = tiny_cache(tmp_path / "cache")
    out = tmp_path / "bundle.zip"
    digest, manifest = db.pack(cache, out, versions={"truecolor_2018": 2})
    assert manifest["tiles"] == 4 and manifest["bytes"] == 4 * len(PNG)
    assert manifest["cache_version"] == {"loss_v3": 1, "truecolor_2018": 2}
    assert [x["folder"] for x in manifest["skipped_stale_folders"]] == ["truecolor_2018"]
    names = zipfile.ZipFile(out).namelist()
    assert db.MANIFEST in names and db.ATTRIBUTION in names and "truecolor_2018_v2/15/2/4.png" in names
    assert "Contains modified Copernicus Sentinel data" in zipfile.ZipFile(out).read(db.ATTRIBUTION).decode()
    assert f"sha256 {digest}" in capsys.readouterr().out

    dest, m = db.fetch(str(out), digest, tmp_path / "tile_cache")
    assert (dest / "truecolor_2018_v2" / "15" / "2" / "4.png").read_bytes() == PNG
    assert not (dest / "truecolor_2018").exists()
    assert json.loads((dest / db.MANIFEST).read_text())["tiles"] == 4
    printed = capsys.readouterr().out
    assert "python -m server --offline" in printed and "ARCHA_TILE_CACHE" in printed

    db.fetch(out.as_uri(), digest, tmp_path / "again")  # file:// URL too


def test_funnel_masks_keep_their_close_in_tiles(tmp_path):
    """The server reads <layer>_v2 only at the overview zooms of a funnel mask and the plain folder closer in
    (server/app.py tile_dir): the bundle must hold both, without the plain folder's older overview tiles."""
    cache = tmp_path / "cache"
    for rel in ("loss_v3/12/3/4.png", "loss_v3/14/9/9.png", "loss_v3/10/1/1.png", "loss_v3_v2/10/1/1.png",
                "truecolor_2018/14/1/2.png", "truecolor_2018_v2/14/1/2.png"):
        p = cache / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(PNG)
    out = tmp_path / "b.zip"
    _, manifest = db.pack(cache, out, versions={"loss_v3": 2, "truecolor_2018": 2}, overview=(("loss_v3",), 9, 11))
    names = set(zipfile.ZipFile(out).namelist()) - {db.MANIFEST, db.ATTRIBUTION}
    assert names == {"loss_v3/12/3/4.png", "loss_v3/14/9/9.png", "loss_v3_v2/10/1/1.png",
                     "truecolor_2018_v2/14/1/2.png"}
    assert manifest["cache_version"] == {"loss_v3": 2, "truecolor_2018": 2}
    assert [x["folder"] for x in manifest["skipped_stale_folders"]] == ["truecolor_2018"]


def test_the_rule_is_read_from_the_server():
    layers, lo, hi = db.server_overview_rule()
    versions = db.server_tile_version()
    assert set(layers) == {"loss_2018_2025", "loss_improved", "loss_v3"} and (lo, hi) == (9, 11)
    assert all(versions.get(x, 1) > 1 for x in layers)
    assert db.folder_layer("loss_v3") == ("loss_v3", 1) and db.folder_layer("loss_v3_v2") == ("loss_v3", 2)


def test_without_server_versions_the_newest_render_is_kept(tmp_path):
    _, manifest = db.pack(tiny_cache(tmp_path / "cache"), tmp_path / "b.zip", versions={})
    assert manifest["cache_version"]["truecolor_2018"] == 2


def test_fetch_refuses_wrong_hash_and_missing_url(tmp_path):
    cache = tiny_cache(tmp_path / "cache")
    out = tmp_path / "bundle.zip"
    db.pack(cache, out, versions={})
    with pytest.raises(SystemExit, match="SHA-256 mismatch"):
        db.fetch(str(out), "0" * 64, tmp_path / "dest")
    assert not any((tmp_path / "dest").rglob("*.png"))
    if not db.DEFAULT_URL:
        with pytest.raises(SystemExit, match="bundle not published yet"):
            db.fetch(None, None, tmp_path / "dest")


@pytest.mark.parametrize("bad", ["../evil.png", "/abs.png", "C:/x.png", "a/../../evil.png", "a\\..\\evil.png"])
def test_fetch_refuses_unsafe_paths(tmp_path, bad):
    out = tmp_path / "bad.zip"
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("ok/1/2/3.png", PNG)
        z.writestr(bad, PNG)
    with pytest.raises(SystemExit, match="unsafe path"):
        db.fetch(str(out), db.sha256_file(out), tmp_path / "dest")
    assert not (tmp_path / "evil.png").exists() and not any((tmp_path / "dest").rglob("*.png"))
