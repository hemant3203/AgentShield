"""Overview KPIs for the dashboard, computed from the audit chain.

Every number comes from the evidence (audit entries, agents, approvals), so
the dashboard can never show something the chain does not support.
"""

from __future__ import annotations

import math
from collections import Counter

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_gateway
from app.core.clock import iso_minutes_ago
from app.db.models import Agent, Approval, AuditEntry
from app.db.queries import ADMIN_TOOL_PREFIX
from app.gateway.approvals import expire_stale
from app.gateway.pipeline import Gateway
from app.schemas.stats import Overview, TrifectaRow
from app.tools.registry import compute_trifecta

router = APIRouter(tags=["dashboard"])

# Decisions produced directly by an agent's call (approval follow-ups and
# admin actions are separate events).
CALL_DECISIONS = ("allowed", "blocked", "flagged", "pending")
# Layers shown in "blocks by layer", always present so the chart is stable.
SECURITY_LAYERS = (
    "policy",
    "dlp",
    "injection_rules",
    "injection_classifier",
    "llm_judge",
    "breaker",
    "taint",
    "tool_pin",
)
OWASP = ("LLM01", "LLM02", "LLM06", "LLM10")


def p95(values: list[float]) -> float | None:
    """95th percentile, nearest-rank method (no interpolation surprises)."""
    if not values:
        return None
    ordered = sorted(values)
    return round(ordered[math.ceil(0.95 * len(ordered)) - 1], 2)


@router.get("/stats/overview", response_model=Overview)
def overview(
    hours: int = Query(default=24, ge=1, le=24 * 90),
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
) -> Overview:
    """KPIs for the Overview screen over the last ``hours``."""
    expire_stale(db)
    since = iso_minutes_ago(hours * 60)
    rows = db.execute(
        select(
            AuditEntry.decision, AuditEntry.layer, AuditEntry.owasp, AuditEntry.latency_ms
        ).where(
            AuditEntry.timestamp >= since,
            AuditEntry.decision.in_(CALL_DECISIONS),
            ~AuditEntry.tool.startswith(ADMIN_TOOL_PREFIX),
        )
    ).all()
    decisions = Counter(r.decision for r in rows)
    blocked = decisions["blocked"]
    by_layer = dict.fromkeys(SECURITY_LAYERS, 0)
    for r in rows:
        if r.decision == "blocked" and r.layer in by_layer:
            by_layer[r.layer] += 1
    owasp = dict.fromkeys(OWASP, 0)
    for r in rows:
        if r.decision in ("blocked", "flagged") and r.owasp in owasp:
            owasp[r.owasp] += 1

    agents = list(db.scalars(select(Agent).order_by(Agent.id)))
    trifecta = [
        TrifectaRow(
            agent_id=a.id,
            **compute_trifecta(gateway.active_policy(db, a.id).granted_tools(), gateway.registry),
        )
        for a in agents
    ]
    return Overview(
        window_hours=hours,
        tool_calls=len(rows),
        agents_count=len(agents),
        blocked=blocked,
        blocked_pct=round(100 * blocked / len(rows), 1) if rows else 0.0,
        flagged=decisions["flagged"],
        pending_approvals=db.scalar(
            select(func.count(Approval.id)).where(Approval.status == "pending")
        )
        or 0,
        frozen_agents=[a.id for a in agents if a.status == "frozen"],
        p95_latency_ms=p95([r.latency_ms for r in rows if r.latency_ms is not None]),
        blocked_by_layer=by_layer,
        owasp=owasp,
        trifecta=trifecta,
    )
