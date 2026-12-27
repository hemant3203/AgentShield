"""Playground schemas (contract section 9, dev/test only).

The playground lets a non-technical audience send any tool call as any agent
and watch the 8 checkpoints decide, with a plain-English sentence for each.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.common import (
    AgentStatus,
    Capability,
    Decision,
    Layer,
    Owasp,
    StepStatus,
    Tier,
)
from app.schemas.tools import SESSION_ID_PATTERN, ToolCallResponse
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
    # On in the real gateway's settings (AGENTSHIELD_ENABLE_*). A layer that is
    # off here is skipped on the real gateway whatever the playground switch says.
    enabled: bool


class CheckpointOut(BaseModel):
    step: int
    name: str
    plain: str


class CatalogResponse(BaseModel):
    agents: list[PlaygroundAgentOut]
    tools: list[PlaygroundToolOut]
    layers: list[LayerOut]
    checkpoints: list[CheckpointOut]


# ---- GET /v1/playground/presets ---------------------------------------------------


class PresetCallOut(BaseModel):
    agent_id: str
    tool: str
    arguments: dict[str, Any]
    note: str
    # The decision this call gets with all layers on (verified by the tests),
    # so the UI can compare exactly instead of parsing ``expected``.
    expected_decision: Decision


class PresetOut(BaseModel):
    id: str
    title: str
    category: str
    owasp: Owasp | None
    # One honest sentence about the real-world pattern (no invented statistics).
    real_world: str
    # The outcome with all layers on, in words.
    expected: str
    calls: list[PresetCallOut]


# ---- Explanations (part of POST /v1/playground/call) ----------------------------


class Explanation(BaseModel):
    """One checkpoint of one call, in plain English."""

    step: int
    status: StepStatus
    plain: str


# ---- POST /v1/playground/call -----------------------------------------------------


class PlaygroundCallRequest(BaseModel):
    agent_id: str = Field(min_length=1, max_length=64)
    tool: str = Field(min_length=1, max_length=128)
    # Checked against the tool's parameters by the runner (readable 422).
    arguments: dict[str, Any] = Field(default_factory=dict)
    # Reuse to chain calls (taint, breaker, approvals); generated if missing.
    session_id: str | None = Field(default=None, pattern=SESSION_ID_PATTERN)
    # Omitted keys are on. Any False -> an isolated throw-away gateway.
    layers: dict[LayerKey, bool] = Field(default_factory=dict)
    # True -> the isolated gateway even with every layer on, without the real
    # agents' frozen state: a repeatable rehearsal (preset runs use it).
    sandbox: bool = False


class PlaygroundCallResponse(ToolCallResponse):
    """The normal tool-call response plus the playground's explanations."""

    # None for isolated runs: their audit entry lives in a throw-away database.
    call_id: int | None  # type: ignore[assignment]
    isolated: bool
    disabled_layers: list[LayerKey]
    explanations: list[Explanation]
    summary: str
    # With layers off and the call not blocked: the layer that would have
    # stopped it (blocked, held for a person, or flagged) with all layers on.
    blocked_by_disabled_layer_would_be: Layer | None = None
    # The checkpoint (step number) of that layer: breaker 2, policy 3, dlp 4,
    # taint/approval 5, tool_pin 6, injection_* 7. None when the layer is None.
    would_be_step: int | None = None
    # What that layer would have done: "blocked", "held" (for a person) or
    # "flagged" (result guard). None when the layer is None. Said explicitly
    # because the layer alone does not tell (taint can hold or deny).
    would_be_outcome: Literal["blocked", "held", "flagged"] | None = None


class PlaygroundResetResponse(BaseModel):
    ok: bool
