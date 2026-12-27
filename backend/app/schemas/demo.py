"""Live demo schemas (contract section 8, dev/test only)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import CallStatus, Decision, Layer, Owasp

# Largest text the "try your own attack" scanner accepts (422 above).
SCAN_MAX_CHARS = 20_000


class DemoScenarioOut(BaseModel):
    """One scripted attack, as listed by ``GET /v1/demo/scenarios``."""

    id: str
    title: str
    agent_id: str
    story: str
    attack: str
    owasp: Owasp | None
    steps: int


class DemoRunRequest(BaseModel):
    # True: the real gateway. False: an isolated gateway with every layer off.
    protected: bool = True


class DemoStepOut(BaseModel):
    """One scripted tool call and what the gateway did with it."""

    index: int
    tool: str
    arguments_preview: str
    malicious: bool
    status: CallStatus
    decision: Decision
    layer: Layer
    reasons: list[str]
    injection_score: float | None = None
    # Hidden or suspicious text found in a flagged result (plain text, <= 300 chars).
    evidence: str | None = None
    # "hidden": text a human reader would not see; "suspicious": a visible line.
    evidence_kind: Literal["hidden", "suspicious"] | None = None
    # Set while the step waits for a human, so the dashboard can link to it.
    approval_id: str | None = None


class DemoRunResponse(BaseModel):
    scenario_id: str
    protected: bool
    # None for unprotected runs: nothing was recorded anywhere to look up.
    session_id: str | None
    attacker_succeeded: bool
    verdict: str
    impact: list[str]
    steps: list[DemoStepOut]
    duration_ms: float


class ScanRequest(BaseModel):
    text: str = Field(max_length=SCAN_MAX_CHARS)


class ScanThresholds(BaseModel):
    """The gateway's real injection thresholds (for the dashboard's score meter)."""

    flag: float
    quarantine: float


class InjectionScanOut(BaseModel):
    score: float
    flagged: bool
    quarantined: bool
    signals: list[str]
    revealed: list[str]
    thresholds: ScanThresholds


class DlpScanOut(BaseModel):
    # Counts per DLP type; the matched values are never returned.
    findings: dict[str, int]
    blocked_types: list[str]


class ScanResponse(BaseModel):
    injection: InjectionScanOut
    dlp: DlpScanOut


class DemoResetResponse(BaseModel):
    ok: bool
    agents: int
