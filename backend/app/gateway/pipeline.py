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

import json
import secrets
import time
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.logging import get_logger
from app.db.models import Agent, Approval, AuditEntry
from app.db.queries import count_calls_today, latest_policy_version
from app.gateway.approvals import create_approval
from app.gateway.audit import append_entry
from app.gateway.breaker import breaker_limits, count_violations, trip_if_needed
from app.gateway.guards.dlp import check_arguments
from app.gateway.guards.injection import (
    InjectionGuard,
    build_classifier,
    extract_text,
    quarantine_notice,
)
from app.gateway.notifier import Notifier
from app.gateway.pins import check_pin
from app.gateway.policy import PolicyEngine, load_policy
from app.gateway.spotlight import spotlight
from app.gateway.steps import make_step
from app.gateway.taint import find_taint, taint_effect
from app.schemas.common import Step
from app.schemas.policy import Policy, SimulateResponse
from app.schemas.tools import ToolCallRequest, ToolCallResponse
from app.tools.handlers import ToolError
from app.tools.mock_data import MockWorld
from app.tools.registry import ToolRegistry, ToolSpec

logger = get_logger(__name__)

MONITOR_PREFIX = "[monitor] would block: "
MONITOR_APPROVAL_PREFIX = "[monitor] would require approval: "

# Decision -> the coarse status the agent acts on.
_STATUS = {
    "allowed": "ok",
    "flagged": "ok",
    "approved": "ok",
    "pending": "pending_approval",
}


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
    # "approval" when the policy asked for a human, "taint" when taint did.
    approval_layer: str = "approval"


class Gateway:
    """Wires the pipeline layers together for one app instance."""

    def __init__(
        self,
        settings: Settings,
        registry: ToolRegistry,
        world: MockWorld,
        policy_engine: PolicyEngine | None = None,
        notifier: Notifier | None = None,
        injection_guard: InjectionGuard | None = None,
    ) -> None:
        self.settings = settings
        self.registry = registry
        self.world = world
        self.policy_engine = policy_engine or PolicyEngine()
        self.notifier = notifier or Notifier(settings.slack_webhook_url)
        self.injection_guard = injection_guard or InjectionGuard(
            build_classifier(settings.injection_model)
        )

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
        session_id: str | None = None,
        check_taint: bool | None = None,
    ) -> PreCheck:
        """Steps 2-5 (shared by real calls and the simulator).

        ``check_taint`` defaults to ``not dry_run``: the policy simulator has
        no call history, so it skips taint. The playground's "what would all
        layers have done?" check is a dry run *with* a session history, so it
        asks for taint explicitly (taint only reads the audit log).
        """
        if check_taint is None:
            check_taint = not dry_run
        pre = PreCheck(steps=[], verdict=Verdict(), arguments=dict(arguments))
        if self._breaker_step(db, agent, policy, pre):
            # Frozen: nothing else is evaluated, but the replay still shows
            # every step so the timeline never has gaps.
            pre.steps += [
                make_step(3, "skip", "not evaluated (agent frozen)"),
                make_step(4, "skip", "not evaluated (agent frozen)"),
                make_step(5, "skip", "skipped"),
            ]
            return pre
        self._policy_step(db, agent, policy, tool, arguments, pre, dry_run=dry_run)
        self._dlp_step(policy, tool, arguments, pre)
        taint_detail = ""
        if check_taint:
            taint_detail = self._taint_check(db, agent, policy, tool, pre, session_id)
        self._approval_step(pre, taint_detail)
        return pre

    def _breaker_step(self, db: Session, agent: Agent, policy: Policy, pre: PreCheck) -> bool:
        """Step 2. Returns True when the agent is frozen (call blocked)."""
        # A frozen agent is always blocked, even with auto-tripping disabled:
        # the manual kill switch must never be a toggle away from useless.
        if agent.status == "frozen":
            pre.steps.append(
                make_step(
                    2, "fail", f"open: agent frozen ({agent.frozen_reason or 'no reason given'})"
                )
            )
            reason = (
                f"Agent is frozen: {agent.frozen_reason}"
                if agent.frozen_reason
                else "Agent is frozen"
            )
            pre.verdict = Verdict("blocked", "breaker", [reason], "LLM06")
            pre.frozen = True
            return True
        if self.settings.enable_breaker:
            limit, window = breaker_limits(policy, self.settings)
            count = count_violations(db, agent.id, window)
            pre.steps.append(make_step(2, "pass", f"closed ({count}/{limit})"))
        else:
            pre.steps.append(make_step(2, "skip", "disabled"))
        return False

    def _policy_step(
        self,
        db: Session,
        agent: Agent,
        policy: Policy,
        tool: str,
        arguments: dict[str, Any],
        pre: PreCheck,
        *,
        dry_run: bool,
    ) -> None:
        """Step 3: default deny, limits, rate limit; may transform arguments."""
        if not self.settings.enable_policy:
            pre.steps.append(make_step(3, "skip", "disabled"))
            return
        result = self.policy_engine.evaluate(
            agent.id,
            policy,
            tool,
            arguments,
            calls_today=count_calls_today(db, agent.id, tool),
            dry_run=dry_run,
        )
        if result.effect == "deny":
            pre.steps.append(make_step(3, "fail", result.detail))
            pre.verdict = Verdict("blocked", "policy", list(result.reasons), result.owasp)
            return
        pre.arguments = result.transformed_args
        pre.row_cap = result.row_cap
        if result.effect == "approve":
            pre.needs_approval = True
            pre.approval_reasons = list(result.reasons)
            pre.steps.append(make_step(3, "warn", result.detail))
        else:
            pre.steps.append(make_step(3, "pass", result.detail))

    def _dlp_step(
        self, policy: Policy, tool: str, arguments: dict[str, Any], pre: PreCheck
    ) -> None:
        """Step 4: DLP on the arguments the agent sent.

        Runs even when the policy already said no, so the replay shows every
        reason (e.g. "wrong domain" AND "20 emails in the body"). The call's
        layer stays the *first* failing one.
        """
        if not self.settings.enable_dlp:
            pre.steps.append(make_step(4, "skip", "disabled"))
            return
        dlp = check_arguments(self.registry.get(tool), arguments, policy.data)
        if dlp.ok:
            pre.steps.append(make_step(4, "pass", dlp.detail))
            return
        pre.steps.append(make_step(4, "fail", dlp.detail))
        if pre.verdict.decision == "blocked":
            pre.verdict.reasons.extend(dlp.reasons)
        else:
            pre.verdict = Verdict("blocked", "dlp", list(dlp.reasons), "LLM02")

    def _taint_check(
        self,
        db: Session,
        agent: Agent,
        policy: Policy,
        tool: str,
        pre: PreCheck,
        session_id: str | None,
    ) -> str:
        """Taint (shown at step 5). Returns the step detail, "" if not tainted."""
        if not self.settings.enable_taint or pre.verdict.decision == "blocked":
            return ""
        source = find_taint(
            db,
            agent_id=agent.id,
            session_id=session_id,
            threshold=self.settings.injection_flag_threshold,
            window_min=policy.taint.window_min,
        )
        effect, reason = taint_effect(self.registry.get(tool), policy, source)
        if source is None or effect == "none":
            return ""
        if effect == "deny":
            pre.verdict = Verdict("blocked", "taint", [reason], "LLM01")
        else:
            pre.needs_approval = True
            pre.approval_layer = "taint"
            pre.approval_reasons.append(reason)
        scope = "session" if source.same_session else "agent"
        return f"{scope} tainted by {source.describe()}"

    @staticmethod
    def _approval_step(pre: PreCheck, taint_detail: str) -> None:
        """Step 5 as evaluated before execution (holding happens in call_tool)."""
        if pre.verdict.decision == "blocked":
            pre.needs_approval = False
            if pre.verdict.layer == "taint":
                pre.steps.append(make_step(5, "fail", f"{taint_detail} → denied"))
            else:
                pre.steps.append(make_step(5, "skip", "skipped"))
        elif pre.needs_approval:
            prefix = f"{taint_detail} → " if taint_detail else ""
            pre.steps.append(make_step(5, "warn", prefix + "needs human approval"))
        else:
            pre.steps.append(make_step(5, "skip", "not required"))

    # -------------------------------------------------------------- public API

    def simulate(
        self, db: Session, agent: Agent, tool: str, arguments: dict[str, Any]
    ) -> SimulateResponse:
        """Dry run of steps 2-5. Nothing executes, nothing is audited.

        Taint is not simulated: it depends on the agent's recent call history,
        which a dry run deliberately ignores.
        """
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

    def precheck(
        self, db: Session, agent: Agent, tool: str, arguments: dict[str, Any], *, session_id: str
    ) -> PreCheck:
        """Dry run of steps 2-5 *with* taint for ``session_id``; nothing runs or is recorded.

        Unlike :meth:`simulate` it looks at the session's history (taint),
        which the playground needs to tell what all layers would have done
        to a call made with some of them switched off.
        """
        return self._pre_execution(
            db,
            agent,
            self.active_policy(db, agent.id),
            tool,
            arguments,
            dry_run=True,
            session_id=session_id,
            check_taint=True,
        )

    def call_tool(
        self,
        db: Session,
        agent: Agent,
        request: ToolCallRequest,
        *,
        auth_detail: str | None = None,
    ) -> ToolCallResponse:
        """Run one tool call through the full pipeline and audit it.

        ``auth_detail`` replaces the step-1 detail when the caller did not
        authenticate with an API key (the dev-only playground acting on an
        agent's behalf), so the audit log says so instead of implying a key.
        """
        started = time.perf_counter()
        session_id = request.session_id or new_session_id()
        tool = request.tool
        steps = [make_step(1, "pass", auth_detail or f"{agent.id}, tier {agent.tier}")]
        policy = self.active_policy(db, agent.id)

        pre = self._pre_execution(
            db, agent, policy, tool, request.arguments, dry_run=False, session_id=session_id
        )
        steps += pre.steps
        verdict = pre.verdict

        if pre.needs_approval:
            # ---- 5. Approval gate ------------------------------------------------
            if self.settings.enforcement_mode == "monitor":
                verdict.reasons += [MONITOR_APPROVAL_PREFIX + r for r in pre.approval_reasons]
                steps[-1] = make_step(5, "warn", f"[monitor] {steps[-1].detail}")
            elif not self.settings.enable_approvals and pre.approval_layer == "taint":
                # Taint asked for a human but there is no approval gate to ask:
                # fail closed. Running an outbound call right after a flagged
                # injection is exactly what taint exists to prevent.
                steps[-1] = make_step(5, "fail", f"{steps[-1].detail} · no approval gate → denied")
                verdict = Verdict("blocked", "taint", list(pre.approval_reasons), "LLM01")
            elif not self.settings.enable_approvals:
                # No human-in-the-loop layer configured: policy approvals are
                # skipped and the call proceeds (used by the ablation runner).
                steps[-1] = make_step(5, "skip", "disabled")
            else:
                return self._hold_for_approval(db, agent, request, session_id, pre, steps, started)

        if (
            verdict.decision == "blocked"
            and not pre.frozen
            and self.settings.enforcement_mode == "monitor"
        ):
            verdict = self._monitor_override(verdict, steps)

        if verdict.decision == "blocked":
            steps += [make_step(6, "skip", "not run"), make_step(7, "skip", "not run")]
            response = self._finish(db, agent, request, session_id, verdict, steps, started)
            if self.settings.enable_breaker and not pre.frozen:
                # Counted after the audit write, so this block is included.
                trip_if_needed(db, agent, policy, self.settings, self.notifier)
            return response

        # ---- 6. Execute tool -------------------------------------------------------
        spec = self.registry.get(tool)
        pin_note = ""
        if spec is not None and self.settings.enable_tool_pins:
            pin_ok, pin_reason = check_pin(db, spec)
            if not pin_ok and self.settings.enforcement_mode == "enforce":
                steps += [
                    make_step(6, "fail", "not run: tool description changed since it was pinned"),
                    make_step(7, "skip", "not run"),
                ]
                verdict = Verdict("blocked", "tool_pin", [pin_reason])
                return self._finish(db, agent, request, session_id, verdict, steps, started)
            if not pin_ok:
                verdict.reasons.append(MONITOR_PREFIX + pin_reason)
                pin_note = "[monitor] description changed · "
        raw, error = self._execute(tool, pre.arguments)
        if error is not None:
            steps += [make_step(6, "fail", error), make_step(7, "skip", "not run")]
            verdict = Verdict("blocked", "tool", [f"Tool error: {error}"])
            return self._finish(db, agent, request, session_id, verdict, steps, started)
        detail, note = self._execution_detail(raw, pre.row_cap)
        if note:
            verdict.reasons.append(note)
        steps.append(make_step(6, "warn" if pin_note else "pass", pin_note + detail))

        # ---- 7. Result guard, 8. Audit -------------------------------------------
        result, score = self._result_guard(agent, session_id, spec, raw, steps, verdict)
        return self._finish(
            db,
            agent,
            request,
            session_id,
            verdict,
            steps,
            started,
            result=result,
            injection_score=score,
            # Keep the (wrapped) untrusted output as evidence for the replay.
            audit_result=_evidence(spec, result),
        )

    def execute_approved(
        self,
        db: Session,
        approval: Approval,
        agent: Agent,
        arguments: dict[str, Any],
        extra_reasons: list[str],
    ) -> tuple[AuditEntry, Any]:
        """Run a human-approved call (steps 6-8). Returns (audit entry, result).

        Steps 2-4 were evaluated when the call was requested; re-running the
        policy here would just ask for approval again.
        """
        started = time.perf_counter()
        checked = f"checked at request time (entry #{approval.request_entry_id})"
        steps = [
            make_step(1, "pass", f"{agent.id}, tier {agent.tier}"),
            make_step(2, "pass", "closed"),
            make_step(3, "skip", checked),
            make_step(4, "skip", checked),
            make_step(5, "pass", f"approved by {approval.decided_by}"),
        ]
        reason = f"Approved by {approval.decided_by}" + (
            f": {approval.note}" if approval.note else ""
        )
        verdict = Verdict("approved", "approval", [reason, *extra_reasons])
        spec = self.registry.get(approval.tool)
        raw, error = self._execute(approval.tool, arguments)
        if error is not None:
            raw = {"error": error}
        steps.append(make_step(6, "fail" if error else "pass", error or "executed"))
        result, score = self._result_guard(agent, approval.session_id, spec, raw, steps, verdict)
        # A flagged result is still recorded as the human-approved call; the
        # injection evidence stays in reasons/score/step 7.
        verdict.decision, verdict.layer = "approved", "approval"
        entry = self._record(
            db,
            tool=approval.tool,
            agent_id=agent.id,
            session_id=approval.session_id,
            arguments=arguments,
            verdict=verdict,
            steps=steps,
            started=started,
            injection_score=score,
            audit_result=_evidence(spec, result),
        )
        return entry, result

    def poll(self, db: Session, approval: Approval) -> ToolCallResponse:
        """The agent's view of a held call (``GET /v1/tools/calls/{id}``)."""
        entry_id = approval.decision_entry_id or approval.request_entry_id
        entry = db.get(AuditEntry, entry_id) if entry_id else None
        steps = [Step(**st) for st in json.loads(entry.steps)] if entry else []
        # "approving" (claimed, tool running) still looks pending to the agent.
        decision = "pending" if approval.status in ("pending", "approving") else approval.status
        result = json.loads(approval.result) if approval.result else None
        return ToolCallResponse(
            call_id=entry.id if entry else 0,
            session_id=approval.session_id,
            decision=decision,  # type: ignore[arg-type]
            status=status_for(decision),  # type: ignore[arg-type]
            layer=(entry.layer if entry else "approval"),  # type: ignore[arg-type]
            reasons=json.loads(entry.reasons) if entry else [],
            result=result if approval.status == "approved" else None,
            injection_score=entry.injection_score if entry else None,
            approval_id=approval.id,
            steps=steps,
        )

    # ------------------------------------------------------------------ internals

    def _hold_for_approval(
        self,
        db: Session,
        agent: Agent,
        request: ToolCallRequest,
        session_id: str,
        pre: PreCheck,
        steps: list[Step],
        started: float,
    ) -> ToolCallResponse:
        """Park the call as an Approval and tell the agent to wait."""
        approval = create_approval(
            self,
            db,
            agent,
            session_id,
            request.tool,
            pre.arguments,
            request.reason,
            pre.approval_reasons,
        )
        steps[-1] = make_step(
            5, "warn", f"{steps[-1].detail} · waiting for a human ({approval.id})"
        )
        steps += [
            make_step(6, "skip", "waiting for approval"),
            make_step(7, "skip", "waiting for approval"),
        ]
        owasp = "LLM01" if pre.approval_layer == "taint" else "LLM06"
        verdict = Verdict("pending", pre.approval_layer, list(pre.approval_reasons), owasp)
        # _finish commits the approval together with its audit entry.
        response = self._finish(
            db, agent, request, session_id, verdict, steps, started, approval_id=approval.id
        )
        approval.request_entry_id = response.call_id
        db.commit()
        self.notifier.notify(
            "approval_requested",
            f"{agent.id} wants to run {request.tool}: {approval.policy_reason} "
            f"(approval {approval.id})",
            agent_id=agent.id,
            owner=agent.owner,
            approval_id=approval.id,
        )
        return response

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

    def _execute(self, tool: str, arguments: dict[str, Any]) -> tuple[Any, str | None]:
        """Step 6 itself: run the tool. Returns (raw result, error message)."""
        try:
            return self.registry.execute(tool, self.world, arguments), None
        except ToolError as exc:
            return None, str(exc)

    @staticmethod
    def _execution_detail(raw: Any, row_cap: int | None) -> tuple[str, str | None]:
        """(step 6 detail, extra reason) - the reason reports an applied row cap."""
        if row_cap is not None and isinstance(raw, dict) and "total" in raw:
            note = f"Row cap applied: {raw.get('returned', 0)} of {raw['total']} rows returned"
            return f"executed · {note}", note
        return "executed", None

    def _result_guard(
        self,
        agent: Agent,
        session_id: str,
        spec: ToolSpec | None,
        raw: Any,
        steps: list[Step],
        verdict: Verdict,
    ) -> tuple[Any, float | None]:
        """Step 7: scan untrusted output, then spotlight it.

        Returns the result the agent receives and the injection score (None
        when the output is trusted or scanning is disabled). A flagged result
        updates ``verdict`` in place (decision ``flagged``).
        """
        if spec is None or not spec.untrusted_output:
            steps.append(make_step(7, "skip", "trusted output"))
            return raw, None
        # Always spotlight untrusted output, even with the scanner disabled:
        # it costs nothing and tells the agent where outsider text begins.
        if not self.settings.enable_injection:
            steps.append(make_step(7, "pass", "scan disabled · wrapped as untrusted data"))
            return spotlight(spec.name, raw), None

        scan = self.injection_guard.scan(extract_text(raw))
        s = self.settings
        if scan.score < s.injection_flag_threshold:
            steps.append(
                make_step(7, "pass", f"clean (score {scan.score:.2f}) · wrapped as untrusted data")
            )
            return spotlight(spec.name, raw), scan.score

        signals = ", ".join(scan.matched) or scan.layer
        verdict.decision, verdict.layer, verdict.owasp = "flagged", scan.layer, "LLM01"
        verdict.reasons.append(
            f"Likely prompt injection in {spec.name} result (score {scan.score:.2f}): {signals}"
        )
        quarantine = scan.score >= s.injection_quarantine_threshold
        if quarantine and s.enforcement_mode == "enforce":
            content: Any = quarantine_notice(spec.name, scan.score)
            detail = f"quarantined (score {scan.score:.2f}) · owner notified"
            status = "fail"
        else:
            content = raw
            detail = (
                f"flagged (score {scan.score:.2f}) · wrapped as untrusted data · owner notified"
            )
            if quarantine:
                detail = "[monitor] would quarantine · " + detail
            status = "warn"
        steps.append(make_step(7, status, detail))
        self.notifier.notify(
            "injection_flagged",
            f"{agent.id} received a likely prompt injection from {spec.name} "
            f"(score {scan.score:.2f}, session {session_id})",
            agent_id=agent.id,
            owner=agent.owner,
            session_id=session_id,
            tool=spec.name,
            score=scan.score,
        )
        return spotlight(spec.name, content), scan.score

    def _record(
        self,
        db: Session,
        *,
        tool: str,
        agent_id: str,
        session_id: str,
        arguments: dict[str, Any],
        verdict: Verdict,
        steps: list[Step],
        started: float,
        injection_score: float | None = None,
        audit_result: str | None = None,
    ) -> AuditEntry:
        """Step 8: write the audit entry and log the decision."""
        latency_ms = (time.perf_counter() - started) * 1000
        entry = append_entry(
            db,
            tool=tool,
            decision=verdict.decision,
            layer=verdict.layer,
            session_id=session_id,
            agent_id=agent_id,
            arguments=arguments,
            reasons=verdict.reasons,
            steps=steps,
            injection_score=injection_score,
            latency_ms=latency_ms,
            owasp=verdict.owasp,
            result=audit_result,
            audit_step=True,
        )
        log = logger.warning if verdict.decision == "blocked" else logger.info
        log(
            "tool call %s",
            verdict.decision,
            extra={
                "agent_id": agent_id,
                "tool": tool,
                "decision": verdict.decision,
                "layer": verdict.layer,
                "session_id": session_id,
                "call_id": entry.id,
                "ms": round(latency_ms, 2),
            },
        )
        return entry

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
        audit_result: str | None = None,
    ) -> ToolCallResponse:
        """Audit the call (step 8) and build the agent's response."""
        entry = self._record(
            db,
            tool=request.tool,
            agent_id=agent.id,
            session_id=session_id,
            # Audit what the agent asked for; transformed args are visible in steps.
            arguments=request.arguments,
            verdict=verdict,
            steps=steps,
            started=started,
            injection_score=injection_score,
            audit_result=audit_result,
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


def _evidence(spec: ToolSpec | None, result: Any) -> str | None:
    """The untrusted output kept in the audit log (None for trusted tools)."""
    return result if spec is not None and spec.untrusted_output else None
