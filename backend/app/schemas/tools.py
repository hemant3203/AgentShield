"""Agent-facing tool-call schemas (contract section 1)."""

from __future__ import annotations

import math
from typing import Any

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import CallStatus, Decision, Layer, Step

# Session ids are chosen by agents, so keep them to a safe character set.
SESSION_ID_PATTERN = r"^[A-Za-z0-9._:-]{1,64}$"


class ToolCallRequest(BaseModel):
    tool: str = Field(min_length=1, max_length=128)
    arguments: dict[str, Any] = Field(default_factory=dict)
    session_id: str | None = Field(default=None, pattern=SESSION_ID_PATTERN)
    # Free text from the agent, shown to human approvers.
    reason: str | None = Field(default=None, max_length=2000)

    @field_validator("arguments")
    @classmethod
    def _no_non_finite_numbers(cls, value: dict[str, Any]) -> dict[str, Any]:
        """Reject NaN/Infinity at the edge (Python's JSON parser accepts them).

        They are not valid JSON and they defeat numeric limits, because every
        comparison with NaN is False.
        """

        def walk(v: Any) -> None:
            if isinstance(v, float) and not math.isfinite(v):
                raise ValueError("arguments must not contain NaN or Infinity")
            if isinstance(v, dict):
                for item in v.values():
                    walk(item)
            elif isinstance(v, list):
                for item in v:
                    walk(item)

        walk(value)
        return value


class ToolCallResponse(BaseModel):
    call_id: int
    session_id: str
    decision: Decision
    status: CallStatus
    layer: Layer
    reasons: list[str]
    result: Any = None
    injection_score: float | None = None
    approval_id: str | None = None
    steps: list[Step]
