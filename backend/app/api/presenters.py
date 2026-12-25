"""Turn ORM rows into the response models of the API contract.

Route handlers stay thin: they load rows and call a presenter. Derived fields
(an agent's tools, trifecta score, violation count...) are computed here so
every endpoint that returns an ``Agent`` returns exactly the same thing.
"""

from __future__ import annotations

import yaml
from sqlalchemy.orm import Session

from app.core.clock import iso_minutes_ago
from app.db.models import Agent
from app.db.queries import count_blocked, last_session_id, latest_policy_version
from app.schemas.agents import AgentOut, Trifecta
from app.tools.registry import ToolRegistry, compute_trifecta


def _policy_tools(yaml_text: str) -> list[str]:
    """Tools an agent may call according to its policy YAML."""
    data = yaml.safe_load(yaml_text) or {}
    tools = list(data.get("allow_tools") or []) + list(data.get("require_approval") or [])
    return list(dict.fromkeys(tools))  # de-duplicate, keep order


def agent_out(db: Session, agent: Agent, registry: ToolRegistry) -> AgentOut:
    """Build the contract's ``Agent`` object, including derived fields."""
    policy = latest_policy_version(db, agent.id)
    tools = _policy_tools(policy.yaml) if policy else []
    return AgentOut(
        id=agent.id,
        name=agent.name,
        owner=agent.owner,
        tier=agent.tier,  # type: ignore[arg-type]
        status=agent.status,  # type: ignore[arg-type]
        frozen_reason=agent.frozen_reason,
        frozen_at=agent.frozen_at,
        tools=tools,
        violations_24h=count_blocked(db, agent.id, iso_minutes_ago(24 * 60)),
        trifecta=Trifecta(**compute_trifecta(tools, registry)),
        policy_version=policy.version if policy else None,
        api_key_prefix=agent.api_key_prefix,
        last_session_id=last_session_id(db, agent.id),
    )
