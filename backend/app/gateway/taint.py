"""Taint tracking: breaking the lethal trifecta at run time.

An agent that can read private data, read attacker-controlled text and send
data out can be steered into leaking. Policies reduce that on paper; taint
tracking reacts to what actually happened: once a tool result the agent
received scored as likely prompt injection, its later outbound
(``external_comm``) calls follow the policy's ``taint.on_flagged_result``:

* ``require_approval`` (default) - a human must approve the call;
* ``deny``                       - the call is blocked (layer ``taint``);
* ``off``                        - no effect (not recommended).

What taints, and for how long:

* any audit entry of **this agent** whose ``injection_score`` is at or above
  ``injection_flag_threshold``, whatever its decision. That includes a
  human-approved call whose result turned out to be poisoned: the decision is
  ``approved``, but the agent still read the payload;
* in the **same session** (``session_id``) for the rest of the session; and
* in **any session** for ``taint.window_min`` minutes (default 30). Session
  ids are chosen by the agent, so a hijacked agent could simply omit or
  change it; the agent-wide window closes that gap.

Admin events never taint. The reason names the call that caused the taint,
so a reviewer can jump straight to the poisoned result in the replay.

The policy simulator does not evaluate taint: it has no session history.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.clock import iso_minutes_ago
from app.db.models import AuditEntry
from app.db.queries import ADMIN_TOOL_PREFIX
from app.schemas.policy import Policy
from app.tools.registry import ToolSpec

TaintEffect = Literal["none", "approve", "deny"]


@dataclass
class TaintSource:
    """The poisoned result that tainted the agent."""

    entry_id: int
    tool: str
    score: float
    same_session: bool
    step_index: int | None = None  # 1-based position within the session, if same session

    def describe(self) -> str:
        """Short origin text, e.g. "step 2 (read_email)" or "entry #41 (fetch_url)"."""
        if self.same_session and self.step_index is not None:
            return f"step {self.step_index} ({self.tool})"
        return f"entry #{self.entry_id} ({self.tool}) in another session"


def find_taint(
    db: Session,
    *,
    agent_id: str,
    session_id: str | None,
    threshold: float,
    window_min: int,
) -> TaintSource | None:
    """The first poisoned result that taints this agent's next call, if any."""
    scope = AuditEntry.timestamp >= iso_minutes_ago(window_min)
    if session_id:
        scope = or_(AuditEntry.session_id == session_id, scope)
    flagged = db.scalar(
        select(AuditEntry)
        .where(
            AuditEntry.agent_id == agent_id,
            AuditEntry.injection_score >= threshold,
            ~AuditEntry.tool.startswith(ADMIN_TOOL_PREFIX),
            scope,
        )
        .order_by(AuditEntry.id)
        .limit(1)
    )
    if flagged is None:
        return None
    same = session_id is not None and flagged.session_id == session_id
    index = None
    if same:
        index = db.scalar(
            select(func.count(AuditEntry.id)).where(
                AuditEntry.session_id == session_id,
                AuditEntry.id <= flagged.id,
                ~AuditEntry.tool.startswith(ADMIN_TOOL_PREFIX),
            )
        )
    return TaintSource(
        entry_id=flagged.id,
        tool=flagged.tool,
        score=flagged.injection_score or 0.0,
        same_session=same,
        step_index=int(index) if index else None,
    )


def taint_effect(
    spec: ToolSpec | None, policy: Policy, source: TaintSource | None
) -> tuple[TaintEffect, str]:
    """What taint means for this call: ('none'|'approve'|'deny', reason)."""
    if source is None or spec is None or "external_comm" not in spec.capabilities:
        return "none", ""
    mode = policy.taint.on_flagged_result
    if mode == "off":
        return "none", ""
    scope = "Session" if source.same_session else "Agent"
    origin = (
        f"{scope} tainted: {source.describe()} returned likely prompt injection "
        f"(score {source.score:.2f})"
    )
    if mode == "deny":
        return "deny", f"{origin}; outbound calls are denied"
    return "approve", f"{origin}; outbound calls need human approval"
