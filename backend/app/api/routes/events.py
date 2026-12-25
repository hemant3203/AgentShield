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
    """Audit events for the live feed.

    * ``after_id=0`` (first load): the newest ``limit`` events, newest first.
    * ``after_id>0`` (polling): events after that id, **oldest first**. With
      newest-first plus ``limit``, a burst larger than ``limit`` would silently
      drop the oldest new events; oldest-first lets the client page forward
      (call again with the last id it received) without gaps.
    """
    query = select(AuditEntry).where(AuditEntry.id > after_id).limit(limit)
    if after_id > 0:
        query = query.order_by(AuditEntry.id.asc())
    else:
        query = query.order_by(AuditEntry.id.desc())
    return [audit_event_out(e) for e in db.scalars(query)]
