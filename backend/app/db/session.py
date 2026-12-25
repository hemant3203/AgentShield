"""Engine and session management.

The engine and session factory live on ``app.state`` (created in
``app.main.create_app``), never in module globals. That way every test, and
every red-team ablation configuration, gets its own isolated database just by
building a new app with different settings.

Schema creation uses ``Base.metadata.create_all`` at start-up. That is enough
while the schema is young; Alembic migrations are the planned upgrade once the
project has real deployments whose data must survive schema changes.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from fastapi import Request
from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.logging import get_logger
from app.db.base import Base

logger = get_logger(__name__)

_MEMORY_URLS = {"sqlite://", "sqlite:///:memory:"}


def create_db_engine(url: str) -> Engine:
    """Create a SQLAlchemy engine with sensible options for SQLite and Postgres."""
    kwargs: dict[str, Any] = {}
    is_sqlite = url.startswith("sqlite")
    if is_sqlite:
        # FastAPI runs sync endpoints in a thread pool, so the connection must
        # be usable from threads other than the one that created it.
        kwargs["connect_args"] = {"check_same_thread": False}
        if url in _MEMORY_URLS:
            # An in-memory database exists per connection; StaticPool reuses
            # one connection so every session sees the same data.
            kwargs["poolclass"] = StaticPool
    else:
        # Drop dead connections (e.g. Postgres restarted) instead of failing.
        kwargs["pool_pre_ping"] = True

    engine = create_engine(url, **kwargs)

    if is_sqlite:

        @event.listens_for(engine, "connect")
        def _sqlite_pragmas(dbapi_conn: Any, _record: Any) -> None:
            # SQLite ignores foreign keys unless asked; we want them enforced.
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    logger.debug("database engine created", extra={"dialect": engine.dialect.name})
    return engine


def create_session_factory(
    engine: Engine, *, audit_hmac_key: str | None = None
) -> sessionmaker[Session]:
    """Return a session factory bound to ``engine``.

    ``expire_on_commit=False`` keeps ORM objects readable after commit, which
    the API layer relies on when it serialises a row it just wrote.
    ``audit_hmac_key`` travels in ``Session.info`` so every audit write and
    verification of this app uses it (see ``app.gateway.audit``).
    """
    return sessionmaker(
        bind=engine, expire_on_commit=False, info={"audit_hmac_key": audit_hmac_key}
    )


def init_db(engine: Engine) -> None:
    """Create all tables that do not exist yet (idempotent)."""
    # Import models so they register on Base.metadata before create_all runs.
    from app.db import models  # noqa: F401

    Base.metadata.create_all(engine)
    logger.info("database schema ready", extra={"dialect": engine.dialect.name})


def get_db(request: Request) -> Iterator[Session]:
    """FastAPI dependency: one session per request, closed afterwards."""
    factory: sessionmaker[Session] = request.app.state.session_factory
    with factory() as db:
        yield db
