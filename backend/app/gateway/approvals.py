"""Pipeline step 5: the human approval gate.

High-risk calls (policy ``approve`` effect, e.g. a refund over the limit, or
an outbound call in a tainted session) do not run. Instead an ``Approval`` is
created and the agent receives ``status: pending_approval`` plus an
``approval_id`` it can poll (``GET /v1/tools/calls/{approval_id}``).

A human then approves (optionally with a *lower* amount) or denies it in the
dashboard. Approving executes the tool at most once, through the same result
guard as any other call: a decision first *claims* the approval with a
conditional ``UPDATE ... WHERE status = 'pending'`` and only the request
whose update changed a row may act, so two people clicking "approve" at the
same moment (or an approve racing an expiry) cannot run a refund twice.

Approvals that nobody decides expire after ``approval_ttl_min`` minutes:
the safe default for an unanswered question about a risky action is "no".
Expiry is applied lazily whenever approvals are read, so no background
scheduler is needed.

Every decision (approved, denied, expired) is written to the audit chain.
"""

from __future__ import annotations

import json
import secrets
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.clock import now_iso, to_iso, utcnow
from app.core.logging import get_logger
from app.db.models import Agent, Approval
from app.db.queries import count_blocked, max_injection_score, utc_midnight_iso
from app.gateway.audit import append_entry
from app.gateway.breaker import BREAKER_RESET_ACTION, last_admin_action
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

    # Count from midnight, or from a breaker reset today (the live demo resets
    # before each run, so other rehearsals do not show up as this agent's).
    since, period = utc_midnight_iso(), "today"
    reset_at = last_admin_action(db, agent.id, BREAKER_RESET_ACTION)
    if reset_at and reset_at > since:
        since, period = reset_at, "since its breaker was reset"
    violations = count_blocked(db, agent.id, since)
    checks.append(
        {
            "ok": violations == 0,
            "text": f"{agent.id} has no violations {period}"
            if violations == 0
            else f"{agent.id} has {violations} violation{'s' if violations != 1 else ''} {period}",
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


def _claim(
    db: Session, approval: Approval, new_status: str, decided_by: str, note: str | None
) -> bool:
    """Atomically move ``approval`` from pending to ``new_status``.

    The ``WHERE status = 'pending'`` makes the database the referee: of two
    concurrent decisions only one UPDATE changes a row. Committed at once so
    the claim is visible to every other session before anything executes.
    """
    claimed = db.execute(
        update(Approval)
        .where(Approval.id == approval.id, Approval.status == "pending")
        .values(status=new_status, decided_by=decided_by, decided_at=now_iso(), note=note)
        .execution_options(synchronize_session=False)
    ).rowcount
    db.commit()
    db.refresh(approval)
    return claimed == 1


def expire_stale(db: Session) -> int:
    """Mark overdue pending approvals as expired (and audit each one)."""
    overdue = list(
        db.scalars(
            select(Approval).where(Approval.status == "pending", Approval.expires_at < now_iso())
        )
    )
    expired = 0
    for approval in overdue:
        if not _claim(db, approval, "expired", "system", None):
            continue  # someone decided it in the meantime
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
        expired += 1
        logger.warning(
            "approval expired", extra={"approval_id": approval.id, "agent_id": approval.agent_id}
        )
    return expired


def _require_pending(approval: Approval) -> None:
    if approval.status != "pending":
        shown = "being approved" if approval.status == "approving" else approval.status
        raise ApprovalError(409, f"Approval {approval.id} is already {shown}")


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


def _recheck_policy(gateway: Gateway, db: Session, approval: Approval, decided_by: str) -> None:
    """Refuse (and close) an approval whose tool the *current* policy no longer grants.

    Policies can change while a request waits: if someone removed the tool
    or put it on the deny list, executing the old request would ignore that
    decision. The approval is closed as denied, audited, and the approver
    gets a 409 explaining why.
    """
    if not gateway.settings.enable_policy:
        return
    policy = gateway.active_policy(db, approval.agent_id)
    tool = approval.tool
    if tool in policy.deny_tools:
        why = f"the current policy puts '{tool}' on the deny list"
    elif tool not in policy.granted_tools():
        why = f"the current policy no longer allows '{tool}'"
    else:
        return
    if _claim(db, approval, "denied", decided_by, f"Refused at execution: {why}"):
        entry = append_entry(
            db,
            tool=tool,
            decision="denied",
            layer="policy",
            session_id=approval.session_id,
            agent_id=approval.agent_id,
            arguments=json.loads(approval.arguments),
            reasons=[f"Approval by {decided_by} refused: {why}"],
            steps=_decision_steps("fail", f"policy re-check: {why}"),
            audit_step=True,
        )
        approval.decision_entry_id = entry.id
        db.commit()
        logger.warning(
            "approval refused by policy re-check",
            extra={"approval_id": approval.id, "agent_id": approval.agent_id, "tool": tool},
        )
    raise ApprovalError(409, f"Cannot approve {approval.id}: {why}")


def approve(
    gateway: Gateway,
    db: Session,
    approval: Approval,
    decided_by: str,
    note: str | None,
    override_arguments: dict[str, Any] | None,
) -> Approval:
    """Approve and execute the call at most once. Raises :class:`ApprovalError`.

    Validation happens first (nothing changes if it fails), then the approval
    is claimed atomically as ``approving``, then the tool runs. If execution
    itself crashes, the approval still ends as ``approved`` with an error
    result and an audit entry, so it can never be stuck in ``approving``.
    """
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

    _recheck_policy(gateway, db, approval, decided_by)
    if not _claim(db, approval, "approving", decided_by, note):
        _require_pending(approval)  # raises 409 with the status that won
    try:
        entry, result = gateway.execute_approved(db, approval, agent, arguments, extra)
    except Exception as exc:  # noqa: BLE001 - must never leave the claim dangling
        db.rollback()
        logger.exception("approved call failed to execute", extra={"approval_id": approval.id})
        result = {"error": f"execution failed ({type(exc).__name__})"}
        entry = append_entry(
            db,
            tool=approval.tool,
            decision="approved",
            layer="approval",
            session_id=approval.session_id,
            agent_id=approval.agent_id,
            arguments=arguments,
            reasons=[f"Approved by {decided_by}, but execution failed ({type(exc).__name__})"],
            steps=_decision_steps("pass", f"approved by {decided_by}")[:1],
            audit_step=True,
        )
    approval.status = "approved"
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
    if not _claim(db, approval, "denied", decided_by, note):
        _require_pending(approval)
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
