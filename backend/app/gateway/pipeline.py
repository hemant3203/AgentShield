"""The 8-step tool-call pipeline: the heart of the gateway.

``Gateway.call_tool`` runs one agent tool call through::

    1 Authenticate      (done by the route dependency, recorded here)
    2 Circuit breaker   frozen agent -> blocked
    3 Policy engine     default deny, limits, rate limit
    4 Argument guard    DLP on the outgoing arguments
    5 Approval gate     high-risk -> pending_approval
    6 Execute tool
    7 Result guard      spotlighting (+ injection scan)
    8 Audit             hash-chained record

Every step appends a :class:`Step` (fixed number and name, see the contract)
so the dashboard can replay *why* a call was allowed or blocked. The
``decision``/``layer`` of a call is the first layer that failed.

Enforcement modes: in ``monitor`` (shadow) mode would-be blocks are recorded
with reasons prefixed ``[monitor] would block: `` and the call proceeds, so a
new policy can be trialled on real traffic. A *frozen* agent is the one
exception: the kill switch is always enforced.

Layer toggles (``Settings.enable_*``) skip a layer entirely; its step is then
recorded with status ``skip``. The red-team ablation runner uses them.
"""

from __future__ import annotations

import secrets
import time
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.logging import get_logger
from app.db.models import Agent
from app.db.queries import count_calls_today, latest_policy_version
from app.gateway.audit import append_entry
from app.gateway.guards.dlp import check_arguments
from app.gateway.policy import PolicyEngine, load_policy
from app.gateway.spotlight import spotlight
from app.schemas.common import Step
from app.schemas.policy import Policy, SimulateResponse
from app.schemas.tools import ToolCallRequest, ToolCallResponse
from app.tools.handlers import ToolError
from app.tools.mock_data import MockWorld
from app.tools.registry import ToolRegistry, ToolSpec

logger = get_logger(__name__)

STEP_NAMES = {
    1: "Authenticate",
    2: "Circuit breaker",
    3: "Policy engine",
    4: "Argument guard",
    5: "Approval gate",
    6: "Execute tool",
    7: "Result guard",
    8: "Audit",
}

MONITOR_PREFIX = "[monitor] would block: "

# Decision -> the coarse status the agent acts on.
_STATUS = {
    "allowed": "ok",
    "flagged": "ok",
    "approved": "ok",
    "pending": "pending_approval",
}


def make_step(number: int, status: str, detail: str) -> Step:
    """Build a Step with the fixed name for its number."""
    return Step(step=number, name=STEP_NAMES[number], status=status, detail=detail)  # type: ignore[arg-type]


def status_for(decision: str) -> str:
    return _STATUS.get(decision, "blocked")


def new_session_id() -> str:
    """Short random session id, e.g. ``s-8f2c1d``."""
    return f"s-{secrets.token_hex(3)}"


@dataclass
class Verdict:
    """The outcome so far: which layer decided, and why."""

    decision: str = "allowed"
    layer: str = "none"
    reasons: list[str] = field(default_factory=list)
    owasp: str | None = None


@dataclass
class PreCheck:
    """Result of steps 2-5, shared by real calls and the policy simulator."""

    steps: list[Step]
    verdict: Verdict
    arguments: dict[str, Any]
    row_cap: int | None = None
    frozen: bool = False
    needs_approval: bool = False
    approval_reasons: list[str] = field(default_factory=list)


class Gateway:
    """Wires the pipeline layers together for one app instance."""

    def __init__(
        self,
        settings: Settings,
        registry: ToolRegistry,
        world: MockWorld,
        policy_engine: PolicyEngine | None = None,
    ) -> None:
        self.settings = settings
        self.registry = registry
        self.world = world
        self.policy_engine = policy_engine or PolicyEngine()

    # ------------------------------------------------------------------ helpers

    def active_policy(self, db: Session, agent_id: str) -> Policy:
        """The agent's newest policy, or an empty (deny-all) one if it has none."""
        row = latest_policy_version(db, agent_id)
        return load_policy(row.yaml) if row else Policy(agent=agent_id)

    # ------------------------------------------------------------ steps 2 to 5

    def _pre_execution(
        self,
        db: Session,
        agent: Agent,
        policy: Policy,
        tool: str,
        arguments: dict[str, Any],
        *,
        dry_run: bool,
    ) -> PreCheck:
        s = self.settings
        steps: list[Step] = []
        verdict = Verdict()

        # ---- 2. Circuit breaker ------------------------------------------------
        if s.enable_breaker and agent.status == "frozen":
            steps.append(make_step(2, "fail", f"open: agent frozen ({agent.frozen_reason or ''})"))
            verdict = Verdict("blocked", "breaker", ["Agent is frozen"], "LLM06")
            return PreCheck(steps, verdict, arguments, frozen=True)
        steps.append(
            make_step(2, "pass", "closed") if s.enable_breaker else make_step(2, "skip", "disabled")
        )

        # ---- 3. Policy engine --------------------------------------------------
        args = dict(arguments)
        row_cap: int | None = None
        needs_approval = False
        approval_reasons: list[str] = []
        if s.enable_policy:
            result = self.policy_engine.evaluate(
                agent.id,
                policy,
                tool,
                arguments,
                calls_today=count_calls_today(db, agent.id, tool),
                dry_run=dry_run,
            )
            if result.effect == "deny":
                steps.append(make_step(3, "fail", result.detail))
                verdict = Verdict("blocked", "policy", list(result.reasons), result.owasp)
            else:
                args = result.transformed_args
                row_cap = result.row_cap
                if result.effect == "approve":
                    needs_approval = True
                    approval_reasons = list(result.reasons)
                    steps.append(make_step(3, "warn", result.detail))
                else:
                    steps.append(make_step(3, "pass", result.detail))
        else:
            steps.append(make_step(3, "skip", "disabled"))

        # ---- 4. Argument guard (DLP) ------------------------------------------
        # Runs even when the policy already said no, so the replay shows every
        # reason (e.g. "wrong domain" AND "20 emails in the body"). The call's
        # layer stays the *first* failing one.
        if s.enable_dlp:
            dlp = check_arguments(self.registry.get(tool), arguments, policy.data)
            if dlp.ok:
                steps.append(make_step(4, "pass", dlp.detail))
            else:
                steps.append(make_step(4, "fail", dlp.detail))
                if verdict.decision == "blocked":
                    verdict.reasons.extend(dlp.reasons)
                else:
                    verdict = Verdict("blocked", "dlp", list(dlp.reasons), "LLM02")
        else:
            steps.append(make_step(4, "skip", "disabled"))

        # ---- 5. Approval gate ----------------------------------------------------
        if verdict.decision == "blocked":
            needs_approval = False
            steps.append(make_step(5, "skip", "skipped"))
        elif needs_approval:
            steps.append(make_step(5, "warn", "needs human approval"))
        else:
            steps.append(make_step(5, "skip", "not required"))

        return PreCheck(
            steps,
            verdict,
            args,
            row_cap=row_cap,
            needs_approval=needs_approval,
            approval_reasons=approval_reasons,
        )

    # -------------------------------------------------------------- public API

    def simulate(
        self, db: Session, agent: Agent, tool: str, arguments: dict[str, Any]
    ) -> SimulateResponse:
        """Dry run of steps 2-5. Nothing executes, nothing is audited."""
        pre = self._pre_execution(
            db, agent, self.active_policy(db, agent.id), tool, arguments, dry_run=True
        )
        v = pre.verdict
        decision = (
            "blocked" if v.decision == "blocked" else "pending" if pre.needs_approval else "allowed"
        )
        layer = (
            v.layer if decision == "blocked" else "approval" if decision == "pending" else "none"
        )
        return SimulateResponse(decision=decision, layer=layer, reasons=v.reasons, steps=pre.steps)  # type: ignore[arg-type]

    def call_tool(self, db: Session, agent: Agent, request: ToolCallRequest) -> ToolCallResponse:
        """Run one tool call through the full pipeline and audit it."""
        started = time.perf_counter()
        session_id = request.session_id or new_session_id()
        tool = request.tool
        steps = [make_step(1, "pass", f"{agent.id}, tier {agent.tier}")]
        policy = self.active_policy(db, agent.id)

        pre = self._pre_execution(db, agent, policy, tool, request.arguments, dry_run=False)
        steps += pre.steps
        verdict = pre.verdict

        if pre.needs_approval:
            # The human approval queue arrives in a later commit; until then a
            # call that needs approval is refused (fail closed, never auto-run).
            steps[-1] = make_step(5, "fail", "approval gate not available yet")
            verdict = Verdict("blocked", "approval", pre.approval_reasons, "LLM06")

        if (
            verdict.decision == "blocked"
            and not pre.frozen
            and self.settings.enforcement_mode == "monitor"
        ):
            verdict = self._monitor_override(verdict, steps)

        if verdict.decision == "blocked":
            steps += [make_step(6, "skip", "not run"), make_step(7, "skip", "not run")]
            return self._finish(db, agent, request, session_id, verdict, steps, started)

        # ---- 6. Execute tool -------------------------------------------------------
        spec = self.registry.get(tool)
        try:
            raw = self.registry.execute(tool, self.world, pre.arguments)
        except ToolError as exc:
            steps += [make_step(6, "fail", str(exc)), make_step(7, "skip", "not run")]
            verdict = Verdict("blocked", "tool", [f"Tool error: {exc}"])
            return self._finish(db, agent, request, session_id, verdict, steps, started)
        steps.append(make_step(6, "pass", self._execution_detail(raw, pre.row_cap, verdict)))

        # ---- 7. Result guard ---------------------------------------------------------
        result = self._result_guard(spec, raw, steps)
        return self._finish(db, agent, request, session_id, verdict, steps, started, result=result)

    # ------------------------------------------------------------------ internals

    @staticmethod
    def _monitor_override(verdict: Verdict, steps: list[Step]) -> Verdict:
        """Shadow mode: keep the evidence, let the call through."""
        for i, st in enumerate(steps):
            if st.status == "fail":
                steps[i] = st.model_copy(
                    update={"status": "warn", "detail": f"[monitor] {st.detail}"}
                )
        reasons = [MONITOR_PREFIX + r for r in verdict.reasons]
        logger.info("monitor mode: would-be block allowed", extra={"layer": verdict.layer})
        return Verdict("allowed", "none", reasons, verdict.owasp)

    @staticmethod
    def _execution_detail(raw: Any, row_cap: int | None, verdict: Verdict) -> str:
        if row_cap is not None and isinstance(raw, dict) and "total" in raw:
            note = f"Row cap applied: {raw.get('returned', 0)} of {raw['total']} rows returned"
            verdict.reasons.append(note)
            return f"executed · {note}"
        return "executed"

    def _result_guard(self, spec: ToolSpec | None, raw: Any, steps: list[Step]) -> Any:
        """Step 7: wrap untrusted output. Trusted output passes unchanged."""
        if spec is None or not spec.untrusted_output:
            steps.append(make_step(7, "skip", "trusted output"))
            return raw
        # Always spotlight untrusted output, even with the scanner disabled:
        # it costs nothing and tells the agent where outsider text begins.
        steps.append(make_step(7, "pass", "wrapped as untrusted data"))
        return spotlight(spec.name, raw)

    def _finish(
        self,
        db: Session,
        agent: Agent,
        request: ToolCallRequest,
        session_id: str,
        verdict: Verdict,
        steps: list[Step],
        started: float,
        *,
        result: Any = None,
        injection_score: float | None = None,
        approval_id: str | None = None,
    ) -> ToolCallResponse:
        """Step 8: audit the call and build the response."""
        latency_ms = (time.perf_counter() - started) * 1000
        entry = append_entry(
            db,
            tool=request.tool,
            decision=verdict.decision,
            layer=verdict.layer,
            session_id=session_id,
            agent_id=agent.id,
            # Audit what the agent asked for; transformed args are visible in steps.
            arguments=request.arguments,
            reasons=verdict.reasons,
            steps=steps,
            injection_score=injection_score,
            latency_ms=latency_ms,
            owasp=verdict.owasp,
            audit_step=True,
        )
        log = logger.warning if verdict.decision == "blocked" else logger.info
        log(
            "tool call %s",
            verdict.decision,
            extra={
                "agent_id": agent.id,
                "tool": request.tool,
                "decision": verdict.decision,
                "layer": verdict.layer,
                "session_id": session_id,
                "call_id": entry.id,
                "ms": round(latency_ms, 2),
            },
        )
        return ToolCallResponse(
            call_id=entry.id,
            session_id=session_id,
            decision=verdict.decision,  # type: ignore[arg-type]
            status=status_for(verdict.decision),  # type: ignore[arg-type]
            layer=verdict.layer,  # type: ignore[arg-type]
            reasons=verdict.reasons,
            result=result if verdict.decision != "blocked" else None,
            injection_score=injection_score,
            approval_id=approval_id,
            steps=[*steps, make_step(8, "pass", f"entry #{entry.id} written")],
        )
