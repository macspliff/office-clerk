"""Central configuration. Paths are resolved relative to the backend/ directory."""

from __future__ import annotations

import os
from pathlib import Path

# backend/app/config.py -> backend/
BACKEND_ROOT = Path(__file__).resolve().parent.parent

STORAGE_DIR = Path(os.environ.get("OFFICECLERK_STORAGE", BACKEND_ROOT / "storage"))
DB_PATH = STORAGE_DIR / "db.sqlite"
ARCHIVE_DIR = STORAGE_DIR / "archive"
CONTENT_DIR = STORAGE_DIR / "content"

# Bind host/port for the local FastAPI service.
HOST = os.environ.get("OFFICECLERK_HOST", "127.0.0.1")
PORT = int(os.environ.get("OFFICECLERK_PORT", "8765"))

# Hash chunk size (1 MiB) — balances memory vs. syscall overhead on large files.
HASH_CHUNK_BYTES = 1024 * 1024


def ensure_storage() -> None:
    """Create storage directories on first run."""
    for d in (STORAGE_DIR, ARCHIVE_DIR, CONTENT_DIR):
        d.mkdir(parents=True, exist_ok=True)
