"""Pydantic request/response schemas - the wire contract for the Electron UI."""

from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


# ── Scan ──────────────────────────────────────────────────────────────────────

class ScanStartRequest(BaseModel):
    paths: List[str] = Field(..., min_length=1, description="Absolute paths to scan.")


class ScanSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    status: str
    started_at: datetime
    completed_at: Optional[datetime] = None
    error: Optional[str] = None
    file_count: int = 0


class FileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    path: str
    current_path: Optional[str] = None
    name: str
    extension: str
    size: int
    hash: Optional[str] = None
    mime_type: Optional[str] = None
    modified_at: Optional[datetime] = None
    status: str = "pristine"


class ScanResult(BaseModel):
    scan: ScanSummary
    files: List[FileOut]


# ── Duplicate detection ───────────────────────────────────────────────────────

class DuplicateGroup(BaseModel):
    """A set of files that share a SHA256 and are safe to consolidate."""

    hash: str
    size: int
    keeper_id: str
    files: List[FileOut]


# ── Dry-run preview ───────────────────────────────────────────────────────────

class DryRunFileAction(BaseModel):
    """Preview of a single file operation — no filesystem writes performed."""

    file_id: str
    name: str
    original_path: str
    archive_path: str
    size: int
    hash: Optional[str] = None


class DryRunPreview(BaseModel):
    """Returned by /batch/consolidate when dry_run=true. Nothing is persisted."""

    scan_id: str
    total_files: int
    total_bytes: int
    actions: List[DryRunFileAction]


# ── Consolidate / batch / action ──────────────────────────────────────────────

class ConsolidateRequest(BaseModel):
    scan_id: str
    file_ids: List[str] = Field(..., min_length=1, description="Files to archive.")
    label: Optional[str] = None
    dry_run: bool = Field(
        False,
        description="If true, preview what would happen without writing anything.",
    )


class ActionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    batch_id: str
    file_id: str
    sequence: int
    action_type: str
    original_path: str
    new_path: Optional[str] = None
    checksum_before: Optional[str] = None
    checksum_after: Optional[str] = None
    status: str
    error: Optional[str] = None
    created_at: datetime


class BatchSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    scan_id: str
    kind: str
    status: str
    label: Optional[str] = None
    error: Optional[str] = None
    started_at: datetime
    completed_at: Optional[datetime] = None
    reverts_batch_id: Optional[str] = None
    action_count: int = 0
    success_count: int = 0


class BatchDetail(BaseModel):
    batch: BatchSummary
    actions: List[ActionOut]
