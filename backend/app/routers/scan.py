"""Scan-related REST endpoints.

Minimal v1 surface:
  POST /scan/start       kick off a scan (runs in background)
  GET  /scan/{id}        return scan + file list
  GET  /scan             list recent scans
"""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_session
from ..models import File, Scan
from ..schemas import FileOut, ScanResult, ScanStartRequest, ScanSummary
from ..scanner import create_scan, run_scan

router = APIRouter(prefix="/scan", tags=["scan"])


def _summarize(session: Session, scan: Scan) -> ScanSummary:
    count = session.scalar(select(func.count()).select_from(File).where(File.scan_id == scan.id)) or 0
    return ScanSummary(
        id=scan.id,
        status=scan.status,
        started_at=scan.started_at,
        completed_at=scan.completed_at,
        error=scan.error,
        file_count=count,
    )


@router.post("/start", response_model=ScanSummary)
def start_scan(
    payload: ScanStartRequest,
    background: BackgroundTasks,
    session: Session = Depends(get_session),
) -> ScanSummary:
    # Validate up front so the UI gets an immediate error rather than a failed scan row.
    missing = [p for p in payload.paths if not Path(p).exists()]
    if missing:
        raise HTTPException(status_code=400, detail={"missing_paths": missing})

    scan = create_scan(session, payload.paths)
    session.commit()
    # Kick the actual scan off in the background so the HTTP call returns quickly.
    background.add_task(run_scan, scan.id, payload.paths)
    return _summarize(session, scan)


@router.get("", response_model=list[ScanSummary])
def list_scans(session: Session = Depends(get_session)) -> list[ScanSummary]:
    scans = session.scalars(select(Scan).order_by(Scan.started_at.desc()).limit(25)).all()
    return [_summarize(session, s) for s in scans]


@router.get("/{scan_id}", response_model=ScanResult)
def get_scan(scan_id: str, session: Session = Depends(get_session)) -> ScanResult:
    scan = session.get(Scan, scan_id)
    if scan is None:
        raise HTTPException(status_code=404, detail="scan not found")
    files = session.scalars(
        select(File).where(File.scan_id == scan_id).order_by(File.path.asc())
    ).all()
    return ScanResult(
        scan=_summarize(session, scan),
        files=[FileOut.model_validate(f) for f in files],
    )
