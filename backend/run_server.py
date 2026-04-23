"""Production entry point for the bundled backend executable.

PyInstaller uses this as its top-level script. In dev, use `python -m app.main`
instead — it enables auto-reload.

Environment variables (set by the Electron launcher when running from a packaged .app):
  OFFICECLERK_HOST     bind host (default 127.0.0.1)
  OFFICECLERK_PORT     bind port (default 8765). The launcher picks a free one.
  OFFICECLERK_STORAGE  absolute path for SQLite DB + archive.
"""

from __future__ import annotations

import logging
import os
import sys


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    host = os.environ.get("OFFICECLERK_HOST", "127.0.0.1")
    port = int(os.environ.get("OFFICECLERK_PORT", "8765"))

    # Import AFTER env vars are set so config.py picks up overrides at import time.
    import uvicorn
    from app.main import app

    # log_config=None stops uvicorn from trying to reconfigure logging (which
    # fails quietly inside a PyInstaller bundle because of missing config files).
    uvicorn.run(app, host=host, port=port, log_level="info", log_config=None)


if __name__ == "__main__":
    sys.exit(main())
