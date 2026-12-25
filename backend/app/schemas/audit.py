"""Audit schemas: one chain entry as the dashboard sees it, and chain verification."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel

from app.schemas.common import Decision, Layer, Owasp, Step


class AuditEvent(BaseModel):
    id: int
    timestamp: str
    session_id: str | None
    agent_id: str | None
    tool: str
    arguments: dict[str, Any]
    decision: Decision
    layer: Layer
    reasons: list[str]
    steps: list[Step]
    injection_score: float | None
    latency_ms: float | None
    owasp: Owasp | None
    # Untrusted tool output as returned to the agent (truncated), else null.
    result: str | None = None
    prev_hash: str
    hash: str


class VerifyOut(BaseModel):
    valid: bool
    entries: int
    head_hash: str
    first_bad_id: int | None
    reason: str | None
    checked_at: str
