"""Live demo endpoints (contract section 8), mounted only in dev/test.

Thin HTTP layer over ``app.demo``: list the scripted attacks, run one with
or without AgentShield, scan arbitrary text, reset the demo state. Like the
rug-pull simulator these exist for presentations and must never be
reachable in production (``app.main`` mounts them only for ``dev``/``test``
and behind the optional admin token).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_gateway, get_settings_dep
from app.core.config import Settings
from app.core.logging import get_logger
from app.demo.reset import reset_demo
from app.demo.runner import DemoUnavailable, run_scenario
from app.demo.scan import scan_demo_text
from app.demo.scenarios import SCENARIOS, get_scenario
from app.gateway.pipeline import Gateway
from app.schemas.demo import (
    DemoResetResponse,
    DemoRunRequest,
    DemoRunResponse,
    DemoScenarioOut,
    ScanRequest,
    ScanResponse,
)

logger = get_logger(__name__)

router = APIRouter(prefix="/demo", tags=["demo"])


@router.get("/scenarios", response_model=list[DemoScenarioOut])
def list_scenarios() -> list[DemoScenarioOut]:
    """The scripted attacks, in presentation order."""
    return [
        DemoScenarioOut(
            id=s.id,
            title=s.title,
            agent_id=s.agent_id,
            story=s.story,
            attack=s.attack,
            owasp=s.owasp,  # type: ignore[arg-type]
            steps=len(s.steps),
        )
        for s in SCENARIOS
    ]


@router.post("/scenarios/{scenario_id}/run", response_model=DemoRunResponse)
def run(
    scenario_id: str,
    body: DemoRunRequest,
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
    settings: Settings = Depends(get_settings_dep),
) -> DemoRunResponse:
    """Run one scenario; ``protected: false`` uses an isolated, unprotected gateway."""
    scenario = get_scenario(scenario_id)
    if scenario is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"Unknown scenario '{scenario_id}'")
    try:
        return run_scenario(
            scenario, protected=body.protected, gateway=gateway, db=db, settings=settings
        )
    except DemoUnavailable as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/scan", response_model=ScanResponse)
def scan(
    body: ScanRequest, db: Session = Depends(get_db), gateway: Gateway = Depends(get_gateway)
) -> ScanResponse:
    """Run the injection guard and DLP detectors on ``text`` (no tool is called)."""
    return scan_demo_text(body.text, gateway=gateway, db=db)


@router.post("/reset", response_model=DemoResetResponse)
def reset(
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
    settings: Settings = Depends(get_settings_dep),
) -> DemoResetResponse:
    """Wipe and re-seed everything the demo touches (body ``{}`` is accepted and ignored)."""
    try:
        agents = reset_demo(db, gateway=gateway, policies_dir=settings.policies_dir)
    except DemoUnavailable as exc:  # a protected run is in progress
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return DemoResetResponse(ok=True, agents=agents)
