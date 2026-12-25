"""Live event feed: the audit chain, newest first."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.presenters import audit_event_out
from app.db.models import AuditEntry
from app.schemas.audit import AuditEvent

router = APIRouter(tags=["dashboard"])


@router.get("/events", response_model=list[AuditEvent])
def events(
    limit: int = Query(default=50, ge=1, le=500),
    after_id: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> list[AuditEvent]:
    """Newest-first audit events; ``after_id`` lets the dashboard poll for new ones."""
    query = (
        select(AuditEntry)
        .where(AuditEntry.id > after_id)
        .order_by(AuditEntry.id.desc())
        .limit(limit)
    )
    return [audit_event_out(e) for e in db.scalars(query)]
