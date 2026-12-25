"""Dashboard schemas: overview stats and session replay (contract sections 2-3)."""

from __future__ import annotations

from pydantic import BaseModel

from app.schemas.audit import AuditEvent


class TrifectaRow(BaseModel):
    agent_id: str
    private_data: bool
    untrusted_input: bool
    external_comm: bool
    score: int


class Overview(BaseModel):
    window_hours: int
    tool_calls: int
    agents_count: int
    blocked: int
    blocked_pct: float
    flagged: int
    pending_approvals: int
    frozen_agents: list[str]
    p95_latency_ms: float | None
    blocked_by_layer: dict[str, int]
    owasp: dict[str, int]
    trifecta: list[TrifectaRow]


class SessionSummary(BaseModel):
    session_id: str
    agent_id: str | None
    started_at: str
    ended_at: str
    calls: int
    blocked: int
    flagged: int
    pending: int


class SessionDetail(BaseModel):
    session_id: str
    agent_id: str | None
    started_at: str
    ended_at: str
    outcome: str
    events: list[AuditEvent]
