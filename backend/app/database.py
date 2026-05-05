"""SQLAlchemy engine + session helpers."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import DB_PATH, ensure_storage


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


def _make_engine():
    ensure_storage()
    # check_same_thread=False because FastAPI uses a threadpool for sync handlers.
    return create_engine(
        f"sqlite:///{DB_PATH}",
        connect_args={"check_same_thread": False},
        future=True,
    )


engine = _make_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


def init_db() -> None:
    """Create tables and apply light in-place migrations.

    v1 skips Alembic on purpose: the only persisted data is scan metadata and
    local archive operations. SQLite's permissive ADD COLUMN lets us extend
    the schema without tearing down existing user DBs.
    """
    from . import models  # noqa: F401 - register models on Base.metadata

    Base.metadata.create_all(bind=engine)
    _apply_light_migrations()


def _apply_light_migrations() -> None:
    """Add columns introduced after the first release, if missing. Purely additive."""
    additions = [
        ("files", "status", "VARCHAR(16) NOT NULL DEFAULT 'pristine'"),
        ("files", "current_path", "TEXT"),
    ]
    with engine.begin() as conn:
        for table, column, ddl in additions:
            existing = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})")}
            if column not in existing:
                conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")
        conn.execute(text("UPDATE files SET current_path = path WHERE current_path IS NULL"))


def get_session() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
