"""Batch + action REST endpoints.

Wire contract:
  GET  /scan/{id}/duplicates    suggested duplicate groups for a completed scan
  POST /batch/consolidate       archive a caller-chosen set of files
  POST /batch/{id}/revert       undo an entire batch
  POST /action/{id}/revert      undo a single file's action
  GET  /batch                   list recent batches (with per-batch summary)
  GET  /batch/{id}              full batch detail including action log
"""

from __future__ import annotations

from typing import Union

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_session
from ..models import (
    BATCH_STATUS_REVERTED,
    ActionLog,
    Batch,
    File,
    Scan,
)
from ..schemas import (
    ActionOut,
    BatchDetail,
    BatchSummary,
    ConsolidateRequest,
    DryRunPreview,
    DryRunFileAction,
    DuplicateGroup,
    FileOut,
)
from ..services import action_engine

batch_router = APIRouter(prefix="/batch", tags=["batch"])
action_router = APIRouter(prefix="/action", tags=["batch"])
# Mounted under /scan in main.py so the URL reads /scan/{id}/duplicates.
scan_extensions_router = APIRouter(prefix="/scan", tags=["scan"])


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _batch_to_summary(batch: Batch) -> BatchSummary:
    total = len(batch.actions)
    successes = sum(1 for a in batch.actions if a.status in ("success", "reverted"))
    return BatchSummary(
        id=batch.id,
        scan_id=batch.scan_id,
        kind=batch.kind,
        status=batch.status,
        label=batch.label,
        error=batch.error,
        started_at=batch.started_at,
        completed_at=batch.completed_at,
        reverts_batch_id=batch.reverts_batch_id,
        action_count=total,
        success_count=successes,
    )


# ---------------------------------------------------------------------------
# Duplicate discovery (feeds the "suggested batches" panel)
# ---------------------------------------------------------------------------
@scan_extensions_router.get("/{scan_id}/duplicates", response_model=list[DuplicateGroup])
def list_duplicates(
    scan_id: str,
    session: Session = Depends(get_session),
) -> list[DuplicateGroup]:
    scan = session.get(Scan, scan_id)
    if scan is None:
        raise HTTPException(status_code=404, detail="scan not found")
    groups = action_engine.find_duplicate_groups(session, scan_id)
    return [
        DuplicateGroup(
            hash=g["hash"],
            size=g["size"],
            keeper_id=g["keeper_id"],
            files=[FileOut.model_validate(f) for f in g["files"]],
        )
        for g in groups
    ]


# ---------------------------------------------------------------------------
# Consolidate
# ---------------------------------------------------------------------------
@batch_router.post("/consolidate", response_model=None)
def consolidate(
    payload: ConsolidateRequest,
    session: Session = Depends(get_session),
) -> Union[DryRunPreview, BatchDetail]:
    scan = session.get(Scan, payload.scan_id)
    if scan is None:
        raise HTTPException(status_code=404, detail="scan not found")

    # Guard against stray ids that don't belong to this scan.
    rows = session.scalars(
        select(File).where(File.id.in_(payload.file_ids)).where(File.scan_id == payload.scan_id)
    ).all()
    if len(rows) != len(set(payload.file_ids)):
        raise HTTPException(
            status_code=400,
            detail="one or more file_ids do not belong to this scan",
        )

    # Dry-run: compute what would happen without touching the filesystem or DB.
    if payload.dry_run:
        preview_dict = action_engine.preview_consolidate_batch(
            session,
            scan_id=payload.scan_id,
            file_ids=payload.file_ids,
        )
        return DryRunPreview(
            scan_id=preview_dict["scan_id"],
            total_files=preview_dict["total_files"],
            total_bytes=preview_dict["total_bytes"],
            actions=[DryRunFileAction(**a) for a in preview_dict["actions"]],
        )

    batch = action_engine.run_consolidate_batch(
        session,
        scan_id=payload.scan_id,
        file_ids=payload.file_ids,
        label=payload.label,
    )
    session.commit()
    session.refresh(batch)
    return BatchDetail(
        batch=_batch_to_summary(batch),
        actions=[ActionOut.model_validate(a) for a in batch.actions],
    )


# ---------------------------------------------------------------------------
# Revert (whole batch)
# ---------------------------------------------------------------------------
@batch_router.post("/{batch_id}/revert", response_model=BatchDetail)
def revert_batch(
    batch_id: str,
    session: Session = Depends(get_session),
) -> BatchDetail:
    batch = session.get(Batch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="batch not found")
    if batch.status == BATCH_STATUS_REVERTED:
        raise HTTPException(status_code=409, detail="batch already reverted")
    if batch.kind != "consolidate":
        raise HTTPException(status_code=400, detail="only consolidate batches can be reverted")

    revert_batch_row = action_engine.revert_batch(session, batch)
    session.commit()
    session.refresh(revert_batch_row)
    return BatchDetail(
        batch=_batch_to_summary(revert_batch_row),
        actions=[ActionOut.model_validate(a) for a in revert_batch_row.actions],
    )


# ---------------------------------------------------------------------------
# Revert (single action)
# ---------------------------------------------------------------------------
@action_router.post("/{action_id}/revert", response_model=BatchDetail)
def revert_single_action(
    action_id: str,
    session: Session = Depends(get_session),
) -> BatchDetail:
    action = session.get(ActionLog, action_id)
    if action is None:
        raise HTTPException(status_code=404, detail="action not found")
    if action.status != "success":
        raise HTTPException(
            status_code=409,
            detail=f"action status is {action.status}; only successful actions can be reverted",
        )

    revert_batch_row = action_engine.revert_action(session, action)
    session.commit()
    session.refresh(revert_batch_row)
    return BatchDetail(
        batch=_batch_to_summary(revert_batch_row),
        actions=[ActionOut.model_validate(a) for a in revert_batch_row.actions],
    )


# ---------------------------------------------------------------------------
# Read-only listing
# ---------------------------------------------------------------------------
@batch_router.get("", response_model=list[BatchSummary])
def list_batches(
    scan_id: str | None = None,
    session: Session = Depends(get_session),
) -> list[BatchSummary]:
    q = select(Batch).order_by(Batch.started_at.desc()).limit(50)
    if scan_id is not None:
        q = q.where(Batch.scan_id == scan_id)
    batches = session.scalars(q).all()
    return [_batch_to_summary(b) for b in batches]


@batch_router.get("/{batch_id}", response_model=BatchDetail)
def get_batch(batch_id: str, session: Session = Depends(get_session)) -> BatchDetail:
    batch = session.get(Batch, batch_id)
    if batch is None:
        raise HTTPException(status_code=404, detail="batch not found")
    return BatchDetail(
        batch=_batch_to_summary(batch),
        actions=[ActionOut.model_validate(a) for a in batch.actions],
    )
