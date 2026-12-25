"""Approval schemas (contract section 5)."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from app.schemas.common import ApprovalStatus, Tier


class Check(BaseModel):
    """One fact shown to the approver; ``ok`` False is highlighted in red."""

    ok: bool
    text: str


class ApprovalOut(BaseModel):
    id: str
    created_at: str
    expires_at: str
    agent_id: str
    agent_tier: Tier
    session_id: str
    tool: str
    arguments: dict[str, Any]
    agent_reason: str | None
    policy_reason: str
    checks: list[Check]
    status: ApprovalStatus
    decided_by: str | None
    decided_at: str | None
    note: str | None
    result: Any = None
    # Audit entry written when the approval was decided (approved/denied/expired).
    audit_id: int | None = None


class ApproveRequest(BaseModel):
    decided_by: str = Field(default="dashboard", min_length=1, max_length=128)
    note: str | None = Field(default=None, max_length=2000)
    # Only a lower numeric "amount" is accepted.
    override_arguments: dict[str, Any] | None = None


class DenyRequest(BaseModel):
    decided_by: str = Field(default="dashboard", min_length=1, max_length=128)
    note: str | None = Field(default=None, max_length=2000)
