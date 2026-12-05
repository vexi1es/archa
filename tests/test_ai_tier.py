"""Secondary analysis of amendment 17: precision of v3 by AI evidence tier, person labels only (synthetic labels)."""
import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))

from archa import config, score  # noqa: E402

PX = {("Bostanlyk", "high"): 3000, ("Bostanlyk", "low"): 510, ("Zaamin", "low"): 489,
      ("Bostanlyk TZ", "high"): 5000, ("Bostanlyk TZ", "low"): 322}


def lab(loss, source="person", who="imran"):
    return {"loss": loss, "source": source, "labeler": who}


def tiers(spec):
    """spec: {cell: {tier: n points}} -> ({point_id: (cell, tier)}, point ids in order)."""
    out, i = {}, 0
    for cell, by_tier in spec.items():
        for tier, n in by_tier.items():
            for _ in range(n):
                i += 1
                out[f"P-{400 + i:03d}"] = (cell, tier)
    return out


def test_no_person_label_is_not_measured_and_ai_labels_are_ignored():
    pts = tiers({"Bostanlyk": {"high": 2, "low": 1}})
    labels = {pid: [lab("yes", source="ai", who="claude")] for pid in pts}
    out = score.ai_tier_precision(labels, pts, PX)
    assert out["person_labels"] == 0
    for t in ("high", "low"):
        assert out[t]["status"] == "not_measured" and out[t]["value"] is None
        assert out[t]["line"] == f"AI evidence tier {t}: not measured yet (0 human labels)"


def test_one_cell_gives_the_plain_share_and_wilson_interval():
    pts = tiers({"Bostanlyk": {"high": 10}})
    ids = sorted(pts)
    labels = {pid: [lab("yes" if i < 7 else "no")] for i, pid in enumerate(ids)}
    px = {("Bostanlyk", "high"): 100}
    m = score.ai_tier_precision(labels, pts, px)["high"]
    lo, hi = score.wilson(7, 10)
    assert m["value"] == 0.7 and (m["lo"], m["hi"]) == (round(lo, 4), round(hi, 4))
    assert m["status"] == "measured" and m["k"] == 7 and m["n"] == 10


def test_cells_are_weighted_by_tier_pixels():
    pts = tiers({"Bostanlyk": {"high": 4}, "Bostanlyk TZ": {"high": 4}})
    ids = sorted(pts)
    # Bostanlyk: 4 of 4 yes; TZ: 1 of 4 yes
    labels = {pid: [lab("yes" if pts[pid][0] == "Bostanlyk" or i == 4 else "no")] for i, pid in enumerate(ids)}
    m = score.ai_tier_precision(labels, pts, PX)["high"]
    want = (3000 * 1.0 + 5000 * 0.25) / 8000
    assert abs(m["value"] - round(want, 4)) < 1e-9
    assert m["lo"] < m["value"] < m["hi"]
    assert m["status"] == "n_too_small"  # 8 decided points, fewer than 10


def test_cell_without_decided_label_is_flagged():
    pts = tiers({"Bostanlyk": {"low": 10}, "Zaamin": {"low": 2}, "Bostanlyk TZ": {"low": 1}})
    labels = {pid: [lab("no")] for pid, (cell, _) in pts.items() if cell == "Bostanlyk"}
    labels.update({pid: [lab("unclear")] for pid, (cell, _) in pts.items() if cell == "Zaamin"})
    m = score.ai_tier_precision(labels, pts, PX)["low"]
    assert m["value"] == 0.0
    assert m["status"] == "n_too_small" and m["unchecked"] == ["Bostanlyk TZ", "Zaamin"]
    assert m["uncertain"] == 2
    # unclear bounds include the Zaamin cell, which has only unclear points
    assert m["worst"] == 0.0 and abs(m["best"] - 489 / (510 + 489)) < 1e-4


def test_person_label_wins_over_ai_label():
    pts = tiers({"Bostanlyk": {"high": 1}})
    pid = next(iter(pts))
    labels = {pid: [lab("yes", source="ai", who="claude"), lab("no", who="asad")]}
    m = score.ai_tier_precision(labels, pts, {("Bostanlyk", "high"): 10})["high"]
    assert m["value"] == 0.0 and m["k"] == 0 and m["n"] == 1


def test_repository_tiers_and_pixels_match_the_preregistration():
    rows = list(csv.DictReader(open(config.LABELS / "point_ai_tier.csv", encoding="utf-8")))
    ev = {r["id"]: r for r in csv.DictReader(open(config.ROOT / "results" / "patch_ai_evidence.csv", encoding="utf-8"))}
    assert len(rows) == 61 and all(ev[r["patch_id"]]["ai_tier"] == r["ai_tier"] for r in rows)
    high = [r for r in ev.values() if r["ai_tier"] == "high"]
    assert len(high) == 122 and abs(sum(float(r["area"]) for r in high) - 72.37) < 0.005
    out = score.ai_tier_precision({})  # rasterises the patches
    px = {t: {c["cell"]: c["pixels"] for c in out[t]["cells"]} for t in ("high", "low")}
    cell_total = lambda c: px["high"].get(c, 0) + px["low"].get(c, 0)
    assert (cell_total("Bostanlyk"), cell_total("Zaamin"), cell_total("Bostanlyk TZ")) == (3510, 489, 5322)
    assert "Zaamin" not in px["high"]
    assert abs(out["high"]["pixels"] - 7237) <= 10


def test_products_carry_the_ai_evidence():
    import io
    import json
    import sqlite3
    import zipfile

    import shapefile

    res = config.ROOT / "results"
    ev = {r["id"]: r["ai_tier"] for r in csv.DictReader(open(res / "patch_ai_evidence.csv", encoding="utf-8"))}
    feats = json.loads((res / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    assert {f["properties"]["id"]: f["properties"]["ai_tier"] for f in feats} == ev
    assert {k: v["ai_tier"] for k, v in json.loads((res / "patch_details.json").read_text(encoding="utf-8")).items()} == ev
    assert {r["id"]: r["ai_tier"] for r in csv.DictReader(open(res / "loss_patches.csv", encoding="utf-8"))} == ev
    con = sqlite3.connect(res / "loss_patches.gpkg")
    assert dict(con.execute("SELECT id, ai_tier FROM loss_patches").fetchall()) == ev
    con.close()
    z = zipfile.ZipFile(res / "loss_patches_shp.zip")
    r = shapefile.Reader(shp=io.BytesIO(z.read("loss_patches.shp")), shx=io.BytesIO(z.read("loss_patches.shx")),
                         dbf=io.BytesIO(z.read("loss_patches.dbf")), encoding="utf-8")
    assert {rec["id"]: rec["ai_tier"] for rec in r.records()} == ev


def test_export_run_keeps_the_ai_evidence(tmp_path, monkeypatch):
    import io
    import json
    import shutil
    import sqlite3
    import zipfile

    import shapefile

    sys.path.insert(0, str(config.ROOT / "tools"))
    import export_products

    res = config.ROOT / "results"
    for name in ("loss_patches.geojson", "patch_details.json", "patch_ai_evidence.csv"):
        shutil.copy(res / name, tmp_path / name)
    cols = ("ai_change", "ai_tier", "dw_trees_drop")
    # a fresh `archa process` output: no AI columns yet
    fc = json.loads((tmp_path / "loss_patches.geojson").read_text(encoding="utf-8"))
    for f in fc["features"]:
        for c in cols:
            f["properties"].pop(c, None)
    (tmp_path / "loss_patches.geojson").write_text(json.dumps(fc), encoding="utf-8")
    monkeypatch.setattr(export_products, "RESULTS", tmp_path)
    export_products.main()

    ev = {r["id"]: r for r in csv.DictReader(open(res / "patch_ai_evidence.csv", encoding="utf-8"))}
    feats = json.loads((tmp_path / "loss_patches.geojson").read_text(encoding="utf-8"))["features"]
    assert all(set(cols) <= f["properties"].keys() for f in feats)
    assert {f["properties"]["id"]: f["properties"]["ai_tier"] for f in feats} == {k: v["ai_tier"] for k, v in ev.items()}
    assert all(set(cols) <= d.keys() for d in json.loads((tmp_path / "patch_details.json").read_text(encoding="utf-8")).values())
    assert set(cols) <= set(next(csv.DictReader(open(tmp_path / "loss_patches.csv", encoding="utf-8"))))
    con = sqlite3.connect(tmp_path / "loss_patches.gpkg")
    assert set(cols) <= {r[1] for r in con.execute("PRAGMA table_info(loss_patches)")}
    con.close()
    z = zipfile.ZipFile(tmp_path / "loss_patches_shp.zip")
    r = shapefile.Reader(shp=io.BytesIO(z.read("loss_patches.shp")), shx=io.BytesIO(z.read("loss_patches.shx")),
                         dbf=io.BytesIO(z.read("loss_patches.dbf")), encoding="utf-8")
    assert {"ai_change", "ai_tier", "dw_drop"} <= {f[0] for f in r.fields}
    # nothing in the repository's results/ was touched
    assert export_products.RESULTS == tmp_path
