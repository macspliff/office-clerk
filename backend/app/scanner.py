"""Recursive filesystem scanner + SHA256 hasher.

v1 scope: walk the provided roots, collect metadata, compute content hashes, and
persist File rows tied to a Scan. No content extraction yet — that lands with the
Indexer in the next slice.
"""

from __future__ import annotations

import hashlib
import json
import logging
import mimetypes
import os
from datetime import datetime
from pathlib import Path
from typing import Iterable, Iterator, List

from sqlalchemy.orm import Session

from .config import HASH_CHUNK_BYTES
from .database import session_scope
from .models import File, Scan

log = logging.getLogger(__name__)

# Noise files produced by the OS that aren't user content. Skipping them cuts down
# on false-positive duplicate groups (every Mac folder has a .DS_Store).
_SKIP_FILES: frozenset[str] = frozenset({
    ".DS_Store",         # macOS Finder metadata
    ".localized",        # macOS localized folder marker
    "Thumbs.db",         # Windows thumbnail cache
    "ehthumbs.db",       # Windows Media Center thumbnail cache
    "ehthumbs_vista.db",
    "desktop.ini",       # Windows folder settings
    "Icon\r",            # macOS custom folder icon sidecar
    "ntuser.dat",        # Windows per-user registry hive (lives in C:\Users\<u>\)
    "NTUSER.DAT",
})

# Directories to skip unconditionally, in addition to any starting with ".".
# The dot-prefix rule already catches most macOS system dirs (.Spotlight-V100,
# .fseventsd, .Trashes, .TemporaryItems, .DocumentRevisions-V100), but we list
# well-known noise explicitly to stay safe if the rule ever relaxes. Windows
# system dirs don't start with a dot, so we list them here explicitly.
_SKIP_DIRS: frozenset[str] = frozenset({
    # Dev noise
    "node_modules",
    "__pycache__",
    # macOS system dirs (belt-and-suspenders against the dot-prefix rule)
    ".Spotlight-V100",
    ".fseventsd",
    ".Trashes",
    ".TemporaryItems",
    ".DocumentRevisions-V100",
    # Windows system dirs — user scans of C:\ or a drive root should never
    # descend into these. Case matches the real on-disk casing.
    "System Volume Information",
    "$RECYCLE.BIN",
    "$Recycle.Bin",
    "RECYCLER",         # legacy pre-Vista recycle bin
    "$WINDOWS.~BT",     # in-place upgrade staging
    "$WinREAgent",      # Windows Recovery Environment
})


def _iter_files(roots: Iterable[Path]) -> Iterator[Path]:
    """Yield every regular file under each root. Skips symlinks, OS noise, and unreadable dirs."""
    for root in roots:
        if not root.exists():
            log.warning("Scan root does not exist: %s", root)
            continue
        if root.is_file():
            yield root
            continue
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            # Skip hidden dirs (Unix convention, catches most macOS system dirs)
            # and our explicit skip list. Mutate dirnames in place so os.walk prunes.
            dirnames[:] = [
                d for d in dirnames
                if not d.startswith(".") and d not in _SKIP_DIRS
            ]
            for name in filenames:
                if name in _SKIP_FILES:
                    continue
                p = Path(dirpath) / name
                try:
                    if p.is_file() and not p.is_symlink():
                        yield p
                except OSError as e:
                    log.warning("Skipping unreadable entry %s: %s", p, e)


def _hash_file(path: Path) -> str | None:
    """SHA256 of the file contents. Returns None on unreadable files."""
    h = hashlib.sha256()
    try:
        with path.open("rb") as f:
            while chunk := f.read(HASH_CHUNK_BYTES):
                h.update(chunk)
        return h.hexdigest()
    except OSError as e:
        log.warning("Could not hash %s: %s", path, e)
        return None


def _make_file_row(scan_id: str, path: Path) -> File | None:
    try:
        st = path.stat()
    except OSError as e:
        log.warning("Skipping (stat failed) %s: %s", path, e)
        return None

    mime, _ = mimetypes.guess_type(path.name)
    path_str = str(path)
    return File(
        scan_id=scan_id,
        path=path_str,
        current_path=path_str,      # pristine files live at their original path
        name=path.name,
        extension=path.suffix.lower().lstrip("."),
        size=st.st_size,
        created_at=datetime.fromtimestamp(st.st_ctime),
        modified_at=datetime.fromtimestamp(st.st_mtime),
        accessed_at=datetime.fromtimestamp(st.st_atime),
        hash=_hash_file(path),
        mime_type=mime,
    )


def create_scan(session: Session, paths: List[str]) -> Scan:
    """Create a pending Scan row and return it. Does not perform the scan."""
    scan = Scan(root_paths=json.dumps(paths), status="running")
    session.add(scan)
    session.flush()  # populate scan.id without committing
    return scan


def run_scan(scan_id: str, paths: List[str]) -> None:
    """Execute the scan. Intended to run in a background task."""
    roots = [Path(p) for p in paths]
    try:
        with session_scope() as session:
            # Batch inserts every N files to keep memory bounded on large trees.
            batch: list[File] = []
            BATCH_SIZE = 500
            for fp in _iter_files(roots):
                row = _make_file_row(scan_id, fp)
                if row is not None:
                    batch.append(row)
                if len(batch) >= BATCH_SIZE:
                    session.add_all(batch)
                    session.flush()
                    batch.clear()
            if batch:
                session.add_all(batch)
                session.flush()

            scan = session.get(Scan, scan_id)
            if scan is not None:
                scan.status = "completed"
                scan.completed_at = datetime.utcnow()
    except Exception as e:  # noqa: BLE001 — record failure on the scan row for the UI
        log.exception("Scan %s failed", scan_id)
        with session_scope() as session:
            scan = session.get(Scan, scan_id)
            if scan is not None:
                scan.status = "failed"
                scan.error = str(e)
                scan.completed_at = datetime.utcnow()
