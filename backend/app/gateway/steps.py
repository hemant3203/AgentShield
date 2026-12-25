"""The 8 fixed pipeline steps (numbers and names are part of the API contract)."""

from __future__ import annotations

from app.schemas.common import Step

STEP_NAMES = {
    1: "Authenticate",
    2: "Circuit breaker",
    3: "Policy engine",
    4: "Argument guard",
    5: "Approval gate",
    6: "Execute tool",
    7: "Result guard",
    8: "Audit",
}


def make_step(number: int, status: str, detail: str) -> Step:
    """Build a Step with the fixed name for its number."""
    return Step(step=number, name=STEP_NAMES[number], status=status, detail=detail)  # type: ignore[arg-type]
