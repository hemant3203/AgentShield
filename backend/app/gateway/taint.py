"""Session taint tracking: breaking the lethal trifecta at run time.

An agent that can read private data, read attacker-controlled text and send
data out can be steered into leaking. Policies reduce that on paper; taint
tracking reacts to what actually happened in a session: once any tool result
in a session was *flagged* as likely prompt injection, every later outbound
(``external_comm``) call in that session follows the policy's
``taint.on_flagged_result``:

* ``require_approval`` (default) - a human must approve the call;
* ``deny``                       - the call is blocked (layer ``taint``);
* ``off``                        - no effect (not recommended).

The reason names the step that tainted the session, so the reviewer can jump
straight to the poisoned result in the replay.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import AuditEntry
from app.db.queries import ADMIN_TOOL_PREFIX
from app.schemas.policy import Policy
from app.tools.registry import ToolSpec

TaintEffect = Literal["none", "approve", "deny"]


@dataclass
class TaintSource:
    """The flagged result that tainted the session."""

    entry_id: int
    step_index: int  # 1-based position of that call within the session
    tool: str
    score: float


def find_taint(db: Session, session_id: str, agent_id: str) -> TaintSource | None:
    """First flagged tool result in this session, if any."""
    flagged = db.scalar(
        select(AuditEntry)
        .where(
            AuditEntry.session_id == session_id,
            AuditEntry.agent_id == agent_id,
            AuditEntry.decision == "flagged",
        )
        .order_by(AuditEntry.id)
        .limit(1)
    )
    if flagged is None:
        return None
    index = db.scalar(
        select(func.count(AuditEntry.id)).where(
            AuditEntry.session_id == session_id,
            AuditEntry.id <= flagged.id,
            ~AuditEntry.tool.startswith(ADMIN_TOOL_PREFIX),
        )
    )
    return TaintSource(flagged.id, int(index or 1), flagged.tool, flagged.injection_score or 0.0)


def taint_effect(
    spec: ToolSpec | None, policy: Policy, source: TaintSource | None
) -> tuple[TaintEffect, str]:
    """What taint means for this call: ('none'|'approve'|'deny', reason)."""
    if source is None or spec is None or "external_comm" not in spec.capabilities:
        return "none", ""
    mode = policy.taint.on_flagged_result
    if mode == "off":
        return "none", ""
    origin = (
        f"Session tainted: step {source.step_index} ({source.tool}) returned likely "
        f"prompt injection (score {source.score:.2f})"
    )
    if mode == "deny":
        return "deny", f"{origin}; outbound calls are denied"
    return "approve", f"{origin}; outbound calls need human approval"
