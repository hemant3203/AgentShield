"""Agent registry endpoints (dashboard "Agents & policies" screen)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_gateway, get_registry
from app.api.presenters import agent_out
from app.core.clock import now_iso
from app.core.logging import get_logger
from app.core.security import display_prefix, generate_api_key, hash_api_key
from app.db.models import Agent
from app.db.queries import add_policy_version
from app.gateway.audit import record_admin_event
from app.gateway.breaker import freeze_agent, unfreeze_agent
from app.gateway.pipeline import Gateway
from app.schemas.agents import (
    AgentCreate,
    AgentCreated,
    AgentOut,
    FreezeAllResponse,
    FreezeRequest,
    UnfreezeRequest,
)
from app.seed import default_policy_yaml
from app.tools.registry import ToolRegistry

logger = get_logger(__name__)

router = APIRouter(prefix="/agents", tags=["agents"])


def load_agent(db: Session, agent_id: str) -> Agent:
    """Fetch an agent or raise 404."""
    agent = db.get(Agent, agent_id)
    if agent is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"Agent '{agent_id}' not found")
    return agent


@router.get("", response_model=list[AgentOut])
def list_agents(
    db: Session = Depends(get_db), registry: ToolRegistry = Depends(get_registry)
) -> list[AgentOut]:
    """All registered agents with their derived risk information."""
    agents = db.scalars(select(Agent).order_by(Agent.created_at, Agent.id))
    return [agent_out(db, a, registry) for a in agents]


@router.post("/freeze-all", response_model=FreezeAllResponse)
def freeze_all(
    body: FreezeRequest,
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
) -> FreezeAllResponse:
    """Emergency stop: freeze every agent. Each freeze is audited."""
    for agent in list(db.scalars(select(Agent).where(Agent.status != "frozen"))):
        freeze_agent(db, agent, reason=body.reason, actor=body.actor, notifier=gateway.notifier)
    frozen = sorted(db.scalars(select(Agent.id).where(Agent.status == "frozen")))
    logger.warning("freeze-all executed", extra={"actor": body.actor, "frozen": len(frozen)})
    return FreezeAllResponse(frozen=frozen)


@router.get("/{agent_id}", response_model=AgentOut)
def get_agent(
    agent_id: str, db: Session = Depends(get_db), registry: ToolRegistry = Depends(get_registry)
) -> AgentOut:
    return agent_out(db, load_agent(db, agent_id), registry)


@router.post("", response_model=AgentCreated, status_code=status.HTTP_201_CREATED)
def register_agent(
    body: AgentCreate,
    db: Session = Depends(get_db),
    registry: ToolRegistry = Depends(get_registry),
) -> AgentCreated:
    """Register an agent. The API key is returned once and never stored in clear."""
    if db.get(Agent, body.id) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=f"Agent '{body.id}' already exists")
    api_key = generate_api_key()
    agent = Agent(
        id=body.id,
        name=body.name,
        owner=body.owner,
        tier=body.tier,
        api_key_hash=hash_api_key(api_key),
        api_key_prefix=display_prefix(api_key),
        created_at=now_iso(),
    )
    db.add(agent)
    db.flush()
    # New agents start with a deny-all policy: zero trust until someone
    # explicitly grants tools.
    add_policy_version(
        db, agent.id, default_policy_yaml(agent.id, agent.owner, agent.tier), "system"
    )
    # Registering an agent creates a credential: keep it in the audit trail.
    # The audit write also commits the agent and its policy atomically.
    record_admin_event(
        db,
        "agent_register",
        actor="dashboard",
        agent_id=agent.id,
        reasons=[f"Agent {agent.id} registered (tier {agent.tier}, owner {agent.owner})"],
        details={"tier": agent.tier, "owner": agent.owner, "api_key_prefix": agent.api_key_prefix},
    )
    logger.info("agent registered", extra={"agent_id": agent.id, "tier": agent.tier})
    return AgentCreated(agent=agent_out(db, agent, registry), api_key=api_key)


@router.post("/{agent_id}/freeze", response_model=AgentOut)
def freeze(
    agent_id: str,
    body: FreezeRequest,
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
) -> AgentOut:
    """Kill switch for one agent: every call is blocked until unfrozen."""
    agent = freeze_agent(
        db,
        load_agent(db, agent_id),
        reason=body.reason,
        actor=body.actor,
        notifier=gateway.notifier,
    )
    return agent_out(db, agent, gateway.registry)


@router.post("/{agent_id}/unfreeze", response_model=AgentOut)
def unfreeze(
    agent_id: str,
    body: UnfreezeRequest,
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
) -> AgentOut:
    agent = unfreeze_agent(db, load_agent(db, agent_id), actor=body.actor)
    return agent_out(db, agent, gateway.registry)
