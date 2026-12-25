"""Policy endpoints: read/update an agent's policy and dry-run a call.

Every update creates a new ``PolicyVersion`` (history is never overwritten),
so the dashboard can always show who changed what and when.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_gateway, get_registry
from app.api.routes.agents import load_agent
from app.core.logging import get_logger
from app.db.models import PolicyVersion
from app.db.queries import add_policy_version, latest_policy_version
from app.gateway.audit import record_admin_event
from app.gateway.pipeline import Gateway
from app.gateway.policy import PolicyError, load_policy, parse_policy
from app.schemas.policy import PolicyOut, PolicyUpdate, SimulateRequest, SimulateResponse
from app.tools.registry import ToolRegistry

logger = get_logger(__name__)

router = APIRouter(tags=["policy"])


def _policy_out(row: PolicyVersion) -> PolicyOut:
    return PolicyOut(
        agent_id=row.agent_id,
        version=row.version,
        yaml=row.yaml,
        parsed=load_policy(row.yaml).model_dump(mode="json"),
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )


def _active_row(db: Session, agent_id: str) -> PolicyVersion:
    row = latest_policy_version(db, agent_id)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"No policy for '{agent_id}'")
    return row


@router.get("/agents/{agent_id}/policy", response_model=PolicyOut)
def get_policy(agent_id: str, db: Session = Depends(get_db)) -> PolicyOut:
    load_agent(db, agent_id)
    return _policy_out(_active_row(db, agent_id))


@router.put("/agents/{agent_id}/policy", response_model=PolicyOut)
def update_policy(
    agent_id: str,
    body: PolicyUpdate,
    db: Session = Depends(get_db),
    registry: ToolRegistry = Depends(get_registry),
) -> PolicyOut:
    """Validate and save a new policy version. 422 with a readable message if invalid."""
    load_agent(db, agent_id)
    try:
        parse_policy(body.yaml, known_tools=registry.names(), expected_agent=agent_id)
    except PolicyError as exc:
        logger.info("policy update rejected", extra={"agent_id": agent_id, "error": str(exc)})
        # 422 written as a number: the constant was renamed across Starlette versions.
        raise HTTPException(422, detail=str(exc)) from exc
    row = add_policy_version(db, agent_id, body.yaml, body.updated_by)
    # The audit write commits the new version and its audit record together.
    record_admin_event(
        db,
        "policy_update",
        actor=body.updated_by,
        agent_id=agent_id,
        reasons=[f"Policy updated to version {row.version} by {body.updated_by}"],
        details={"version": row.version},
    )
    logger.info(
        "policy updated",
        extra={"agent_id": agent_id, "version": row.version, "by": body.updated_by},
    )
    return _policy_out(row)


@router.post("/policy/simulate", response_model=SimulateResponse)
def simulate(
    body: SimulateRequest,
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
) -> SimulateResponse:
    """Dry run of steps 2-5 through the real pipeline code: nothing executes,
    nothing is audited and the rate limit is not consumed."""
    agent = load_agent(db, body.agent_id)
    return gateway.simulate(db, agent, body.tool, body.arguments)
