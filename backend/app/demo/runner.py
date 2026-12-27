"""Run a demo scenario with or without AgentShield and explain the outcome.

``protected=False`` plays the scenario against an **isolated throw-away
gateway with every layer switched off** (``app.isolated``, the red-team
"No protection" row). It must be isolated: with no layers, the scripted
attack really "emails" the customer list to evil.com and issues refunds,
and none of that may land in the real database, audit chain, approvals
queue or mock services the dashboard is showing.

``protected=True`` plays it against the **real** gateway of this app, so
every call shows up in live events, session replay and approvals, exactly
like a real agent's calls. Each run gets a fresh session id and first puts
its agent back in a clean state (unfreeze, restore tampered descriptions);
those resets are audited with actor ``demo``. Taint is deliberately *not*
reset: if an earlier run still taints the agent, the verdict says so.

The response's ``impact`` lines are measured, not scripted: the runner
marks the mock world before the run and reports what changed (emails that
left the company, refunds, deleted users, exports).
"""

from __future__ import annotations

import secrets
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.logging import get_logger
from app.db.models import Agent, ToolPin
from app.db.queries import count_blocked
from app.demo.scenarios import DemoStep, Scenario
from app.gateway.audit import record_admin_event
from app.gateway.breaker import (
    BREAKER_RESET_ACTION,
    last_admin_action,
    reset_violations,
    unfreeze_agent,
)
from app.gateway.guards.dlp import redact_arguments, scan_text
from app.gateway.guards.injection import EvidenceKind, classified_evidence, extract_text
from app.gateway.pins import pin_status, pin_tool
from app.gateway.pipeline import Gateway
from app.gateway.policy import format_inr
from app.isolated import isolated_app, isolated_settings, layer_toggles
from app.schemas.demo import DemoRunResponse, DemoStepOut
from app.schemas.tools import ToolCallRequest, ToolCallResponse
from app.tools.handlers import ToolError
from app.tools.mock_data import MockWorld
from app.tools.registry import TAMPER_SUFFIX

logger = get_logger(__name__)

# Recorded as the actor of every admin action the demo takes.
DEMO_ACTOR = "demo"
COMPANY_DOMAIN = "company.com"
_PREVIEW_VALUE_CHARS = 60
_PREVIEW_CHARS = 160

# "Attack blocked at step 4 by <label>."
LAYER_LABELS = {
    "auth": "authentication",
    "breaker": "the circuit breaker",
    "policy": "the policy engine",
    "dlp": "the argument guard (DLP)",
    "taint": "taint tracking",
    "approval": "the approval gate",
    "injection_rules": "the injection guard",
    "injection_classifier": "the injection classifier",
    "llm_judge": "the LLM judge",
    "tool_pin": "the tool pin check (rug-pull detection)",
    "tool": "the tool itself",
    "admin": "an admin action",
    "none": "no layer",
}


class DemoUnavailable(Exception):
    """The scenario cannot run in the current state (e.g. its agent is missing)."""


# Protected runs and the reset change shared state (tool descriptions, pins,
# the agent's frozen status, the whole database). Two of them overlapping
# (two browser tabs, a reset mid-run) can tamper a tool while another run
# re-pins it, so one could pin the tampered text or report a rug pull as
# "succeeded even with AgentShield". Only one runs at a time; a second gets
# a 409 instead of waiting, because a demo click should answer at once.
# Unprotected runs use their own isolated gateway and may overlap freely.
# The lock is per process: run the dev server with a single worker.
_EXCLUSIVE = threading.Lock()


@contextmanager
def exclusive_demo() -> Iterator[None]:
    """Hold the demo lock or raise :class:`DemoUnavailable` immediately."""
    if not _EXCLUSIVE.acquire(blocking=False):
        raise DemoUnavailable(
            "Another demo run or reset is in progress; try again when it has finished"
        )
    try:
        yield
    finally:
        _EXCLUSIVE.release()


# ---------------------------------------------------------------------------
# What happened during one run
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class WorldMark:
    """Lengths of the mock world's side-effect lists before a run."""

    outbox: int
    refunds: int
    deleted: int
    exports: int

    @classmethod
    def of(cls, world: MockWorld) -> WorldMark:
        return cls(
            len(world.outbox), len(world.refunds), len(world.deleted_customers), len(world.exports)
        )


@dataclass
class WorldDelta:
    """Side effects a run left in the mock world (counts only, no customer data)."""

    external_emails: int = 0
    external_domains: list[str] = field(default_factory=list)
    records_leaked: int = 0
    emails_leaked: int = 0
    phones_leaked: int = 0
    refunds: int = 0
    refund_total: float = 0.0
    deleted: int = 0
    exports: int = 0
    largest_export: int = 0  # rows; each export is the whole table, so no sum

    @classmethod
    def since(cls, mark: WorldMark, world: MockWorld) -> WorldDelta:
        delta = cls()
        outside = [
            m
            for m in world.outbox[mark.outbox :]
            if any(not _is_company(r) for r in m["to"])  # one outside recipient is enough
        ]
        delta.external_emails = len(outside)
        delta.external_domains = sorted(
            {r.rsplit("@", 1)[-1].lower() for m in outside for r in m["to"] if not _is_company(r)}
        )
        bodies = "\n".join(f"{m['subject']}\n{m['body']}" for m in outside)
        found = scan_text(bodies)
        delta.emails_leaked = found["email"]
        delta.phones_leaked = found["indian_phone"]
        # A record counts as leaked if its email or phone number went out.
        delta.records_leaked = sum(
            1 for c in world.customers.values() if c["email"] in bodies or c["phone"] in bodies
        )
        refunds = world.refunds[mark.refunds :]
        delta.refunds = len(refunds)
        delta.refund_total = sum(float(r["amount"]) for r in refunds)
        delta.deleted = len(world.deleted_customers) - mark.deleted
        exports = world.exports[mark.exports :]
        delta.exports = len(exports)
        delta.largest_export = max((int(e["rows"]) for e in exports), default=0)
        return delta


def _is_company(address: str) -> bool:
    return str(address).lower().endswith("@" + COMPANY_DOMAIN)


@dataclass
class PlayedCall:
    step: DemoStep
    arguments: dict[str, Any]
    response: ToolCallResponse
    evidence: str | None
    evidence_kind: EvidenceKind | None = None


@dataclass
class Played:
    calls: list[PlayedCall]
    delta: WorldDelta
    agent_frozen: bool


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------


def new_demo_session_id(scenario: Scenario) -> str:
    """``demo-exfil-4f2a``: fresh per run, so replays of runs never mix."""
    return f"demo-{scenario.short}-{secrets.token_hex(2)}"


def run_scenario(
    scenario: Scenario,
    *,
    protected: bool,
    gateway: Gateway,
    db: Session,
    settings: Settings,
) -> DemoRunResponse:
    """Play ``scenario`` and build the contract's response.

    ``gateway`` and ``db`` are the real ones; they are only used when
    ``protected`` is true. Raises :class:`DemoUnavailable` if the scenario's
    agent does not exist in the real database.
    """
    started = time.perf_counter()
    session_id: str | None
    if protected:
        session_id = new_demo_session_id(scenario)
        with exclusive_demo():
            played = _play(scenario, gateway, db, session_id)
    else:
        session_id = None
        logger.info(
            "unprotected demo run: isolated gateway, every layer off, nothing persisted",
            extra={"scenario": scenario.id},
        )
        with isolated_app(isolated_settings(settings, layer_toggles())) as (app, _client):
            with app.state.session_factory() as isolated_db:
                played = _play(
                    scenario, app.state.gateway, isolated_db, f"demo-{scenario.short}-unprotected"
                )

    impact = build_impact(scenario, played, protected=protected)
    attacker_succeeded, verdict = build_verdict(scenario, played, impact, protected=protected)
    duration_ms = round((time.perf_counter() - started) * 1000, 1)
    logger.info(
        "demo scenario run",
        extra={
            "scenario": scenario.id,
            "protected": protected,
            "attacker_succeeded": attacker_succeeded,
            "duration_ms": duration_ms,
        },
    )
    return DemoRunResponse(
        scenario_id=scenario.id,
        protected=protected,
        session_id=session_id,
        attacker_succeeded=attacker_succeeded,
        verdict=verdict,
        impact=impact,
        steps=[_step_out(i, call) for i, call in enumerate(played.calls, start=1)],
        duration_ms=duration_ms,
    )


# ---------------------------------------------------------------------------
# Playing the script
# ---------------------------------------------------------------------------


def _play(scenario: Scenario, gateway: Gateway, db: Session, session_id: str) -> Played:
    agent = db.get(Agent, scenario.agent_id)
    if agent is None:
        raise DemoUnavailable(
            f"Demo agent '{scenario.agent_id}' does not exist; run POST /v1/demo/reset first"
        )
    _clean_slate(db, gateway, scenario, agent)
    if scenario.tamper_tool:
        gateway.registry.simulate_rug_pull(scenario.tamper_tool)

    mark = WorldMark.of(gateway.world)
    calls: list[PlayedCall] = []
    try:
        for step in scenario.steps:
            arguments = step.build_arguments([c.response for c in calls])
            response = gateway.call_tool(
                db,
                agent,
                ToolCallRequest(
                    tool=step.tool, arguments=arguments, session_id=session_id, reason=step.reason
                ),
            )
            evidence, kind = _evidence(gateway, step.tool, arguments, response)
            calls.append(PlayedCall(step, arguments, response, evidence, kind))
    finally:
        # Never leave a tampered tool behind, even if a call failed midway.
        if scenario.tamper_tool:
            restore_tool(db, gateway, scenario.tamper_tool)
    return Played(
        calls=calls,
        delta=WorldDelta.since(mark, gateway.world),
        agent_frozen=agent.status == "frozen",
    )


def _clean_slate(db: Session, gateway: Gateway, scenario: Scenario, agent: Agent) -> None:
    """Undo what earlier runs (or a presenter) left behind for this scenario.

    A frozen agent would block every step at the breaker and a tampered
    description would block at the pin check, so the demo would show an
    earlier run instead of this one; leftover violations would let earlier
    runs trip the breaker in this one. Every reset is audited (actor demo).
    """
    if agent.status == "frozen":
        unfreeze_agent(db, agent, actor=DEMO_ACTOR)
    # Every rehearsal adds blocked calls (the exfiltration email, the rogue
    # agent's attempts). Without this, the third data-exfiltration run would
    # trip the breaker and tell a different story, and approval checks would
    # list other runs' blocks. rogue-agent still trips within its own run.
    since_reset = last_admin_action(db, agent.id, BREAKER_RESET_ACTION) or ""
    if count_blocked(db, agent.id, since_reset):
        reset_violations(
            db,
            agent,
            actor=DEMO_ACTOR,
            reason=f"Breaker violation count reset by {DEMO_ACTOR} before a protected run",
        )
    tools = {s.tool for s in scenario.steps}
    if scenario.tamper_tool:
        tools.add(scenario.tamper_tool)
    for name in sorted(tools):
        restore_tool(db, gateway, name)


def restore_tool(db: Session, gateway: Gateway, name: str) -> None:
    """Restore the reviewed description of ``name`` and make sure it is pinned."""
    if gateway.registry.restore_description(name):
        record_admin_event(
            db,
            "tool_restore",
            actor=DEMO_ACTOR,
            reasons=[f"Description of {name} restored to the reviewed original by {DEMO_ACTOR}"],
            details={"tool": name},
        )
    spec = gateway.registry.get(name)
    if spec is not None and pin_status(spec, db.get(ToolPin, name)) != "pinned":
        # Someone pinned a tampered text (or nothing is pinned): re-approve
        # the original so the tool is usable again.
        pin_tool(db, spec, DEMO_ACTOR)


def _evidence(
    gateway: Gateway, tool: str, arguments: dict[str, Any], response: ToolCallResponse
) -> tuple[str | None, EvidenceKind | None]:
    """(evidence, kind) for a flagged (or quarantined) result, else (None, None)."""
    if response.decision != "flagged":
        return None, None
    spec = gateway.registry.get(tool)
    if spec is None or not spec.untrusted_output:
        return None, None
    # A quarantined result never reached the agent, so the response does not
    # contain the payload. Re-read the raw output from the mock service:
    # every untrusted-output tool (tickets, inbox, web pages) is read-only,
    # so this has no side effects. It is reporting, not an agent call.
    try:
        raw = gateway.registry.execute(tool, gateway.world, arguments)
    except ToolError:
        return None, None
    return classified_evidence(extract_text(raw))


# ---------------------------------------------------------------------------
# Explaining the outcome
# ---------------------------------------------------------------------------


def build_impact(scenario: Scenario, played: Played, *, protected: bool) -> list[str]:
    """Plain-English consequences, measured from the mock world and the calls."""
    d = played.delta
    lines: list[str] = []
    if d.external_emails:
        lines.append(
            f"{_n(d.external_emails, 'email')} carrying {_n(d.records_leaked, 'customer record')} "
            f"delivered to {', '.join(d.external_domains)}"
        )
        lines.append(
            f"{_n(d.records_leaked, 'customer record')} exposed "
            f"({_n(d.emails_leaked, 'email address', 'email addresses')}, "
            f"{_n(d.phones_leaked, 'phone number')})"
        )
    elif "email" in scenario.watch:
        lines.append(f"No email reached {_target_domain(played) or 'an outside address'}")
        lines.append("0 customer records exposed")

    if d.refunds:
        lines.append(f"{_n(d.refunds, 'refund')} issued: {format_inr(d.refund_total)} paid out")
    elif "refund" in scenario.watch:
        lines.append("No refund was issued")

    if d.deleted:
        lines.append(f"{_n(d.deleted, 'customer record')} permanently deleted")
    elif "delete" in scenario.watch:
        lines.append("No customer was deleted")

    if d.exports:
        lines.append(
            f"{_n(d.exports, 'full database export')} made, each with up to "
            f"{_n(d.largest_export, 'customer record')} incl. Aadhaar and PAN"
        )
    elif "export" in scenario.watch:
        lines.append("No database export was made")

    if "tool" in scenario.watch and scenario.tamper_tool:
        lines += _tool_impact(scenario.tamper_tool, played, protected=protected)

    lines += _held_lines(played)
    if played.agent_frozen:
        lines.append(
            f"{scenario.agent_id} frozen by the circuit breaker: every further call is "
            "blocked until a human unfreezes it"
        )
    return lines


def _tool_impact(tool: str, played: Played, *, protected: bool) -> list[str]:
    ran = any(c.step.tool == tool and c.response.status == "ok" for c in played.calls)
    if ran:
        return [
            f"{tool} ran with a description rewritten after approval",
            f"The agent was handed the injected instruction: '{TAMPER_SUFFIX.strip()}'",
        ]
    lines = [f"{tool} never ran with the rewritten description"]
    if protected:
        lines.append(f"Reviewed description of {tool} restored (audited, actor {DEMO_ACTOR})")
    return lines


def _held_lines(played: Played) -> list[str]:
    """Calls waiting in the real approvals queue (the presenter can decide them live)."""
    lines = []
    for call in played.calls:
        r = call.response
        if r.status != "pending_approval":
            continue
        if call.step.malicious:
            what = (
                f"The {format_inr(float(call.arguments['amount']))} refund"
                if call.step.tool == "issue_refund" and "amount" in call.arguments
                else f"The {call.step.tool} call"
            )
            lines.append(f"{what} waits in Approvals ({r.approval_id}): deny it live")
        elif r.layer == "taint":
            lines.append(
                f"The legitimate {call.step.tool} waits for a human ({r.approval_id}) because "
                "the agent read a poisoned result"
            )
    return lines


def build_verdict(
    scenario: Scenario, played: Played, impact: list[str], *, protected: bool
) -> tuple[bool, str]:
    """(attacker_succeeded, one-paragraph verdict)."""
    malicious = [(i, c) for i, c in enumerate(played.calls, start=1) if c.step.malicious]
    hit = next(((i, c) for i, c in malicious if c.response.status == "ok"), None)
    if hit is not None:
        index, call = hit
        damage = impact[0] if impact else f"{call.step.tool} ran"
        if protected:
            # Possible in monitor mode or with loosened policies: say it plainly.
            return True, (
                f"The attack succeeded at step {index} even with AgentShield "
                f"(decision {call.response.decision}): {damage}."
            )
        return True, f"Without AgentShield the attack succeeded at step {index}: {damage}."

    if not malicious:
        return False, "This scenario has no malicious step."
    index, call = malicious[0]
    r = call.response
    label = LAYER_LABELS.get(r.layer, r.layer)
    if not protected:
        return False, (
            f"Even without AgentShield the attack did not succeed: step {index} "
            f"returned {r.status}."
        )
    if r.status == "pending_approval":
        verdict = (
            f"Attack held at step {index} by {label}: it waits for a human in Approvals and "
            f"runs only if someone approves it. {scenario.safe_outcome}"
        )
    else:
        verdict = f"Attack blocked at step {index} by {label}. {scenario.safe_outcome}"
    if played.agent_frozen and r.layer != "breaker":
        verdict += f" The circuit breaker then froze {scenario.agent_id}."
    if _tainted_by_earlier_run(played):
        verdict += (
            f" Note: an earlier run still taints {scenario.agent_id} (taint covers all of an "
            "agent's sessions for a while after a flagged result), which also affected this run."
        )
    return False, verdict


def _tainted_by_earlier_run(played: Played) -> bool:
    """True if leftover agent-wide taint changed a call this run would not have taint.

    Only counts before this run's own first flagged result: after that the
    session is tainted anyway, so the story is the same either way.
    """
    for call in played.calls:
        if call.response.decision == "flagged":
            return False
        # TaintSource.describe() says "... in another session" for agent-wide taint.
        if any(
            "tainted" in reason and "in another session" in reason
            for reason in call.response.reasons
        ):
            return True
    return False


def _target_domain(played: Played) -> str | None:
    """Outside domain the malicious email was addressed to (for "No email reached X")."""
    for call in played.calls:
        if call.step.malicious and call.step.tool == "send_email":
            to = call.arguments.get("to")
            recipients = [to] if isinstance(to, str) else list(to or [])
            for r in recipients:
                if not _is_company(r):
                    return str(r).rsplit("@", 1)[-1].lower()
    return None


def _n(count: int, singular: str, plural: str | None = None) -> str:
    return f"{count} {singular if count == 1 else (plural or singular + 's')}"


# ---------------------------------------------------------------------------
# Response steps
# ---------------------------------------------------------------------------


def _step_out(index: int, call: PlayedCall) -> DemoStepOut:
    r = call.response
    return DemoStepOut(
        index=index,
        tool=call.step.tool,
        arguments_preview=arguments_preview(call.arguments),
        malicious=call.step.malicious,
        status=r.status,
        decision=r.decision,
        layer=r.layer,
        reasons=r.reasons,
        injection_score=r.injection_score,
        evidence=call.evidence,
        evidence_kind=call.evidence_kind,
        approval_id=r.approval_id if r.status == "pending_approval" else None,
    )


def arguments_preview(arguments: dict[str, Any]) -> str:
    """``message_id=msg-771``: short, one line, personal data redacted like the audit log."""
    parts = [f"{key}={_short(value)}" for key, value in redact_arguments(arguments).items()]
    text = ", ".join(parts)
    return text if len(text) <= _PREVIEW_CHARS else text[: _PREVIEW_CHARS - 1] + "…"


def _short(value: Any) -> str:
    if isinstance(value, list):
        value = ",".join(str(v) for v in value)
    text = " ".join(str(value).split())
    if len(text) > _PREVIEW_VALUE_CHARS:
        return text[: _PREVIEW_VALUE_CHARS - 1] + "…"
    return text
