"""Playground endpoints (contract section 9), mounted only in dev/test.

Thin HTTP layer over ``app.playground``: the form's catalog, the real-life
presets, one call with optional layer toggles, and forgetting a sandbox
session. Calls act as an agent *without* its API key, so like the live demo
these must never be reachable in production (``app.main`` mounts them only
for ``dev``/``test``, behind the optional admin token).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_gateway
from app.core.logging import get_logger
from app.gateway.pipeline import Gateway
from app.playground.catalog import build_catalog
from app.playground.presets import preset_list
from app.playground.runner import PlaygroundError, run_call
from app.playground.sessions import PlaygroundSessions
from app.schemas.playground import (
    CatalogResponse,
    PlaygroundCallRequest,
    PlaygroundCallResponse,
    PlaygroundResetResponse,
    PresetOut,
)
from app.schemas.tools import SESSION_ID_PATTERN

logger = get_logger(__name__)

router = APIRouter(prefix="/playground", tags=["playground"])


def get_playground(request: Request) -> PlaygroundSessions:
    """The app's sandbox session store (created in ``app.main`` for dev/test)."""
    return request.app.state.playground


@router.get("/catalog", response_model=CatalogResponse)
def catalog(
    db: Session = Depends(get_db), gateway: Gateway = Depends(get_gateway)
) -> CatalogResponse:
    """Agents (with allowed tools), tools (with parameters), layers and checkpoints."""
    return build_catalog(db, gateway)


@router.get("/presets", response_model=list[PresetOut])
def presets() -> list[PresetOut]:
    """Real-life cases, in presentation order."""
    return preset_list()


@router.post("/call", response_model=PlaygroundCallResponse)
def call(
    body: PlaygroundCallRequest,
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
    sessions: PlaygroundSessions = Depends(get_playground),
) -> PlaygroundCallResponse:
    """Send one call as ``agent_id``: real gateway if all layers are on, else a sandbox.

    Always 200 for a call that ran (even if blocked): the decision is data.
    404 for an unknown agent or tool, 422 for invalid arguments.
    """
    try:
        return run_call(body, db=db, gateway=gateway, sessions=sessions)
    except PlaygroundError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/reset", response_model=PlaygroundResetResponse)
def reset_session(
    # Same character set as call session ids: the id is written to the log.
    session_id: str = Path(pattern=SESSION_ID_PATTERN),
    sessions: PlaygroundSessions = Depends(get_playground),
) -> PlaygroundResetResponse:
    """Forget a sandbox session (body ``{}`` is accepted and ignored).

    A no-op for real-gateway history, which is the audit log and stays.
    """
    existed = sessions.reset(session_id)
    logger.info("playground session reset", extra={"session_id": session_id, "existed": existed})
    return PlaygroundResetResponse(ok=True)
