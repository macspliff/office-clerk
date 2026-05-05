"""Action Engine - performs reversible filesystem operations on the user's files.

Design principles
-----------------
1. Never lose data. Every write path is copy-then-verify-then-delete. If verify
   fails we leave both copies in place and log the action as failed.
2. Everything is logged. An action that isn't in ActionLog didn't happen.
   Revert walks the log in reverse order.
3. Idempotent where possible. Re-reverting a reverted action is rejected by
   the router layer; the engine itself is permissive so callers can batch.

v1 scope: the only write action is `archive`. rename/move are stubbed in the
schema so future slices can land without migrations.
"""

from __future__ import annotations

import hashlib
import logging
import shutil
import uuid
from datetime import datetime
from pathlib import Path
from typing import Iterable, List

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import ARCHIVE_DIR, HASH_CHUNK_BYTES
from ..models import (
    ACTION_ARCHIVE,
    BATCH_KIND_CONSOLIDATE,
    BATCH_KIND_REVERT,
    BATCH_STATUS_COMPLETED,
    BATCH_STATUS_FAILED,
    BATCH_STATUS_PARTIAL,
    BATCH_STATUS_RUNNING,
    BATCH_STATUS_REVERTED,
    STATUS_ARCHIVED,
    STATUS_FAILED,
    STATUS_MISSING,
    STATUS_PRISTINE,
    STATUS_REVERTED,
    ActionLog,
    Batch,
    File,
)

log = logging.getLogger(__name__)


def _hash_path(path: Path) -> str | None:
    """SHA256 of the file contents, or None if unreadable."""
    h = hashlib.sha256()
    try:
        with path.open("rb") as f:
            while chunk := f.read(HASH_CHUNK_BYTES):
                h.update(chunk)
        return h.hexdigest()
    except OSError as e:
        log.warning("Could not hash %s: %s", path, e)
        return None


# ---------------------------------------------------------------------------
# Duplicate detection
# ---------------------------------------------------------------------------
def find_duplicate_groups(session: Session, scan_id: str) -> list[dict]:
    """Group files by SHA256, return any hash with more than one pristine file.

    Each group includes a suggested 'keeper' (shortest path) as a default. The
    UI uses the suggestion as a default; the user can still pick differently.
    Reverted files are eligible too, since they're physically at their original
    path. Archived, failed, and missing files are not shown as candidates.
    """
    rows = session.scalars(
        select(File)
        .where(File.scan_id == scan_id)
        .where(File.status.in_([STATUS_PRISTINE, STATUS_REVERTED]))
        .where(File.hash.is_not(None))
        .order_by(File.hash, File.path)
    ).all()

    by_hash: dict[str, list[File]] = {}
    for f in rows:
        by_hash.setdefault(f.hash or "", []).append(f)

    groups: list[dict] = []
    for h, files in by_hash.items():
        if not h or len(files) < 2:
            continue
        keeper = min(files, key=lambda f: (len(f.path), f.path))
        groups.append({
            "hash": h,
            "size": files[0].size,
            "keeper_id": keeper.id,
            "files": files,
        })
    groups.sort(key=lambda g: (len(g["files"]) * g["size"]), reverse=True)
    return groups


# ---------------------------------------------------------------------------
# Archive
# ---------------------------------------------------------------------------
def _archive_path_for(batch_id: str, file_row: File) -> Path:
    """archive/<batch_id>/<file_id>_<name> - file_id prevents collisions."""
    safe_name = file_row.name.replace("/", "_").replace("\\", "_")
    return ARCHIVE_DIR / batch_id / f"{file_row.id}_{safe_name}"


def _archive_one(
    session: Session,
    batch: Batch,
    file_row: File,
    sequence: int,
) -> ActionLog:
    """Archive a single file: copy, verify, delete original."""
    src = Path(file_row.current_path or file_row.path)
    dst = _archive_path_for(batch.id, file_row)

    action = ActionLog(
        batch_id=batch.id,
        file_id=file_row.id,
        sequence=sequence,
        action_type=ACTION_ARCHIVE,
        original_path=str(src),
        new_path=str(dst),
        checksum_before=file_row.hash,
    )

    if not src.exists():
        action.status = "failed"
        action.error = "source file does not exist"
        file_row.status = STATUS_MISSING
        session.add(action)
        return action

    try:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        copy_hash = _hash_path(dst)
        action.checksum_after = copy_hash
        if copy_hash is None or (file_row.hash and copy_hash != file_row.hash):
            try:
                dst.unlink()
            except OSError:
                pass
            action.status = "failed"
            action.error = (
                f"hash mismatch: original={file_row.hash} archived={copy_hash}"
            )
            file_row.status = STATUS_FAILED
            session.add(action)
            return action

        src.unlink()
        file_row.current_path = str(dst)
        file_row.status = STATUS_ARCHIVED
        file_row.is_archived = True
        action.status = "success"
    except OSError as e:
        log.exception("Archive failed for %s", src)
        action.status = "failed"
        action.error = str(e)
        file_row.status = STATUS_FAILED

    session.add(action)
    return action


def preview_consolidate_batch(
    session: Session,
    scan_id: str,
    file_ids: Iterable[str],
) -> dict:
    """Return a dry-run preview of what would be archived. No DB writes, no filesystem writes.

    Returns a plain dict matching the DryRunPreview schema so the router can
    construct the Pydantic model without a circular import.
    """
    preview_batch_id = str(uuid.uuid4())
    actions: List[dict] = []
    total_bytes = 0

    for fid in list(file_ids):
        file_row = session.get(File, fid)
        if file_row is None:
            continue
        if file_row.status not in (STATUS_PRISTINE, STATUS_REVERTED):
            continue
        archive_path = _archive_path_for(preview_batch_id, file_row)
        actions.append({
            "file_id": file_row.id,
            "name": file_row.name,
            "original_path": str(file_row.current_path or file_row.path),
            "archive_path": str(archive_path),
            "size": file_row.size,
            "hash": file_row.hash,
        })
        total_bytes += file_row.size

    return {
        "scan_id": scan_id,
        "total_files": len(actions),
        "total_bytes": total_bytes,
        "actions": actions,
    }


def run_consolidate_batch(
    session: Session,
    scan_id: str,
    file_ids: Iterable[str],
    label: str | None = None,
) -> Batch:
    """Create a consolidate batch that archives every file in `file_ids`."""
    file_id_list = list(file_ids)
    if not file_id_list:
        raise ValueError("at least one file_id is required")

    batch = Batch(
        scan_id=scan_id,
        kind=BATCH_KIND_CONSOLIDATE,
        status=BATCH_STATUS_RUNNING,
        label=label or f"Archive {len(file_id_list)} files",
    )
    session.add(batch)
    session.flush()

    successes = 0
    failures = 0
    for i, fid in enumerate(file_id_list):
        file_row = session.get(File, fid)
        if file_row is None:
            log.warning("consolidate batch %s: missing file_id %s", batch.id, fid)
            failures += 1
            continue
        # Accept pristine (never touched) and reverted (restored to original path).
        # Skip archived/failed/missing with a logged no-op.
        if file_row.status not in (STATUS_PRISTINE, STATUS_REVERTED):
            action = ActionLog(
                batch_id=batch.id,
                file_id=file_row.id,
                sequence=i,
                action_type=ACTION_ARCHIVE,
                original_path=file_row.path,
                new_path=None,
                status="failed",
                error=f"skipped: status is {file_row.status}, not eligible",
            )
            session.add(action)
            failures += 1
            continue

        action = _archive_one(session, batch, file_row, i)
        if action.status == "success":
            successes += 1
        else:
            failures += 1

    batch.completed_at = datetime.utcnow()
    if successes == 0 and failures > 0:
        batch.status = BATCH_STATUS_FAILED
        batch.error = "all file actions failed"
    elif failures > 0:
        batch.status = BATCH_STATUS_PARTIAL
        batch.error = f"{failures} of {successes + failures} actions failed"
    else:
        batch.status = BATCH_STATUS_COMPLETED

    return batch


# ---------------------------------------------------------------------------
# Revert
# ---------------------------------------------------------------------------
def _revert_one(session: Session, action: ActionLog) -> bool:
    """Undo a single action. Returns True on success."""
    file_row = session.get(File, action.file_id)
    if file_row is None:
        action.error = "file row is gone"
        return False

    if action.status != "success":
        return True  # nothing to undo

    if action.action_type != ACTION_ARCHIVE:
        action.error = f"unsupported action_type for revert: {action.action_type}"
        return False

    if not action.new_path:
        action.error = "action has no archive path"
        return False

    src = Path(action.new_path)
    dst = Path(action.original_path)

    if not src.exists():
        action.error = f"archive file missing: {src}"
        file_row.status = STATUS_MISSING
        return False

    if dst.exists():
        action.error = f"original path is occupied: {dst}"
        return False

    try:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        restored_hash = _hash_path(dst)
        if action.checksum_before and restored_hash != action.checksum_before:
            try:
                dst.unlink()
            except OSError:
                pass
            action.error = (
                f"hash mismatch after restore: expected={action.checksum_before} "
                f"got={restored_hash}"
            )
            return False

        src.unlink()
        file_row.current_path = str(dst)
        file_row.status = STATUS_REVERTED
        file_row.is_archived = False
        action.status = "reverted"
        return True
    except OSError as e:
        log.exception("Revert failed for action %s", action.id)
        action.error = str(e)
        return False


def revert_batch(session: Session, batch: Batch) -> Batch:
    """Revert every successful action in `batch`, reverse sequence order."""
    revert_batch_row = Batch(
        scan_id=batch.scan_id,
        kind=BATCH_KIND_REVERT,
        status=BATCH_STATUS_RUNNING,
        reverts_batch_id=batch.id,
        label=f"Revert: {batch.label or batch.id[:8]}",
    )
    session.add(revert_batch_row)
    session.flush()

    actions = sorted(batch.actions, key=lambda a: a.sequence, reverse=True)
    ok = 0
    fail = 0
    for a in actions:
        if _revert_one(session, a):
            ok += 1
        else:
            fail += 1
            a.status = "failed"

    revert_batch_row.completed_at = datetime.utcnow()
    if fail == 0 and ok > 0:
        revert_batch_row.status = BATCH_STATUS_COMPLETED
        batch.status = BATCH_STATUS_REVERTED
    elif ok > 0:
        revert_batch_row.status = BATCH_STATUS_PARTIAL
        revert_batch_row.error = f"{fail} of {ok + fail} reverts failed"
    else:
        revert_batch_row.status = BATCH_STATUS_FAILED
        revert_batch_row.error = "all reverts failed"

    return revert_batch_row


def revert_action(session: Session, action: ActionLog) -> Batch:
    """Revert a single action, creating a one-action revert batch."""
    revert_batch_row = Batch(
        scan_id=action.batch.scan_id,
        kind=BATCH_KIND_REVERT,
        status=BATCH_STATUS_RUNNING,
        reverts_batch_id=action.batch_id,
        label=f"Revert single file ({Path(action.original_path).name})",
    )
    session.add(revert_batch_row)
    session.flush()

    ok = _revert_one(session, action)
    revert_batch_row.completed_at = datetime.utcnow()
    revert_batch_row.status = BATCH_STATUS_COMPLETED if ok else BATCH_STATUS_FAILED
    if not ok:
        revert_batch_row.error = action.error or "revert failed"
    else:
        # If no other action in the parent batch is still "success", mark it reverted.
        outstanding = [a for a in action.batch.actions if a.status == "success"]
        if not outstanding:
            action.batch.status = BATCH_STATUS_REVERTED
    return revert_batch_row
