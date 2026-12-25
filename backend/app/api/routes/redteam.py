"""Red-team endpoints: read the latest ablation report or run a new one.

``POST /v1/redteam/run`` runs the whole suite synchronously (roughly 15-30 s)
in isolated in-memory gateways; it never touches this gateway's data.
"""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import get_settings_dep
from app.core.config import Settings
from app.core.logging import get_logger
from app.schemas.redteam import RedTeamReport

logger = get_logger(__name__)

router = APIRouter(prefix="/redteam", tags=["redteam"])


@router.get("/report", response_model=RedTeamReport)
def latest_report(settings: Settings = Depends(get_settings_dep)) -> RedTeamReport:
    from redteam import runner  # lazy: the runner itself imports app.main

    path = settings.redteam_reports_dir / runner.REPORT_NAME
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="No red-team report yet")
    return RedTeamReport.model_validate(json.loads(path.read_text(encoding="utf-8")))


@router.post("/run", response_model=RedTeamReport)
def run(settings: Settings = Depends(get_settings_dep)) -> RedTeamReport:
    from redteam import runner  # lazy: the runner itself imports app.main

    logger.info("red-team run requested")
    report = runner.run_suite(settings)
    path = runner.write_report(report, settings.redteam_reports_dir)
    logger.info("red-team report written", extra={"path": str(path)})
    return RedTeamReport.model_validate(report)
