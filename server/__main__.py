"""Start the Archa web app on http://127.0.0.1:8010 from the repository root (no PYTHONPATH needed).

    python -m server            # Earth Engine renders map tiles that are not cached yet
    python -m server --offline  # never calls Earth Engine: cached tiles only (no account needed)
    python -m server --check    # list what the app can serve, then exit

ARCHA_TILE_CACHE=<folder> keeps the tile cache outside the checkout; ARCHA_PORT changes the port; ARCHA_DATA_DIR points at another data/ folder;
ARCHA_HOST=0.0.0.0 listens on every network interface (a hosted server such as Render; default 127.0.0.1, this computer only).
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "pipeline"), str(ROOT)]
os.chdir(ROOT)

if "--offline" in sys.argv:
    os.environ["ARCHA_OFFLINE"] = "1"

if "--check" in sys.argv:
    import server.app as app

    tiles = sum(1 for _ in app.TILE_CACHE.rglob("*.png")) if app.TILE_CACHE.exists() else 0
    print("web app built:", app.WEB_DIST.exists(), "| loss patches:", len(app.patches_fc()["features"]),
          "| patch details:", (app.RESULTS / "patch_details.json").exists(),
          "| validation:", (app.RESULTS / "validation.json").exists(),
          "| tile cache:", app.TILE_CACHE, "| cached tiles:", tiles)
    sys.exit(0)

import uvicorn

port = int(os.environ.get("ARCHA_PORT", "8010"))
host = os.environ.get("ARCHA_HOST", "127.0.0.1")
print(f"Archa: open http://127.0.0.1:{port} in a browser (Ctrl+C stops the server)")
uvicorn.run("server.app:app", host=host, port=port, proxy_headers=True, forwarded_allow_ips="*")
