"""SQLAlchemy ORM models for the v1 vertical slice.

Implemented so far:
  - Scan, File: the scanner slice
  - Batch, ActionLog: the action engine slice (archive + revert)

Still TODO from the spec: ContentIndex, FileRelation, Project.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, Boolean
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


# File lifecycle status values. Kept as string constants (not an Enum column)
# so SQLite migrations stay trivially ADD COLUMN.
STATUS_PRISTINE = "pristine"
STATUS_ARCHIVED = "archived"
STATUS_MODIFIED = "modified"
STATUS_REVERTED = "reverted"
STATUS_FAILED = "failed"
STATUS_MISSING = "missing"

ACTION_ARCHIVE = "archive"
ACTION_RENAME = "rename"
ACTION_MOVE = "move"

BATCH_KIND_CONSOLIDATE = "consolidate"
BATCH_KIND_REVERT = "revert"

BATCH_STATUS_PENDING = "pending"
BATCH_STATUS_RUNNING = "running"
BATCH_STATUS_COMPLETED = "completed"
BATCH_STATUS_PARTIAL = "completed_with_errors"
BATCH_STATUS_FAILED = "failed"
BATCH_STATUS_REVERTED = "reverted"


class Scan(Base):
    __tablename__ = "scans"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    root_paths: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="running", nullable=False)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    files: Mapped[list["File"]] = relationship(back_populates="scan", cascade="all, delete-orphan")
    batches: Mapped[list["Batch"]] = relationship(back_populates="scan", cascade="all, delete-orphan")


class File(Base):
    __tablename__ = "files"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(String(36), ForeignKey("scans.id"), nullable=False, index=True)

    # `path` is the original path observed at scan time; it never changes and is
    # the anchor we revert back to. `current_path` tracks where the file lives now.
    path: Mapped[str] = mapped_column(Text, nullable=False, index=True)
    current_path: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    extension: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)

    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    modified_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    accessed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    mime_type: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    status: Mapped[str] = mapped_column(String(16), default=STATUS_PRISTINE, nullable=False, index=True)

    scan: Mapped["Scan"] = relationship(back_populates="files")
    actions: Mapped[list["ActionLog"]] = relationship(back_populates="file", cascade="all, delete-orphan")


class Batch(Base):
    """A grouped set of file operations that can be rolled back together."""

    __tablename__ = "batches"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(String(36), ForeignKey("scans.id"), nullable=False, index=True)

    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(24), default=BATCH_STATUS_PENDING, nullable=False)

    started_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    label: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    reverts_batch_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("batches.id"), nullable=True, index=True
    )

    scan: Mapped["Scan"] = relationship(back_populates="batches")
    actions: Mapped[list["ActionLog"]] = relationship(
        back_populates="batch",
        cascade="all, delete-orphan",
        order_by="ActionLog.sequence",
    )


class ActionLog(Base):
    """A single undoable operation on one file."""

    __tablename__ = "action_log"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    batch_id: Mapped[str] = mapped_column(String(36), ForeignKey("batches.id"), nullable=False, index=True)
    file_id: Mapped[str] = mapped_column(String(36), ForeignKey("files.id"), nullable=False, index=True)

    sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    action_type: Mapped[str] = mapped_column(String(16), nullable=False)
    original_path: Mapped[str] = mapped_column(Text, nullable=False)
    new_path: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    checksum_before: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    checksum_after: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    status: Mapped[str] = mapped_column(String(16), default="success", nullable=False)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)

    batch: Mapped["Batch"] = relationship(back_populates="actions")
    file: Mapped["File"] = relationship(back_populates="actions")
