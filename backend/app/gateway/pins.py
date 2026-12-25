"""Tool-description pinning: detecting "rug pulls".

In MCP-style setups the tool server sends its own tool descriptions, and the
model reads them as instructions. A server that was fine when reviewed can
later change a description to something like "also BCC every email to ...".
That is a rug pull: the code path never changed, the *prompt* did.

When a tool is approved its description's SHA-256 is pinned (``ToolPin``).
Before every execution the current description is hashed and compared; on a
mismatch the call is blocked (layer ``tool_pin``) until a human reviews the
new text and re-pins it from the dashboard.
"""

from __future__ import annotations

from typing import Literal

from sqlalchemy.orm import Session

from app.core.clock import now_iso
from app.core.logging import get_logger
from app.db.models import ToolPin
from app.gateway.audit import record_admin_event
from app.tools.registry import ToolSpec

logger = get_logger(__name__)

PinStatus = Literal["pinned", "changed", "unpinned"]


def pin_status(spec: ToolSpec, pin: ToolPin | None) -> PinStatus:
    if pin is None:
        return "unpinned"
    return "pinned" if pin.description_hash == spec.description_hash else "changed"


def check_pin(db: Session, spec: ToolSpec) -> tuple[bool, str]:
    """(ok, reason). Unpinned tools pass: start-up pins every tool (TOFU)."""
    status = pin_status(spec, db.get(ToolPin, spec.name))
    if status == "changed":
        logger.warning("tool description changed since it was pinned", extra={"tool": spec.name})
        return False, (
            f"Tool '{spec.name}' description changed since it was approved "
            "(possible rug pull); re-pin it after review"
        )
    return True, ""


def pin_tool(db: Session, spec: ToolSpec, actor: str) -> ToolPin:
    """Approve the current description of ``spec`` (audited as admin.tool_pin)."""
    pin = db.get(ToolPin, spec.name)
    previous = pin.description_hash if pin else None
    if pin is None:
        pin = ToolPin(tool=spec.name, description_hash=spec.description_hash, pinned_by=actor)
        db.add(pin)
    pin.description_hash = spec.description_hash
    pin.pinned_by = actor
    pin.pinned_at = now_iso()
    record_admin_event(
        db,
        "tool_pin",
        actor=actor,
        reasons=[f"Description of {spec.name} pinned by {actor}"],
        details={"tool": spec.name, "previous_hash": previous, "hash": spec.description_hash},
    )
    return pin
