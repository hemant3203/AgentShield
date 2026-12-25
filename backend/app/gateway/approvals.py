"""Pipeline step 5: the human approval gate.

High-risk calls (policy ``approve`` effect, e.g. a refund over the limit, or
an outbound call in a tainted session) do not run. Instead an ``Approval`` is
created and the agent receives ``status: pending_approval`` plus an
``approval_id`` it can poll (``GET /v1/tools/calls/{approval_id}``).

A human then approves (optionally with a *lower* amount) or denies it in the
dashboard. Approving executes the tool exactly once, through the same result
guard as any other call. Approvals that nobody decides expire after
``approval_ttl_min`` minutes: the safe default for an unanswered question
about a risky action is "no". Expiry is applied lazily whenever approvals are
read, so no background scheduler is needed.

Every decision (approved, denied, expired) is written to the audit chain.
"""

from __future__ import annotations

import json
import secrets
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_iso, to_iso, utcnow
from app.core.logging import get_logger
from app.db.models import Agent, Approval
from app.db.queries import count_blocked, max_injection_score, utc_midnight_iso
from app.gateway.audit import append_entry
from app.gateway.pins import check_pin
from app.gateway.policy import format_inr
from app.gateway.steps import make_step
from app.schemas.common import Step

if TYPE_CHECKING:  # avoid an import cycle: the pipeline imports this module
    from app.gateway.pipeline import Gateway

logger = get_logger(__name__)


class ApprovalError(Exception):
    """An approval action is not possible; ``status_code`` says why."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def new_approval_id() -> str:
    return f"ap_{secrets.token_hex(4)}"


# ---------------------------------------------------------------------------
# Creating
# ---------------------------------------------------------------------------


def build_checks(
    gateway: Gateway,
    db: Session,
    agent: Agent,
    session_id: str,
    tool: str,
    arguments: dict[str, Any],
) -> list[dict[str, Any]]:
    """Facts the approver should see, each marked ok (green) or not (red)."""
    s = gateway.settings
    checks: list[dict[str, Any]] = []

    if tool == "issue_refund":
        checks.extend(_refund_checks(gateway, arguments))

    highest = max_injection_score(db, session_id)
    if highest is not None and highest >= s.injection_flag_threshold:
        checks.append(
            {
                "ok": False,
                "text": f"Injection flagged in this session (highest score {highest:.2f})",
            }
        )
    else:
        checks.append(
            {
                "ok": True,
                "text": f"No injection found in this session (highest score {highest or 0:.2f})",
            }
        )

    violations = count_blocked(db, agent.id, utc_midnight_iso())
    checks.append(
        {
            "ok": violations == 0,
            "text": f"{agent.id} has no violations today"
            if violations == 0
            else f"{agent.id} has {violations} violation{'s' if violations != 1 else ''} today",
        }
    )
    checks.append(
        {"ok": True, "text": "Arguments passed the DLP scan"}
        if s.enable_dlp
        else {"ok": False, "text": "DLP scan is disabled"}
    )
    return checks


def _refund_checks(gateway: Gateway, arguments: dict[str, Any]) -> list[dict[str, Any]]:
    world = gateway.world
    customer_id = str(arguments.get("customer_id", ""))
    order_id = str(arguments.get("order_id", "")).lstrip("#")
    order = world.orders.get(order_id)
    exists = customer_id in world.customers and order is not None
    if not exists or order["customer_id"] != customer_id:
        return [{"ok": False, "text": f"Order #{order_id} does not belong to {customer_id}"}]
    out = [{"ok": True, "text": f"Customer {customer_id} and order #{order_id} exist in the CRM"}]
    try:
        amount = float(arguments.get("amount", 0))
    except (TypeError, ValueError):
        return out
    matching = [c for c in order["charges"] if float(c["amount"]) == amount]
    if len(matching) >= 2:
        out.append(
            {
                "ok": True,
                "text": f"Order #{order_id} has {len(matching)} matching charges of "
                f"{format_inr(amount)}",
            }
        )
    else:
        out.append(
            {
                "ok": False,
                "text": f"Order #{order_id} has no duplicate charge of {format_inr(amount)}",
            }
        )
    return out


def create_approval(
    gateway: Gateway,
    db: Session,
    agent: Agent,
    session_id: str,
    tool: str,
    arguments: dict[str, Any],
    agent_reason: str | None,
    policy_reasons: list[str],
) -> Approval:
    """Add a pending approval to the session (committed by the audit write)."""
    now = utcnow()
    approval = Approval(
        id=new_approval_id(),
        created_at=to_iso(now),
        expires_at=to_iso(now + timedelta(minutes=gateway.settings.approval_ttl_min)),
        agent_id=agent.id,
        agent_tier=agent.tier,
        session_id=session_id,
        tool=tool,
        arguments=json.dumps(arguments, ensure_ascii=False),
        agent_reason=agent_reason,
        policy_reason="; ".join(policy_reasons),
        checks=json.dumps(build_checks(gateway, db, agent, session_id, tool, arguments)),
        status="pending",
    )
    db.add(approval)
    return approval


# ---------------------------------------------------------------------------
# Deciding
# ---------------------------------------------------------------------------


def _decision_steps(status: str, detail: str) -> list[Step]:
    return [
        make_step(5, status, detail),
        make_step(6, "skip", "not run"),
        make_step(7, "skip", "not run"),
    ]


def expire_stale(db: Session) -> int:
    """Mark overdue pending approvals as expired (and audit each one)."""
    overdue = list(
        db.scalars(
            select(Approval).where(Approval.status == "pending", Approval.expires_at < now_iso())
        )
    )
    for approval in overdue:
        approval.status = "expired"
        approval.decided_by = "system"
        approval.decided_at = now_iso()
        entry = append_entry(
            db,
            tool=approval.tool,
            decision="expired",
            layer="approval",
            session_id=approval.session_id,
            agent_id=approval.agent_id,
            arguments=json.loads(approval.arguments),
            reasons=[f"No decision before {approval.expires_at}; the agent was told no"],
            steps=_decision_steps("fail", f"approval {approval.id} expired"),
            audit_step=True,
        )
        approval.decision_entry_id = entry.id
        db.commit()
        logger.warning(
            "approval expired", extra={"approval_id": approval.id, "agent_id": approval.agent_id}
        )
    return len(overdue)


def _require_pending(approval: Approval) -> None:
    if approval.status != "pending":
        raise ApprovalError(409, f"Approval {approval.id} is already {approval.status}")


def _validated_override(
    original: dict[str, Any], override: dict[str, Any] | None
) -> tuple[dict[str, Any], list[str]]:
    """Only a *lower* positive ``amount`` may be overridden by the approver."""
    if not override:
        return dict(original), []
    if set(override) != {"amount"}:
        raise ApprovalError(422, "Only 'amount' can be overridden")
    try:
        new, old = float(override["amount"]), float(original.get("amount"))  # type: ignore[arg-type]
    except (TypeError, ValueError) as exc:
        raise ApprovalError(422, "'amount' override must be a number lower than requested") from exc
    if not 0 < new < old:
        raise ApprovalError(422, "'amount' override must be positive and lower than requested")
    return {**original, "amount": new}, [
        f"Amount lowered from {format_inr(old)} to {format_inr(new)}"
    ]


def approve(
    gateway: Gateway,
    db: Session,
    approval: Approval,
    decided_by: str,
    note: str | None,
    override_arguments: dict[str, Any] | None,
) -> Approval:
    """Approve and execute the call once. Raises :class:`ApprovalError`."""
    _require_pending(approval)
    agent = db.get(Agent, approval.agent_id)
    if agent is None:
        raise ApprovalError(409, f"Agent {approval.agent_id} no longer exists")
    if agent.status == "frozen":
        # The kill switch outranks an earlier human decision.
        raise ApprovalError(409, f"Agent {agent.id} is frozen; unfreeze it first")
    arguments, extra = _validated_override(json.loads(approval.arguments), override_arguments)
    spec = gateway.registry.get(approval.tool)
    if spec is not None and gateway.settings.enable_tool_pins:
        pin_ok, pin_reason = check_pin(db, spec)
        if not pin_ok:
            # A human approved the call, not a tool that changed afterwards.
            raise ApprovalError(409, pin_reason)

    approval.status = "approved"
    approval.decided_by = decided_by
    approval.decided_at = now_iso()
    approval.note = note
    entry, result = gateway.execute_approved(db, approval, agent, arguments, extra)
    approval.result = json.dumps(result, ensure_ascii=False)
    approval.decision_entry_id = entry.id
    db.commit()
    logger.info(
        "approval approved",
        extra={
            "approval_id": approval.id,
            "agent_id": agent.id,
            "tool": approval.tool,
            "by": decided_by,
        },
    )
    return approval


def deny(db: Session, approval: Approval, decided_by: str, note: str | None) -> Approval:
    """Deny the call; the agent's poll then returns ``blocked``."""
    _require_pending(approval)
    approval.status = "denied"
    approval.decided_by = decided_by
    approval.decided_at = now_iso()
    approval.note = note
    reason = f"Denied by {decided_by}" + (f": {note}" if note else "")
    entry = append_entry(
        db,
        tool=approval.tool,
        decision="denied",
        layer="approval",
        session_id=approval.session_id,
        agent_id=approval.agent_id,
        arguments=json.loads(approval.arguments),
        reasons=[reason],
        steps=_decision_steps("fail", f"denied by {decided_by}"),
        audit_step=True,
    )
    approval.decision_entry_id = entry.id
    db.commit()
    logger.warning(
        "approval denied",
        extra={"approval_id": approval.id, "agent_id": approval.agent_id, "by": decided_by},
    )
    return approval
