"""Tool endpoints.

``agent_router`` holds the endpoints AI agents call (authenticated with their
API key, never with the dashboard admin token).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_gateway
from app.db.models import Agent
from app.gateway.auth import get_current_agent
from app.gateway.pipeline import Gateway
from app.schemas.tools import ToolCallRequest, ToolCallResponse

agent_router = APIRouter(prefix="/tools", tags=["agent"])


@agent_router.post("/call", response_model=ToolCallResponse)
def call_tool(
    body: ToolCallRequest,
    agent: Agent = Depends(get_current_agent),
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
) -> ToolCallResponse:
    """Run a tool call through the 8-step pipeline.

    Always 200 once authenticated: the decision (allowed, blocked, pending...)
    is in the body, so agents handle "no" as data rather than as an error.
    """
    return gateway.call_tool(db, agent, body)
