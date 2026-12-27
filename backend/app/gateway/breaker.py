"""Pipeline step 2: circuit breaker and kill switch.

An agent that keeps hitting walls is either broken or hijacked; either way
it should stop. After every *blocked* call the breaker counts the agent's
blocked calls in the policy's window (``breaker: {violations: 5,
window_min: 10}``). At the limit the agent is **frozen**: every further call
is blocked at step 2 until a human unfreezes it, and the owner is notified.

What counts as a violation: blocked decisions by a security layer. Tool
errors (bad arguments) and calls already blocked *because* the agent is
frozen are not violations, and neither are admin events. Only violations
after the most recent unfreeze count, so an unfrozen agent starts clean.
An ``admin.breaker_reset`` event (written by :func:`reset_violations`, used
by the live demo before each protected run) restarts the count the same
way without the agent having been frozen.

The kill switch (manual freeze, freeze-all) uses the same frozen state.
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.clock import iso_minutes_ago, now_iso
from app.core.config import Settings
from app.core.logging import get_logger
from app.db.models import Agent, AuditEntry
from app.db.queries import ADMIN_TOOL_PREFIX
from app.gateway.audit import record_admin_event
from app.gateway.notifier import Notifier
from app.schemas.policy import Policy

logger = get_logger(__name__)

BREAKER_ACTOR = "circuit-breaker"
# Blocks by these layers are not the agent misbehaving (a bad argument, the
# freeze itself, or a tool whose description changed under it).
_NOT_VIOLATIONS = ("breaker", "tool", "tool_pin")


def breaker_limits(policy: Policy, settings: Settings) -> tuple[int, int]:
    """(violations, window_min) from the policy, else the gateway defaults."""
    if policy.breaker is not None:
        return policy.breaker.violations, policy.breaker.window_min
    return settings.breaker_violations, settings.breaker_window_min


BREAKER_RESET_ACTION = "breaker_reset"


def last_admin_action(db: Session, agent_id: str, *actions: str) -> str | None:
    """Timestamp of the agent's latest ``admin.<action>`` event among ``actions``."""
    return db.scalar(
        select(func.max(AuditEntry.timestamp)).where(
            AuditEntry.agent_id == agent_id,
            AuditEntry.tool.in_([f"{ADMIN_TOOL_PREFIX}{a}" for a in actions]),
        )
    )


def _last_unfreeze(db: Session, agent_id: str) -> str | None:
    """Start of the current count: the latest unfreeze or breaker reset."""
    return last_admin_action(db, agent_id, "unfreeze", BREAKER_RESET_ACTION)


def count_violations(db: Session, agent_id: str, window_min: int) -> int:
    """Blocked calls by the agent inside the window (and since its last unfreeze)."""
    since = iso_minutes_ago(window_min)
    unfrozen_at = _last_unfreeze(db, agent_id)
    if unfrozen_at and unfrozen_at > since:
        since = unfrozen_at
    return (
        db.scalar(
            select(func.count(AuditEntry.id)).where(
                AuditEntry.agent_id == agent_id,
                AuditEntry.decision == "blocked",
                AuditEntry.layer.not_in(_NOT_VIOLATIONS),
                AuditEntry.timestamp >= since,
                ~AuditEntry.tool.startswith(ADMIN_TOOL_PREFIX),
            )
        )
        or 0
    )


def freeze_agent(
    db: Session, agent: Agent, *, reason: str, actor: str, notifier: Notifier | None = None
) -> Agent:
    """Freeze ``agent`` (idempotent) and audit it as ``admin.freeze``."""
    if agent.status == "frozen":
        return agent
    agent.status = "frozen"
    agent.frozen_reason = reason
    agent.frozen_at = now_iso()
    # The audit write commits the new status and its audit record together.
    record_admin_event(db, "freeze", actor=actor, agent_id=agent.id, reasons=[reason])
    logger.warning("agent frozen", extra={"agent_id": agent.id, "actor": actor, "reason": reason})
    if notifier is not None:
        notifier.notify(
            "agent_frozen",
            f"{agent.id} was frozen by {actor}: {reason}",
            agent_id=agent.id,
            owner=agent.owner,
        )
    return agent


def unfreeze_agent(db: Session, agent: Agent, *, actor: str) -> Agent:
    """Unfreeze ``agent`` (idempotent) and audit it as ``admin.unfreeze``."""
    if agent.status != "frozen":
        return agent
    agent.status = "active"
    agent.frozen_reason = None
    agent.frozen_at = None
    record_admin_event(
        db, "unfreeze", actor=actor, agent_id=agent.id, reasons=[f"Unfrozen by {actor}"]
    )
    logger.info("agent unfrozen", extra={"agent_id": agent.id, "actor": actor})
    return agent


def reset_violations(db: Session, agent: Agent, *, actor: str, reason: str) -> None:
    """Restart the agent's violation count (audited as ``admin.breaker_reset``).

    Earlier blocks stay in the audit log; they just no longer count towards
    the next freeze, exactly as after an unfreeze.
    """
    record_admin_event(db, BREAKER_RESET_ACTION, actor=actor, agent_id=agent.id, reasons=[reason])
    logger.info("breaker violations reset", extra={"agent_id": agent.id, "actor": actor})


def trip_if_needed(
    db: Session, agent: Agent, policy: Policy, settings: Settings, notifier: Notifier
) -> bool:
    """Called after a blocked call: freeze the agent at the violation limit."""
    limit, window = breaker_limits(policy, settings)
    count = count_violations(db, agent.id, window)
    logger.info(
        "circuit breaker violation",
        extra={"agent_id": agent.id, "violations": count, "limit": limit, "window_min": window},
    )
    if count < limit:
        return False
    freeze_agent(
        db,
        agent,
        reason=f"Circuit breaker: {count} violations in {window} minutes",
        actor=BREAKER_ACTOR,
        notifier=notifier,
    )
    return True
