"""Run one playground call on the real gateway or on an isolated one.

Where a call runs (contract section 9):

* **All layers on** -> the **real gateway**, acting as the chosen agent
  without its API key (dev/test only; step 1 says so, in the response and in
  the audit log). The call is a real call: live events, session replay,
  approvals, breaker counts, taint.
* **Any layer off**, or ``sandbox: true`` -> the session's **isolated
  throw-away gateway**
  (:mod:`app.playground.sessions`). Switching a layer off must never weaken
  the real system: other agents keep full protection, and an attack that
  now succeeds only "emails" an in-memory mock world. Nothing reaches the
  real audit log. Before each call the isolated gateway is brought in line
  with the real one: agents and their **active** policies are copied (so a
  policy edited in the dashboard applies here too), a real freeze is
  copied one way (the kill switch is never a toggle away from useless, not
  even in a simulation), and tampered tool descriptions are mirrored
  together with the real tool pins (so a description re-approved on the
  real gateway is approved in the sandbox too).
  The real violation history is never copied: breaker counts and taint in
  the sandbox come from the sandbox session's own calls.

``sandbox: true`` forces the isolated gateway with every layer on, for
rehearsals and the real-life presets. Those must tell the same story every
time: run on the real gateway, a second rehearsal is held by the taint of
the first and the fifth block freezes support-bot. So a forced sandbox does
**not** copy the real freeze either (policies and tampered descriptions
still are, so the rule book on screen is the one in force); in a fresh
session it starts from a clean, active agent. A layer-toggle call keeps
copying the freeze, because there the user is exploring the real agent.

"What would all layers have done?" (``blocked_by_disabled_layer_would_be``)
is answered without executing anything twice and without touching real
state: before the call, steps 2-5 are evaluated as a dry run (rate limits
peeked, not consumed) on an all-layers-on view of the *same* isolated
gateway and session history, taint included; the pin check only reads.
The result guard (step 7) depends on the tool's output, so it is applied to
the output this call already got. Limitation: the dry run sees the session
as it really happened with the layers off, e.g. a poisoned email read with
the injection guard off left no taint behind for later calls.

Concurrency: real-gateway calls are ordinary gateway calls and take no
playground lock, exactly like ``POST /v1/tools/call``. They also ignore the
live demo's lock (``app.demo.runner.exclusive_demo``): that lock keeps two
*scripted* runs from tampering and restoring the same tool under each other,
and a real agent may call the gateway during a demo run too, so the
playground behaves the same way. Isolated calls hold their session's lock.
"""

from __future__ import annotations

import json
import secrets
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.logging import get_logger, isolated_ctx
from app.db.models import Agent, ToolPin
from app.db.queries import add_policy_version, latest_policy_version
from app.gateway.guards.injection import extract_text
from app.gateway.pins import pin_status
from app.gateway.pipeline import Gateway
from app.gateway.spotlight import TAG
from app.isolated import IsolatedGateway, isolated_settings
from app.playground.catalog import LAYERS
from app.playground.explain import CallFacts, WouldBe, explain_steps, summarize
from app.playground.sessions import PlaygroundSessions
from app.schemas.playground import PlaygroundCallRequest, PlaygroundCallResponse
from app.schemas.tools import ToolCallRequest, ToolCallResponse
from app.tools.registry import ToolSpec, validate_arguments

logger = get_logger(__name__)

# Shown to approvers next to a held playground call.
PLAYGROUND_REASON = "Sent from the playground (dev/test only)"
SYNC_ACTOR = "playground-sync"


class PlaygroundError(Exception):
    """A request the playground cannot run; ``status`` is the HTTP status to answer."""

    status = 400


class UnknownAgent(PlaygroundError):
    status = 404


class UnknownTool(PlaygroundError):
    status = 404


class InvalidArguments(PlaygroundError):
    status = 422


def new_playground_session_id() -> str:
    """``pg-3f2a1c``: playground sessions are easy to spot in the replay."""
    return f"pg-{secrets.token_hex(3)}"


def auth_detail(agent: Agent) -> str:
    """Step-1 detail for a call the playground makes on an agent's behalf."""
    return f"playground acts as {agent.id} (dev only) · tier {agent.tier}"


@dataclass(frozen=True)
class _Prepared:
    agent: Agent
    spec: ToolSpec
    session_id: str
    disabled: tuple[str, ...]  # layer keys, pipeline order
    sandbox: bool  # forced isolated run (``sandbox: true``)


def run_call(
    body: PlaygroundCallRequest,
    *,
    db: Session,
    gateway: Gateway,
    sessions: PlaygroundSessions,
) -> PlaygroundCallResponse:
    """Validate, route and explain one playground call.

    ``db`` and ``gateway`` are the real ones. Raises :class:`PlaygroundError`
    subclasses for an unknown agent or tool (404) and bad arguments (422).
    """
    prepared = _prepare(body, db, gateway)
    if prepared.disabled or prepared.sandbox:
        out = _run_isolated(body, prepared, real_db=db, real=gateway, sessions=sessions)
    else:
        out = _run_real(body, prepared, db=db, gateway=gateway)
    logger.info(
        "playground call",
        extra={
            "agent_id": prepared.agent.id,
            "tool": prepared.spec.name,
            "session_id": out.session_id,
            "isolated": out.isolated,
            "sandbox": prepared.sandbox,
            "disabled_layers": ",".join(out.disabled_layers) or "-",
            "decision": out.decision,
            "layer": out.layer,
            "would_be": out.blocked_by_disabled_layer_would_be or "-",
        },
    )
    return out


def _prepare(body: PlaygroundCallRequest, db: Session, gateway: Gateway) -> _Prepared:
    agent = db.get(Agent, body.agent_id)
    if agent is None:
        raise UnknownAgent(f"Unknown agent '{body.agent_id}'")
    spec = gateway.registry.get(body.tool)
    if spec is None:
        raise UnknownTool(f"Unknown tool '{body.tool}'")
    problems = validate_arguments(spec, body.arguments)
    if problems:
        raise InvalidArguments(f"Invalid arguments for {spec.name}: " + "; ".join(problems))
    disabled = tuple(layer.key for layer in LAYERS if body.layers.get(layer.key) is False)
    session_id = body.session_id or new_playground_session_id()
    return _Prepared(agent, spec, session_id, disabled, body.sandbox)


def _request(body: PlaygroundCallRequest, session_id: str) -> ToolCallRequest:
    return ToolCallRequest(
        tool=body.tool,
        arguments=body.arguments,
        session_id=session_id,
        reason=PLAYGROUND_REASON,
    )


# ---------------------------------------------------------------------------
# Real gateway (all layers on)
# ---------------------------------------------------------------------------


def _run_real(
    body: PlaygroundCallRequest, p: _Prepared, *, db: Session, gateway: Gateway
) -> PlaygroundCallResponse:
    response = gateway.call_tool(
        db, p.agent, _request(body, p.session_id), auth_detail=auth_detail(p.agent)
    )
    facts = CallFacts(
        agent_id=p.agent.id,
        tool=p.spec.name,
        arguments=body.arguments,
        policy=gateway.active_policy(db, p.agent.id),
        isolated=False,
        taint_enabled=gateway.settings.enable_taint,
        server_disabled=tuple(
            layer.key for layer in LAYERS if not getattr(gateway.settings, layer.setting)
        ),
    )
    return _respond(facts, response, isolated=False, would_be=None)


# ---------------------------------------------------------------------------
# Isolated gateway (some layers off, or a forced sandbox)
# ---------------------------------------------------------------------------


def _run_isolated(
    body: PlaygroundCallRequest,
    p: _Prepared,
    *,
    real_db: Session,
    real: Gateway,
    sessions: PlaygroundSessions,
) -> PlaygroundCallResponse:
    toggles = {layer.setting: layer.key not in p.disabled for layer in LAYERS}
    with sessions.use(p.session_id) as session:
        iso = session.gateway
        token = isolated_ctx.set(True)  # tag the isolated gateway's log lines
        try:
            with iso.state.session_factory() as iso_db:
                sync_from_real(real_db, real, iso, iso_db, mirror_freeze=not p.sandbox)
                agent = iso_db.get(Agent, p.agent.id)
                if agent is None:  # deleted from the real database mid-call
                    raise UnknownAgent(f"Unknown agent '{p.agent.id}'")
                # Toggles apply per call: one session may switch layers on and
                # off between calls while keeping its history.
                settings = isolated_settings(real.settings, toggles)
                iso.state.settings = iso.state.gateway.settings = settings
                all_on = _all_layers_view(iso, real)
                policy = all_on.active_policy(iso_db, agent.id)
                before = _would_be_before(all_on, iso_db, agent, body, p.session_id)
                response = iso.state.gateway.call_tool(
                    iso_db, agent, _request(body, p.session_id), auth_detail=auth_detail(agent)
                )
                would_be = _would_be(all_on, p.spec, response, before)
        finally:
            isolated_ctx.reset(token)
    facts = CallFacts(
        agent_id=agent.id,
        tool=p.spec.name,
        arguments=body.arguments,
        policy=policy,
        isolated=True,
        disabled_layers=p.disabled,
        taint_enabled=settings.enable_taint,
    )
    return _respond(facts, response, isolated=True, would_be=would_be)


def sync_from_real(
    real_db: Session,
    real: Gateway,
    iso: IsolatedGateway,
    iso_db: Session,
    *,
    mirror_freeze: bool = True,
) -> None:
    """Bring the isolated gateway in line with the real one (see module docstring).

    ``mirror_freeze=False`` (forced sandbox) leaves the real agents' frozen
    state out, so a rehearsal never inherits an earlier rehearsal's freeze.
    """
    for agent in real_db.scalars(select(Agent)):
        mirror = iso_db.get(Agent, agent.id)
        if mirror is None:  # an agent registered through the API after seeding
            mirror = Agent(
                id=agent.id,
                name=agent.name,
                owner=agent.owner,
                tier=agent.tier,
                api_key_hash=agent.api_key_hash,
                api_key_prefix=agent.api_key_prefix,
            )
            iso_db.add(mirror)
            iso_db.flush()  # the policy version below references it
        if mirror_freeze and agent.status == "frozen" and mirror.status != "frozen":
            # One way only: unfreezing stays a human decision on the real agent,
            # and a session's own breaker trip must survive the next sync.
            mirror.status, mirror.frozen_reason = "frozen", agent.frozen_reason
            mirror.frozen_at = agent.frozen_at
        real_policy = latest_policy_version(real_db, agent.id)
        iso_policy = latest_policy_version(iso_db, agent.id)
        if real_policy is not None and (iso_policy is None or iso_policy.yaml != real_policy.yaml):
            add_policy_version(iso_db, agent.id, real_policy.yaml, SYNC_ACTOR)
    iso_db.commit()

    registry = iso.state.registry
    for name in real.registry.names():
        if registry.get(name) is None:
            continue
        if real.registry.is_modified(name):  # a simulated rug pull on the real gateway
            registry.set_description(name, real.registry.get(name).description)
        else:
            registry.restore_description(name)

    # The pins too: the sandbox pinned the original descriptions at start-up,
    # so without this a description a human re-approved on the real gateway
    # (tamper, review, re-pin) would stay blocked at checkpoint 6 here.
    for pin in real_db.scalars(select(ToolPin)):
        if registry.get(pin.tool) is None:
            continue
        mirror_pin = iso_db.get(ToolPin, pin.tool)
        if mirror_pin is None:
            iso_db.add(
                ToolPin(
                    tool=pin.tool,
                    description_hash=pin.description_hash,
                    pinned_by=pin.pinned_by,
                    pinned_at=pin.pinned_at,
                )
            )
        elif mirror_pin.description_hash != pin.description_hash:
            mirror_pin.description_hash = pin.description_hash
            mirror_pin.pinned_by, mirror_pin.pinned_at = pin.pinned_by, pin.pinned_at
    iso_db.commit()


def _all_layers_view(iso: IsolatedGateway, real: Gateway) -> Gateway:
    """The isolated gateway's parts with every layer on, for dry evaluation only."""
    gw = iso.state.gateway
    return Gateway(
        isolated_settings(real.settings, {layer.setting: True for layer in LAYERS}),
        gw.registry,
        gw.world,
        policy_engine=gw.policy_engine,  # dry runs only peek at its rate limits
        notifier=gw.notifier,
        injection_guard=gw.injection_guard,
    )


def _would_be_before(
    all_on: Gateway, iso_db: Session, agent: Agent, body: PlaygroundCallRequest, session_id: str
) -> WouldBe | None:
    """Steps 2-6 with all layers on, evaluated before the call, nothing executed."""
    pre = all_on.precheck(iso_db, agent, body.tool, body.arguments, session_id=session_id)
    if pre.verdict.decision == "blocked":
        return WouldBe(pre.verdict.layer, "blocked")
    if pre.needs_approval:
        return WouldBe(pre.approval_layer, "held")
    spec = all_on.registry.get(body.tool)
    # pin_status, not check_pin: the real call that follows runs check_pin and
    # logs the "description changed" warning; a dry look must not log it twice.
    if spec is not None and pin_status(spec, iso_db.get(ToolPin, spec.name)) == "changed":
        return WouldBe("tool_pin", "blocked")
    return None


def _would_be(
    all_on: Gateway, spec: ToolSpec, response: ToolCallResponse, before: WouldBe | None
) -> WouldBe | None:
    """What all layers on would have done, for a call that was not blocked."""
    if response.status == "blocked":
        return None  # it was stopped anyway: nothing a disabled layer is needed for
    if before is not None:
        if before.outcome == "held" and response.status == "pending_approval":
            return None  # held either way
        return before
    if response.decision == "flagged" or not spec.untrusted_output:
        return None
    # Step 7 needs the output: scan the one this call already received.
    scan = all_on.injection_guard.scan(extract_text(_unwrap(response.result)))
    if scan.score >= all_on.settings.injection_flag_threshold:
        return WouldBe(scan.layer, "flagged")
    return None


def _unwrap(result: Any) -> Any:
    """The tool output inside a spotlight envelope (``<untrusted_data ...>``)."""
    if not isinstance(result, str) or not result.startswith(f"<{TAG} "):
        return result
    _, _, rest = result.partition("\n")
    text = rest.removesuffix(f"\n</{TAG}>")
    try:
        return json.loads(text)
    except ValueError:
        return text


# ---------------------------------------------------------------------------
# Response
# ---------------------------------------------------------------------------


def _respond(
    facts: CallFacts, response: ToolCallResponse, *, isolated: bool, would_be: WouldBe | None
) -> PlaygroundCallResponse:
    explanations = explain_steps(facts, response)
    return PlaygroundCallResponse(
        **response.model_dump(exclude={"call_id"}),
        call_id=None if isolated else response.call_id,
        isolated=isolated,
        disabled_layers=list(facts.disabled_layers),  # type: ignore[arg-type]
        explanations=explanations,
        summary=summarize(facts, response, explanations, would_be),
        blocked_by_disabled_layer_would_be=would_be.layer if would_be else None,  # type: ignore[arg-type]
        would_be_step=would_be.step if would_be else None,
        would_be_outcome=would_be.outcome if would_be else None,
    )
