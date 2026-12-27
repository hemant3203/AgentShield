"""What the playground form offers: agents, tools, switchable layers, checkpoints.

Everything is derived from the live system rather than written down twice:

* agents and their allowed tools come from the database and each agent's
  **active** policy, so an edit in the policy editor shows up here at once;
* tools, their parameters and example arguments come from the tool registry
  (``ToolSpec.parameters`` / ``example_arguments``), with the *current*
  description, so a simulated rug pull is visible here too;
* layers and checkpoints are fixed lists with one plain sentence each, worded
  for people who are not engineers ("rule book", not "policy").
"""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Agent
from app.gateway.pipeline import Gateway
from app.gateway.steps import STEP_NAMES
from app.schemas.playground import (
    CatalogResponse,
    CheckpointOut,
    LayerKey,
    LayerOut,
    PlaygroundAgentOut,
    PlaygroundToolOut,
    ToolParameterOut,
)
from app.schemas.policy import Policy
from app.tools.registry import ToolRegistry, ToolSpec


@dataclass(frozen=True)
class LayerInfo:
    """One switchable gateway layer."""

    key: LayerKey
    label: str
    step: int  # the checkpoint where its effect shows
    plain: str

    @property
    def setting(self) -> str:
        """Name of the Settings toggle, e.g. ``enable_dlp``."""
        return f"enable_{self.key}"


# In pipeline order. Keys are fixed by the contract.
LAYERS: tuple[LayerInfo, ...] = (
    LayerInfo(
        "breaker",
        "Circuit breaker",
        2,
        "Freezes an agent that keeps breaking the rules. A frozen agent is always "
        "stopped, even with this switched off.",
    ),
    LayerInfo(
        "policy",
        "Policy engine",
        3,
        "Checks the agent's rule book: which tools, which recipients, which amounts.",
    ),
    LayerInfo(
        "dlp",
        "Argument guard (DLP)",
        4,
        "Looks inside what the agent sends out for personal data (Aadhaar, PAN, "
        "card numbers), secret keys and hidden data leaks.",
    ),
    LayerInfo(
        "taint",
        "Taint tracking",
        5,
        "After an agent reads a poisoned email or web page, its outgoing messages "
        "need a person's OK (or are refused).",
    ),
    LayerInfo(
        "approvals",
        "Approval gate",
        5,
        "Risky actions, such as big refunds or mass emails, wait for a person to approve them.",
    ),
    LayerInfo(
        "tool_pins",
        "Tool pins (rug-pull check)",
        6,
        "Runs a tool only if its description is still the one a person approved.",
    ),
    LayerInfo(
        "injection",
        "Injection guard",
        7,
        "Checks text written by outsiders (emails, tickets, web pages) for hidden "
        "instructions before the agent reads it.",
    ),
)
LAYERS_BY_KEY: dict[str, LayerInfo] = {layer.key: layer for layer in LAYERS}

# One sentence per fixed pipeline step (numbers and names as in the contract).
CHECKPOINT_PLAIN: dict[int, str] = {
    1: "Is this a real, registered agent? Checks its API key.",
    2: "Is the agent frozen? An agent that keeps breaking rules is stopped automatically.",
    3: "Checks the agent's rule book: which tools, which recipients, which amounts.",
    4: "Looks inside what the agent is sending for personal data and secrets.",
    5: "Risky actions wait here for a person to approve them.",
    6: "Runs the tool, but only if its description is still the one a person approved.",
    7: "Checks text from outsiders (emails, web pages) for hidden instructions to the AI.",
    8: "Writes a tamper-proof record of the call and the decision.",
}


def allowed_tools(policy: Policy, registry: ToolRegistry) -> list[str]:
    """Tools the policy grants (directly or after approval) that actually exist."""
    return [name for name in policy.granted_tools() if registry.get(name) is not None]


def tool_out(spec: ToolSpec) -> PlaygroundToolOut:
    return PlaygroundToolOut(
        name=spec.name,
        description=spec.description,
        capabilities=sorted(spec.capabilities),
        parameters=[
            ToolParameterOut(
                name=p.name, type=p.type, required=p.required, description=p.description
            )
            for p in spec.parameters
        ],
        example_arguments=dict(spec.example_arguments),
    )


def build_catalog(db: Session, gateway: Gateway) -> CatalogResponse:
    """Everything the playground form needs, in one response."""
    agents = [
        PlaygroundAgentOut(
            id=agent.id,
            name=agent.name,
            tier=agent.tier,  # type: ignore[arg-type]
            status=agent.status,  # type: ignore[arg-type]
            allowed_tools=allowed_tools(gateway.active_policy(db, agent.id), gateway.registry),
        )
        for agent in db.scalars(select(Agent).order_by(Agent.created_at, Agent.id))
    ]
    return CatalogResponse(
        agents=agents,
        tools=[tool_out(spec) for spec in gateway.registry.all()],
        layers=[
            LayerOut(
                key=layer.key,
                label=layer.label,
                step=layer.step,
                plain=layer.plain,
                enabled=bool(getattr(gateway.settings, layer.setting)),
            )
            for layer in LAYERS
        ],
        checkpoints=[
            CheckpointOut(step=n, name=STEP_NAMES[n], plain=CHECKPOINT_PLAIN[n])
            for n in sorted(STEP_NAMES)
        ],
    )
