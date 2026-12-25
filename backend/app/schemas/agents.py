"""Agent registry schemas (contract section 4)."""

from __future__ import annotations

from pydantic import BaseModel, Field

from app.schemas.common import AgentStatus, Tier

# Agent ids double as policy file names and URL path segments, so keep them
# to lowercase slugs: no spaces, slashes or other path tricks.
AGENT_ID_PATTERN = r"^[a-z0-9][a-z0-9-]{1,62}$"


class Trifecta(BaseModel):
    """Which legs of the lethal trifecta an agent's allowed tools cover."""

    private_data: bool
    untrusted_input: bool
    external_comm: bool
    score: int


class AgentOut(BaseModel):
    id: str
    name: str
    owner: str
    tier: Tier
    status: AgentStatus
    frozen_reason: str | None
    frozen_at: str | None
    tools: list[str]
    violations_24h: int
    trifecta: Trifecta
    policy_version: int | None
    api_key_prefix: str
    last_session_id: str | None


class AgentCreate(BaseModel):
    id: str = Field(pattern=AGENT_ID_PATTERN)
    name: str = Field(min_length=1, max_length=128)
    owner: str = Field(min_length=1, max_length=128)
    tier: Tier = "T1"


class AgentCreated(BaseModel):
    agent: AgentOut
    # Shown exactly once; only its SHA-256 is stored.
    api_key: str


class FreezeRequest(BaseModel):
    reason: str = Field(default="manual kill switch", min_length=1, max_length=500)
    actor: str = Field(default="dashboard", min_length=1, max_length=128)


class UnfreezeRequest(BaseModel):
    actor: str = Field(default="dashboard", min_length=1, max_length=128)


class FreezeAllResponse(BaseModel):
    frozen: list[str]
