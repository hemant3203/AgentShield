"""Small, reusable database queries shared by the gateway and the API layer.

Keeping them here avoids copy-pasted SQL in route handlers and makes the
"what counts as a violation" rules live in exactly one place.
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.clock import now_iso, to_iso, utcnow
from app.db.models import AuditEntry, PolicyVersion

# Admin events (freeze, policy update, ...) are recorded with tool "admin.*".
ADMIN_TOOL_PREFIX = "admin."


def latest_policy_version(db: Session, agent_id: str) -> PolicyVersion | None:
    """The active policy is simply the highest version number for the agent."""
    return db.scalar(
        select(PolicyVersion)
        .where(PolicyVersion.agent_id == agent_id)
        .order_by(PolicyVersion.version.desc())
        .limit(1)
    )


def add_policy_version(
    db: Session, agent_id: str, yaml_text: str, updated_by: str
) -> PolicyVersion:
    """Append a new policy version (never overwrite: history is kept for review)."""
    current = latest_policy_version(db, agent_id)
    row = PolicyVersion(
        agent_id=agent_id,
        version=(current.version + 1) if current else 1,
        yaml=yaml_text,
        updated_by=updated_by,
        updated_at=now_iso(),
    )
    db.add(row)
    db.flush()
    return row


def count_blocked(db: Session, agent_id: str, since_iso: str) -> int:
    """Blocked tool calls by ``agent_id`` since ``since_iso`` (admin events excluded)."""
    return (
        db.scalar(
            select(func.count(AuditEntry.id)).where(
                AuditEntry.agent_id == agent_id,
                AuditEntry.decision == "blocked",
                AuditEntry.timestamp >= since_iso,
                ~AuditEntry.tool.startswith(ADMIN_TOOL_PREFIX),
            )
        )
        or 0
    )


def last_session_id(db: Session, agent_id: str) -> str | None:
    """Session id of the agent's most recent tool call, if any."""
    return db.scalar(
        select(AuditEntry.session_id)
        .where(AuditEntry.agent_id == agent_id, AuditEntry.session_id.is_not(None))
        .order_by(AuditEntry.id.desc())
        .limit(1)
    )


# Decisions that mean the tool actually ran.
EXECUTED_DECISIONS = ("allowed", "flagged", "approved")


def count_calls_today(db: Session, agent_id: str, tool: str) -> int:
    """Executed calls of ``tool`` by ``agent_id`` since 00:00 UTC (for max_per_day)."""
    return (
        db.scalar(
            select(func.count(AuditEntry.id)).where(
                AuditEntry.agent_id == agent_id,
                AuditEntry.tool == tool,
                AuditEntry.decision.in_(EXECUTED_DECISIONS),
                AuditEntry.timestamp >= utc_midnight_iso(),
            )
        )
        or 0
    )


def max_injection_score(db: Session, session_id: str) -> float | None:
    """Highest injection score seen in a session (None if nothing was scanned)."""
    return db.scalar(
        select(func.max(AuditEntry.injection_score)).where(AuditEntry.session_id == session_id)
    )


def utc_midnight_iso() -> str:
    """Start of the current UTC day, for "today" counters."""
    return to_iso(utcnow().replace(hour=0, minute=0, second=0, microsecond=0))
