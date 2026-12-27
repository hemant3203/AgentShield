"""Try your own attack: run the gateway's guards on any text.

A judge types or pastes a suspicious email and sees what the gateway would
make of it, without calling a tool: the same injection guard instance the
pipeline uses at step 7 (so an optional classifier is included) and the same
DLP detectors as step 4. The flag and quarantine thresholds are returned
too, so a score meter in the dashboard matches the server's real settings.

The result never contains matched personal data: DLP reports counts per
type only, exactly like the argument guard's own logs. The ``revealed``
strings are the hidden parts of the text the caller sent in, so showing
them back leaks nothing new.
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.gateway.guards.dlp import scan_text
from app.gateway.guards.injection import reveal_hidden_text
from app.gateway.pipeline import Gateway
from app.schemas.demo import DlpScanOut, InjectionScanOut, ScanResponse, ScanThresholds

logger = get_logger(__name__)

# Whose policy decides "blocked_types": the agent of the main demo story.
REFERENCE_AGENT = "support-bot"


def scan_demo_text(text: str, *, gateway: Gateway, db: Session) -> ScanResponse:
    """Injection score/signals/hidden text and DLP counts for ``text``."""
    settings = gateway.settings
    result = gateway.injection_guard.scan(text)
    findings = {dlp_type: count for dlp_type, count in sorted(scan_text(text).items()) if count}
    # If support-bot is missing (deleted, not seeded) its empty default
    # policy blocks nothing, which is the honest answer.
    blocked_by_policy = gateway.active_policy(db, REFERENCE_AGENT).data.block
    blocked = [t for t in blocked_by_policy if t in findings]

    response = ScanResponse(
        injection=InjectionScanOut(
            score=result.score,
            flagged=result.score >= settings.injection_flag_threshold,
            quarantined=result.score >= settings.injection_quarantine_threshold,
            signals=result.matched,
            revealed=reveal_hidden_text(text),
            thresholds=ScanThresholds(
                flag=settings.injection_flag_threshold,
                quarantine=settings.injection_quarantine_threshold,
            ),
        ),
        dlp=DlpScanOut(findings=findings, blocked_types=blocked),
    )
    logger.info(
        "demo scan",
        extra={
            "chars": len(text),
            "score": result.score,
            "flagged": response.injection.flagged,
            "dlp_types": sorted(findings),  # types only, never values
        },
    )
    return response
