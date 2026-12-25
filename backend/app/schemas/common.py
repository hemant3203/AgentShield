"""Enums and small models shared by every API schema.

These mirror the "Shared enums" table in ``docs/api-contract.md``. The
frontend has the same values in ``src/api/types.ts``; change both together.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

Tier = Literal["T0", "T1", "T2", "T3"]
AgentStatus = Literal["active", "frozen"]
Decision = Literal[
    "allowed", "blocked", "flagged", "pending", "approved", "denied", "expired", "admin"
]
Layer = Literal[
    "auth",
    "breaker",
    "policy",
    "dlp",
    "taint",
    "approval",
    "injection_rules",
    "injection_classifier",
    "llm_judge",
    "tool_pin",
    "tool",
    "admin",
    "none",
]
StepStatus = Literal["pass", "fail", "warn", "skip"]
ApprovalStatus = Literal["pending", "approved", "denied", "expired"]
Capability = Literal["private_data", "untrusted_input", "external_comm", "financial", "destructive"]
Owasp = Literal["LLM01", "LLM02", "LLM06", "LLM10"]
CallStatus = Literal["ok", "blocked", "pending_approval"]


class Step(BaseModel):
    """One of the 8 fixed pipeline steps, as shown in the session replay."""

    step: int
    name: str
    status: StepStatus
    detail: str
