"""Pydantic request/response schemas — the wire contract for the Electron UI."""

from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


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
    name: str
    extension: str
    size: int
    hash: Optional[str] = None
    mime_type: Optional[str] = None
    modified_at: Optional[datetime] = None


class ScanResult(BaseModel):
    scan: ScanSummary
    files: List[FileOut]
