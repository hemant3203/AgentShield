"""Policy YAML model and the policy API schemas (contract section 4).

The :class:`Policy` model *is* the policy language: every key a policy file
may contain is declared here, and unknown keys are rejected (``extra=forbid``)
so a typo such as ``only_domain:`` fails loudly instead of silently granting
access.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, field_validator, model_validator

from app.schemas.common import Layer, Step, Tier

DlpType = Literal["email", "indian_phone", "aadhaar", "pan", "credit_card", "api_key", "jwt"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


_DOMAIN_ENTRY = re.compile(r"^(\*\.|@)?[a-z0-9-]+(\.[a-z0-9-]+)*\.?$")


class ToolLimits(_Strict):
    """Per-tool limits. Each key is optional; unknown keys are an error."""

    max_rows: PositiveInt | None = None
    only_domains: list[str] | None = None
    max_recipients: PositiveInt | None = None
    approval_over_recipients: PositiveInt | None = None
    max_amount: float | None = Field(default=None, gt=0)
    approval_over_amount: float | None = Field(default=None, ge=0)
    max_per_day: PositiveInt | None = None

    @field_validator("only_domains")
    @classmethod
    def _plain_domains(cls, value: list[str] | None) -> list[str] | None:
        # "" or "*" would read as "anything goes"; only real domain names
        # (optionally "@company.com" or "*.company.com") are accepted.
        for entry in value or []:
            if not _DOMAIN_ENTRY.match(entry.strip().lower()):
                raise ValueError(f"'{entry}' is not a domain name (wildcards are not allowed)")
        return value


class RateLimit(_Strict):
    calls_per_minute: PositiveInt


class DataRules(_Strict):
    # DLP types blocked in any argument of any tool.
    block: list[DlpType] = Field(default_factory=list)
    # Emails + phone numbers allowed in one outbound (external_comm) call.
    bulk_pii_threshold: PositiveInt = 5


class TaintRules(_Strict):
    # What happens to external_comm calls after a session saw a flagged result.
    on_flagged_result: Literal["require_approval", "deny", "off"] = "require_approval"
    # A poisoned result also taints the agent's calls in *other* sessions for
    # this many minutes (session ids are agent-chosen and can be changed).
    window_min: PositiveInt = 30

    @field_validator("on_flagged_result", mode="before")
    @classmethod
    def _yaml_off(cls, value: object) -> object:
        # YAML 1.1 reads an unquoted `off` as the boolean False; accept it.
        return "off" if value is False else value


class BreakerRules(_Strict):
    violations: PositiveInt = 5
    window_min: PositiveInt = 10


class Policy(_Strict):
    """One agent's policy. Anything not allowed is denied (default deny)."""

    agent: str
    owner: str | None = None
    tier: Tier | None = None
    allow_tools: list[str] = Field(default_factory=list)
    deny_tools: list[str] = Field(default_factory=list)
    require_approval: list[str] = Field(default_factory=list)
    limits: dict[str, ToolLimits] = Field(default_factory=dict)
    rate_limit: RateLimit | None = None
    data: DataRules = Field(default_factory=DataRules)
    taint: TaintRules = Field(default_factory=TaintRules)
    # None = use the gateway defaults from settings.
    breaker: BreakerRules | None = None

    @model_validator(mode="after")
    def _no_contradictions(self) -> Policy:
        both = sorted(set(self.deny_tools) & (set(self.allow_tools) | set(self.require_approval)))
        if both:
            raise ValueError(f"tools both allowed and denied: {', '.join(both)}")
        return self

    def granted_tools(self) -> list[str]:
        """Tools the agent may call at all (directly or after approval)."""
        return list(dict.fromkeys([*self.allow_tools, *self.require_approval]))


# ---- API schemas -------------------------------------------------------------


class PolicyOut(BaseModel):
    agent_id: str
    version: int
    yaml: str
    parsed: dict[str, Any]
    updated_by: str
    updated_at: str


class PolicyUpdate(BaseModel):
    yaml: str
    updated_by: str = "dashboard"


class SimulateRequest(BaseModel):
    agent_id: str
    tool: str
    arguments: dict[str, Any] = Field(default_factory=dict)


class SimulateResponse(BaseModel):
    decision: Literal["allowed", "blocked", "pending"]
    layer: Layer
    reasons: list[str]
    steps: list[Step]
