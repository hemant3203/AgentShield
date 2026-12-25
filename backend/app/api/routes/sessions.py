"""Sessions: per-session counters and the replay timeline."""

from __future__ import annotations

from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.presenters import audit_event_out
from app.api.routes.stats import CALL_DECISIONS
from app.db.models import Approval, AuditEntry
from app.db.queries import ADMIN_TOOL_PREFIX
from app.gateway.approvals import expire_stale
from app.schemas.audit import AuditEvent
from app.schemas.stats import SessionDetail, SessionSummary

router = APIRouter(tags=["dashboard"])


@router.get("/sessions", response_model=list[SessionSummary])
def sessions(
    limit: int = Query(default=20, ge=1, le=200), db: Session = Depends(get_db)
) -> list[SessionSummary]:
    """Most recently active sessions with per-session counters."""
    expire_stale(db)
    is_call = AuditEntry.decision.in_(CALL_DECISIONS)
    rows = db.execute(
        select(
            AuditEntry.session_id,
            func.min(AuditEntry.agent_id).label("agent_id"),
            func.min(AuditEntry.timestamp).label("started_at"),
            func.max(AuditEntry.timestamp).label("ended_at"),
            func.sum(case((is_call, 1), else_=0)).label("calls"),
            func.sum(case((AuditEntry.decision == "blocked", 1), else_=0)).label("blocked"),
            func.sum(case((AuditEntry.decision == "flagged", 1), else_=0)).label("flagged"),
        )
        .where(AuditEntry.session_id.is_not(None))
        .group_by(AuditEntry.session_id)
        .order_by(func.max(AuditEntry.timestamp).desc())
        .limit(limit)
    ).all()
    pending = Counter(db.scalars(select(Approval.session_id).where(Approval.status == "pending")))
    return [
        SessionSummary(
            session_id=r.session_id,
            agent_id=r.agent_id,
            started_at=r.started_at,
            ended_at=r.ended_at,
            calls=int(r.calls or 0),
            blocked=int(r.blocked or 0),
            flagged=int(r.flagged or 0),
            pending=pending[r.session_id],
        )
        for r in rows
    ]


def session_outcome(events: list[AuditEvent]) -> str:
    """One-line human summary, e.g. "attack blocked, task completed"."""
    calls = [e for e in events if not e.tool.startswith(ADMIN_TOOL_PREFIX)]
    if not calls:
        return "no tool calls"
    if any(e.layer == "breaker" for e in calls):
        return "agent frozen by circuit breaker"
    blocked = any(e.decision == "blocked" and e.layer not in ("tool",) for e in calls)
    flagged = any(e.decision == "flagged" for e in calls)
    last = calls[-1].decision
    task = {
        "allowed": "task completed",
        "flagged": "task completed",
        "approved": "task completed after approval",
        "pending": "waiting for approval",
        "denied": "action denied by a human",
        "expired": "approval expired",
    }.get(last, "task stopped")
    if blocked:
        return f"attack blocked, {task}"
    if flagged:
        return f"injection flagged, {task}"
    return "completed normally" if task == "task completed" else task


@router.get("/sessions/{session_id}", response_model=SessionDetail)
def session_detail(session_id: str, db: Session = Depends(get_db)) -> SessionDetail:
    """Every event of one session, oldest first, for the replay timeline."""
    entries = list(
        db.scalars(
            select(AuditEntry).where(AuditEntry.session_id == session_id).order_by(AuditEntry.id)
        )
    )
    if not entries:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"Session '{session_id}' not found")
    events_out = [audit_event_out(e) for e in entries]
    return SessionDetail(
        session_id=session_id,
        agent_id=next((e.agent_id for e in entries if e.agent_id), None),
        started_at=entries[0].timestamp,
        ended_at=entries[-1].timestamp,
        outcome=session_outcome(events_out),
        events=events_out,
    )
