"""Playground schemas (contract section 9, dev/test only).

The playground lets a non-technical audience send any tool call as any agent
and watch the 8 checkpoints decide, with a plain-English sentence for each.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel

from app.schemas.common import AgentStatus, Capability, StepStatus, Tier
from app.tools.registry import ParamType

# The gateway layers a presenter may switch off (Settings.enable_<key>).
# Authentication and audit are not in the list: they can never be switched off.
LayerKey = Literal["policy", "dlp", "injection", "taint", "approvals", "breaker", "tool_pins"]


# ---- GET /v1/playground/catalog -------------------------------------------------


class PlaygroundAgentOut(BaseModel):
    id: str
    name: str
    tier: Tier
    status: AgentStatus
    # Tools its active policy grants (directly or after approval), in policy order.
    allowed_tools: list[str]


class ToolParameterOut(BaseModel):
    name: str
    type: ParamType
    required: bool
    description: str


class PlaygroundToolOut(BaseModel):
    name: str
    description: str
    capabilities: list[Capability]
    parameters: list[ToolParameterOut]
    example_arguments: dict[str, Any]


class LayerOut(BaseModel):
    key: LayerKey
    label: str
    step: int
    plain: str


class CheckpointOut(BaseModel):
    step: int
    name: str
    plain: str


class CatalogResponse(BaseModel):
    agents: list[PlaygroundAgentOut]
    tools: list[PlaygroundToolOut]
    layers: list[LayerOut]
    checkpoints: list[CheckpointOut]


# ---- Explanations (part of POST /v1/playground/call) ----------------------------


class Explanation(BaseModel):
    """One checkpoint of one call, in plain English."""

    step: int
    status: StepStatus
    plain: str
