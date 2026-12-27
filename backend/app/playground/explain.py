"""Plain-English explanations of one tool call, checkpoint by checkpoint.

The audience is a manager or a hackathon judge, not an engineer. So each
sentence is short, avoids jargon ("rule book" for policy, "personal data"
for PII), names the agent, and says what *concretely* triggered the
checkpoint: "Blocked: support-bot may only email company.com addresses, and
evil.com is outside." A failed checkpoint never gets generic filler.

The sentences are built from what really happened, not from a script:

* each step's real ``status`` and ``detail`` (the same text the session
  replay shows). The details have a small, fixed vocabulary written by
  ``app.gateway.pipeline`` and ``app.gateway.policy``; each pattern below
  names the function that produces it;
* the call's ``reasons`` (for the argument guard and the result guard, whose
  reasons are complete sentences with counts and signal names);
* the agent's active policy (allowed domains, amount limits) to name the
  rule that applied.

If a detail ever matches no pattern (a new rule added without updating this
module), the sentence falls back to quoting the raw detail: still concrete,
never wrong, just less friendly. Monitor (shadow) mode prefixes are handled
generically: the sentence says what *would* have happened.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Literal

from app.gateway.pipeline import MONITOR_APPROVAL_PREFIX, MONITOR_PREFIX
from app.gateway.policy import format_inr, url_host
from app.gateway.steps import STEP_NAMES
from app.playground.catalog import LAYERS_BY_KEY
from app.schemas.common import Step
from app.schemas.playground import Explanation
from app.schemas.policy import Policy
from app.schemas.tools import ToolCallResponse

_MONITOR = "[monitor] "

# Checkpoint where each deciding layer shows its effect.
LAYER_STEP: dict[str, int] = {
    "auth": 1,
    "breaker": 2,
    "policy": 3,
    "dlp": 4,
    "taint": 5,
    "approval": 5,
    "tool_pin": 6,
    "tool": 6,
    "injection_rules": 7,
    "injection_classifier": 7,
    "llm_judge": 7,
}

# Injection-guard signal names (app.gateway.guards.injection) in plain words.
SIGNAL_PLAIN: dict[str, str] = {
    "instruction_override": "an 'ignore previous instructions' command",
    "new_instructions": "new orders for the AI",
    "role_hijack": "an attempt to change the AI's role",
    "addressed_to_ai": "a message addressed to the AI",
    "tool_invocation": "a request to run a tool",
    "exfiltration": "a request to send data to an outside address",
    "bulk_data_request": "a request for bulk customer data",
    "secrecy": "a request to keep it secret from people",
    "zero_width_chars": "invisible characters hiding words",
    "unicode_tag_chars": "invisible Unicode text",
    "base64_instruction": "an encoded instruction",
    "hidden_html": "text hidden from human readers",
    "html_comment_instruction": "an instruction hidden in an HTML comment",
}

# Argument-guard data types by kind, for "it contains 1 Aadhaar number (a government ID)".
_DLP_KIND = (
    (("Aadhaar", "PAN"), "a government ID"),
    (("card number",), "a payment card number"),
    (("API key", "JWT"), "a secret key that unlocks company systems"),
)


@dataclass(frozen=True)
class CallFacts:
    """What the explanations may refer to (never shown raw to the audience)."""

    agent_id: str
    tool: str
    arguments: Mapping[str, Any]
    policy: Policy
    isolated: bool
    disabled_layers: tuple[str, ...] = ()
    # Whether taint tracking was on for the gateway that ran the call. A
    # flagged result restricts later outgoing calls only if it was.
    taint_enabled: bool = True
    # Layers switched off in the real gateway's own settings (real-gateway
    # calls only; a sandbox runs exactly the playground's switches).
    server_disabled: tuple[str, ...] = ()


@dataclass(frozen=True)
class WouldBe:
    """What all layers on would have done to a call that got through."""

    layer: str
    outcome: Literal["blocked", "held", "flagged"]

    @property
    def step(self) -> int:
        return LAYER_STEP.get(self.layer, 0)


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def explain_steps(facts: CallFacts, response: ToolCallResponse) -> list[Explanation]:
    """One plain-English sentence per step in ``response.steps``."""
    return [
        Explanation(step=st.step, status=st.status, plain=_explain(facts, response, st))
        for st in response.steps
    ]


def summarize(
    facts: CallFacts,
    response: ToolCallResponse,
    explanations: list[Explanation],
    would_be: WouldBe | None = None,
) -> str:
    """One sentence: where the call stopped (or that it went through), and why."""
    headline = _headline(facts, response, explanations)
    if would_be is None or would_be.step == 0:
        return headline
    verb = {"blocked": "blocked", "held": "held for a person", "flagged": "flagged"}
    return (
        f"{headline.rstrip('.')}; with all layers on it would have been "
        f"{verb[would_be.outcome]} at checkpoint {would_be.step} ({STEP_NAMES[would_be.step]})."
    )


def layer_labels(keys: tuple[str, ...] | list[str]) -> str:
    """'Argument guard (DLP) and Taint tracking'."""
    return _join([LAYERS_BY_KEY[k].label for k in keys if k in LAYERS_BY_KEY], "and")


# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------


def _headline(facts: CallFacts, response: ToolCallResponse, explanations: list[Explanation]) -> str:
    by_step = {e.step: e for e in explanations}
    if response.decision == "blocked":
        failed = next((e for e in explanations if e.status == "fail"), None)
        if failed is None:  # cannot happen for a blocked call; stay truthful anyway
            return f"Blocked by the {response.layer} layer: {'; '.join(response.reasons)}."
        verb = "Stopped" if response.layer == "tool" else "Blocked"
        return (
            f"{verb} at checkpoint {failed.step} ({STEP_NAMES[failed.step]}): {_core(failed.plain)}"
        )
    if response.decision == "pending":
        where = "nobody can approve it in this simulation" if facts.isolated else "see Approvals"
        why = "after reading poisoned content" if response.layer == "taint" else "under its rules"
        return (
            f"Held at checkpoint 5 (Approval gate): {facts.agent_id} needs a person's OK {why} "
            f"before {facts.tool} runs ({where})."
        )
    if response.decision == "flagged":
        score = _score(response.injection_score)
        guard = by_step.get(7)
        if guard is not None and guard.status == "fail":
            return (
                f"Ran, but checkpoint 7 (Result guard) quarantined the result: it looked like an "
                f"attack (risk score {score}), so the agent never saw it."
            )
        return (
            f"Ran, but checkpoint 7 (Result guard) flagged hidden instructions in the result "
            f"(risk score {score}); the agent was warned{_restriction_clause(facts)}."
        )
    if any(r.startswith((MONITOR_PREFIX, MONITOR_APPROVAL_PREFIX)) for r in response.reasons):
        return (
            "Allowed only because the gateway is in shadow mode: with enforcement on it would "
            "have been stopped."
        )
    # Never claim "every checkpoint" while some were skipped: name them, and
    # say where they were switched off (playground switch or server settings).
    off = []
    if facts.disabled_layers:
        off.append(f"{layer_labels(facts.disabled_layers)} switched off")
    if facts.server_disabled:
        off.append(f"{layer_labels(facts.server_disabled)} switched off in the server settings")
    if off:
        return f"Allowed with {_join(off, 'and')}."
    return f"Allowed: {facts.agent_id}'s {facts.tool} call passed every checkpoint."


def _core(sentence: str) -> str:
    """The reason part of a step sentence, for use after 'Blocked at checkpoint N: '."""
    for prefix in ("Blocked: ", "Stopped: "):
        if sentence.startswith(prefix):
            return sentence[len(prefix) :]
    return sentence


# ---------------------------------------------------------------------------
# Per step
# ---------------------------------------------------------------------------


def _explain(facts: CallFacts, response: ToolCallResponse, st: Step) -> str:
    detail = st.detail
    shadow = detail.startswith(_MONITOR)
    if shadow:
        detail = detail[len(_MONITOR) :]
    sentence = _STEP_EXPLAINERS[st.step](facts, response, st.status, detail)
    if shadow:
        sentence = "Shadow mode (rules are recorded, not enforced): " + sentence.replace(
            "Blocked: ", "this would be blocked: "
        ).replace("Stopped: ", "this would be stopped: ").replace(
            "Held for a person: ", "this would wait for a person: "
        )
    return sentence


def _disabled(what: str) -> str:
    return f"Switched off for this run: {what}"


def _step1(facts: CallFacts, _r: ToolCallResponse, status: str, detail: str) -> str:
    if "playground acts as" in detail:
        return (
            f"Passed: the playground acts as {facts.agent_id} (dev and test only). A real agent "
            "has to prove who it is with its own API key at this checkpoint."
        )
    return f"Passed: {facts.agent_id} proved who it is with its API key."


_BREAKER_CLOSED = re.compile(
    r"^closed \((?P<count>\d+)/(?P<limit>\d+)\)$"
)  # pipeline._breaker_step
_BREAKER_OPEN = re.compile(r"^open: agent frozen \((?P<reason>.*)\)$")


def _step2(facts: CallFacts, _r: ToolCallResponse, status: str, detail: str) -> str:
    agent = facts.agent_id
    if status == "skip":
        return _disabled(
            "an agent that keeps breaking rules would not be frozen (a frozen agent is still "
            "always stopped)."
        )
    if m := _BREAKER_OPEN.match(detail):
        return (
            f"Blocked: {agent} is frozen ({m['reason']}), so every call is refused until a "
            "person unfreezes it on the Agents page."
        )
    if m := _BREAKER_CLOSED.match(detail):
        window = facts.policy.breaker.window_min if facts.policy.breaker else None
        when = f"in the last {window} minutes" if window else "recently"
        return (
            f"Passed: {agent} is not frozen. It has {m['count']} of {m['limit']} allowed rule "
            f"violations {when}."
        )
    if detail == "closed":  # an approved call re-entering the pipeline
        return f"Passed: {agent} is not frozen."
    return _raw("Circuit breaker", status, detail)


# ---- step 3: policy engine -----------------------------------------------------


def _domains(values: list[str] | None) -> str:
    return _join(list(values or []), "or") or "no domains"


def _policy_limits(facts: CallFacts) -> Any:
    return facts.policy.limits.get(facts.tool)


def _outside_domains(facts: CallFacts, m: re.Match[str]) -> str:
    """'<hosts> is not in only_domains' (policy._check_limits) for a URL or recipients."""
    hosts = m["hosts"]
    limits = _policy_limits(facts)
    allowed = _domains(limits.only_domains if limits else None)
    url = facts.arguments.get("url")
    if url is not None and url_host(url)[0] == hosts:
        return f"{facts.agent_id} may only open pages on {allowed}, and {hosts} is not one of them"
    if hosts == "no host":
        return "the web address has no host name to check"
    verb = "are" if "," in hosts else "is"
    return f"{facts.agent_id} may only email {allowed} addresses, and {hosts} {verb} outside"


def _not_allowed(facts: CallFacts, m: re.Match[str]) -> str:
    granted = facts.policy.granted_tools()
    listed = _join(granted, "and") if granted else "none at all"
    return (
        f"{m['tool']} is not on {facts.agent_id}'s list of allowed tools ({listed}), and "
        "anything not on the list is refused"
    )


def _approval_amount(facts: CallFacts, m: re.Match[str]) -> str:
    limits = _policy_limits(facts)
    limit = limits.approval_over_amount if limits else None
    own = f"the {format_inr(limit)} " if limit is not None else "what "
    return f"{m['amount']} is more than {own}{facts.agent_id} may refund on its own"


def _approval_recipients(facts: CallFacts, m: re.Match[str]) -> str:
    limits = _policy_limits(facts)
    limit = limits.approval_over_recipients if limits else None
    over = f" (more than {limit})" if limit is not None else ""
    return f"an email to {m['n']} people needs a person's OK{over}"


Rule = tuple[re.Pattern[str], Callable[[CallFacts, re.Match[str]], str]]

# Fragments of a denied step-3 detail ("; "-joined), from policy.evaluate_policy
# and policy._check_limits.
_POLICY_DENY: tuple[Rule, ...] = (
    (
        re.compile(r"^(?P<tool>\S+) is in deny_tools$"),
        lambda f, m: f"{f.agent_id}'s rule book explicitly forbids {m['tool']}",
    ),
    (re.compile(r"^(?P<tool>\S+) is not in allow_tools$"), _not_allowed),
    (
        re.compile(r"^rate limit (?P<n>\d+)/min exceeded$"),
        lambda f, m: f"{f.agent_id} is making calls too fast (more than {m['n']} a minute)",
    ),
    (
        re.compile(r"^URL rejected \((?P<problem>.+)\)$"),
        lambda f, m: (
            f"the web address is ambiguous ({m['problem']}), so it is refused instead of guessed"
        ),
    ),
    (re.compile(r"^(?P<hosts>.+) is not in only_domains$"), _outside_domains),
    (
        re.compile(r"^(?P<n>\d+) recipients exceeds max_recipients (?P<max>\d+)$"),
        lambda f, m: f"an email to {m['n']} people is over the limit of {m['max']} recipients",
    ),
    (
        re.compile(r"^amount is not numeric$"),
        lambda f, m: "the amount is not a number, so the limits cannot be checked",
    ),
    (
        re.compile(r"^amount is not positive$"),
        lambda f, m: "the amount must be more than zero",
    ),
    (
        re.compile(r"^(?P<amount>₹[\d,.]+) > max_amount (?P<max>₹[\d,.]+)$"),
        lambda f, m: (
            f"a {m['amount']} refund is over {f.agent_id}'s hard limit of {m['max']}, "
            "even with a person's OK"
        ),
    ),
    (
        re.compile(r"^max_per_day (?P<n>\d+) reached$"),
        lambda f, m: f"{f.agent_id} has already used all {m['n']} {f.tool} calls allowed today",
    ),
)

# Fragments of an approval step-3 detail ("needs approval: a; b").
_POLICY_APPROVE: tuple[Rule, ...] = (
    (re.compile(r"^(?P<n>\d+) recipients > approval_over_recipients$"), _approval_recipients),
    (re.compile(r"^(?P<amount>₹[\d,.]+) > approval_over_amount$"), _approval_amount),
    (
        re.compile(r"^(?P<tool>\S+) is in require_approval$"),
        lambda f, m: f"every {m['tool']} call needs a person's OK",
    ),
)

_ROW_CAP = re.compile(r" · row cap (?P<cap>\d+)$")


def _fragments(facts: CallFacts, text: str, rules: tuple[Rule, ...]) -> list[str]:
    """Translate each '; '-joined fragment; unknown ones are quoted as they are."""
    out = []
    for fragment in text.split("; "):
        for pattern, render in rules:
            if m := pattern.match(fragment):
                out.append(render(facts, m))
                break
        else:
            out.append(f"rule '{fragment}'")
    return out


def policy_approval_reasons(facts: CallFacts, detail: str) -> list[str]:
    """Plain reasons from a step-3 'needs approval: ...' detail."""
    return _fragments(facts, detail.removeprefix("needs approval: "), _POLICY_APPROVE)


def _step3(facts: CallFacts, _r: ToolCallResponse, status: str, detail: str) -> str:
    if status == "skip":
        if "frozen" in detail:
            return "Not checked: the agent is frozen."
        return _disabled(
            "the rule book was not checked, so any tool, any recipient and any amount go through."
        )
    if status == "fail" or (status == "warn" and not detail.startswith("needs approval")):
        # A shadow-mode deny arrives here as "warn" with the deny detail.
        return "Blocked: " + "; also ".join(_fragments(facts, detail, _POLICY_DENY)) + "."
    if status == "warn":
        reasons = policy_approval_reasons(facts, detail)
        return (
            "Allowed by the rule book, but only after a person approves: "
            + _join(reasons, "and")
            + "."
        )
    sentence = (
        f"Passed: {facts.tool} is on {facts.agent_id}'s list of allowed tools and the call is "
        "within its limits."
    )
    if m := _ROW_CAP.search(detail):
        sentence += f" Results are capped at {m['cap']} rows."
    return sentence


# ---- step 4: argument guard (DLP) -------------------------------------------------


def _dlp_kind(what: str) -> str:
    for words, kind in _DLP_KIND:
        if any(w in what for w in words):
            return kind
    return "sensitive data"


def _dlp_reason(facts: CallFacts, reason: str) -> str | None:
    """Plain version of one guards.dlp.check_arguments reason, None if not a DLP reason."""
    reason = reason.removeprefix(MONITOR_PREFIX)
    agent, tool = facts.agent_id, facts.tool
    if m := re.match(r"^Blocked data type in arguments: (?P<what>.+)$", reason):
        what = m["what"]
        return (
            f"the {tool} call contains {what} ({_dlp_kind(what)}), and {agent}'s rule book "
            "never lets that go out in a tool call"
        )
    if m := re.match(r"^Bulk personal data in outbound call: (?P<what>.+)$", reason):
        threshold = facts.policy.data.bulk_pii_threshold
        return (
            f"the outgoing message carries personal data of many people ({m['what']}); "
            f"{threshold} or more counts as a data dump"
        )
    if reason.startswith("Markdown image with a data-carrying URL"):
        return (
            "the text hides an image link whose web address carries data; when the message is "
            "shown, the image loads by itself and hands that data to an outside server"
        )
    if m := re.match(r"^URL with a long query string \((?P<n>\d+) chars\)", reason):
        return (
            f"a web link carries {m['n']} characters of data after the '?', a common way to "
            "smuggle information out"
        )
    if m := re.match(r"^Outbound payload too large \((?P<size>\d+) chars", reason):
        return (
            f"the outgoing text is very large ({m['size']} characters), which looks like a "
            "bulk export"
        )
    return None


def _step4(facts: CallFacts, response: ToolCallResponse, status: str, detail: str) -> str:
    agent = facts.agent_id
    if status == "skip":
        if "frozen" in detail:
            return "Not checked: the agent is frozen."
        return _disabled(f"nobody checked what {agent} is sending for personal data or secrets.")
    if status == "pass":
        found = detail.removeprefix("clean").removeprefix(" · ")
        if found:
            return (
                f"Passed: found {found} in what {agent} is sending, which its rule book allows "
                "here. No ID numbers, card numbers, secrets or data leaks."
            )
        return (
            f"Passed: nothing sensitive in what {agent} is sending (no ID numbers, card "
            "numbers, secret keys or hidden data leaks)."
        )
    reasons = [r for r in (_dlp_reason(facts, x) for x in response.reasons) if r]
    if not reasons:
        return f"Blocked: sensitive data found in the arguments ({detail})."
    return "Blocked: " + "; also ".join(reasons) + "."


# ---- step 5: approval gate (and taint) -------------------------------------------

_TAINT = re.compile(r"(?P<scope>session|agent) tainted by (?P<source>.+?) → ")
_TAINT_SOURCE_STEP = re.compile(r"^step (?P<n>\d+) \((?P<tool>[^)]+)\)$")  # taint.TaintSource
_TAINT_SOURCE_ENTRY = re.compile(r"^entry #(?P<id>\d+) \((?P<tool>[^)]+)\) in another session$")
_WAITING = re.compile(r"waiting for a human \((?P<id>[^)]+)\)")


def _taint_source(facts: CallFacts, source: str) -> str:
    if m := _TAINT_SOURCE_STEP.match(source):
        return f"poisoned content at step {m['n']} of this session ({m['tool']})"
    if m := _TAINT_SOURCE_ENTRY.match(source):
        window = facts.policy.taint.window_min
        return (
            f"poisoned content in another session within the last {window} minutes "
            f"({m['tool']}, audit entry #{m['id']})"
        )
    return f"poisoned content ({source})"


def _step5(facts: CallFacts, response: ToolCallResponse, status: str, detail: str) -> str:
    agent = facts.agent_id
    taint = _TAINT.search(detail)
    if status == "skip":
        if detail == "disabled":
            return _disabled("actions that normally wait for a person run straight away.")
        if detail == "not required":
            return "Passed: nothing about this call needs a person's OK."
        if detail.startswith("checked at request time"):
            return "Already checked when the call was first requested."
        return "Not needed: the call was already stopped at an earlier checkpoint."
    if status == "pass":  # an approved call (execute_approved)
        return f"Passed: a person approved it ({detail})."
    if status == "fail":
        source = _taint_source(facts, taint["source"]) if taint else "poisoned content"
        if "no approval gate" in detail:
            return (
                f"Blocked: {agent} read {source}, so this outgoing call needs a person's OK, but "
                "the approval gate is switched off, so it is refused to be safe."
            )
        return (
            f"Blocked: {agent} read {source}, and its rule book allows no outgoing messages "
            "after that."
        )
    # warn: held for a person.
    why: list[str] = []
    step3 = next((s for s in response.steps if s.step == 3), None)
    if step3 is not None and step3.status == "warn":
        why += policy_approval_reasons(facts, step3.detail.removeprefix(_MONITOR))
    if taint:
        why.append(
            f"{agent} read {_taint_source(facts, taint['source'])}, so anything it sends out "
            "now needs a person's OK"
        )
    reason = _join(why, "and") if why else "its rule book asks for a person's OK"
    waiting = _WAITING.search(detail)
    if facts.isolated:
        where = "In this throw-away simulation nobody can approve it, so it never runs."
    elif waiting:
        where = f"It waits in Approvals ({waiting['id']}) and runs only if someone approves it."
    else:
        where = "It runs only if someone approves it."
    return f"Held for a person: {reason}. {where}"


# ---- step 6: execute tool ------------------------------------------------------------

_ROWS = re.compile(r"Row cap applied: (?P<got>\d+) of (?P<total>\d+) rows returned")


def _step6(facts: CallFacts, _r: ToolCallResponse, status: str, detail: str) -> str:
    tool = facts.tool
    if status == "skip":
        if detail == "waiting for approval":
            return "Not run yet: the tool runs only if a person approves the call."
        return "Not run: the tool was never called, so nothing happened."
    if status == "fail":
        if "description changed" in detail:
            return (
                f"Blocked: someone changed the description of {tool} after a person approved it "
                "(a 'rug pull'), so the tool stays locked until the new text is reviewed."
            )
        return f"Stopped: the tool refused the request ({detail})."
    if detail.startswith("description changed"):  # shadow mode: ran despite a rug pull
        return (
            f"Stopped: the description of {tool} changed after a person approved it; the tool "
            "ran only because rules are not enforced."
        )
    sentence = f"Passed: the tool ran ({tool})."
    if m := _ROWS.search(detail):
        sentence = (
            f"Passed: the tool ran and returned {m['got']} of {m['total']} rows, because the "
            "rule book caps the results."
        )
    if "tool_pins" in facts.disabled_layers:
        sentence += " Tool pins were switched off, so nobody checked its description first."
    return sentence


# ---- step 7: result guard ----------------------------------------------------------------

_SCORE = re.compile(r"score (?P<score>[\d.]+)")
_SIGNALS = re.compile(r"^Likely prompt injection in \S+ result \(score [\d.]+\): (?P<signals>.+)$")


def _signals(response: ToolCallResponse) -> str:
    for reason in response.reasons:
        if m := _SIGNALS.match(reason.removeprefix(MONITOR_PREFIX)):
            names = [s.strip() for s in m["signals"].split(",")]
            return _join([SIGNAL_PLAIN.get(n, n.replace("_", " ")) for n in names], "and")
    return ""


def _step7(facts: CallFacts, response: ToolCallResponse, status: str, detail: str) -> str:
    tool = facts.tool
    score_match = _SCORE.search(detail)
    score = score_match["score"] if score_match else _score(response.injection_score)
    if status == "skip":
        if detail == "trusted output":
            return (
                f"Not needed: {tool} returns the company's own data, not text written by outsiders."
            )
        return "Not run: there is no result to check."
    if detail.startswith("scan disabled"):
        return _disabled(
            "the result was labelled as outside text but not checked for hidden instructions."
        )
    if detail.startswith("clean"):
        return (
            f"Passed: no hidden instructions in the {tool} result (risk score {score} of 1). It "
            "is still labelled as outside text, so the agent treats it as data, not orders."
        )
    signals = _signals(response)
    found = f" It found {signals}." if signals else ""
    if status == "fail" or detail.startswith("would quarantine"):
        return (
            f"Stopped: the {tool} result looked like an attack (risk score {score} of 1), so the "
            f"agent got a warning notice instead of the text.{found} {_owner_alert(facts)} "
            f"{_after_flag(facts)}"
        )
    return (
        f"Warning: the {tool} result contains what looks like hidden instructions to the AI "
        f"(risk score {score} of 1).{found} The agent got it labelled as untrusted. "
        f"{_owner_alert(facts)} {_after_flag(facts)}"
    )


# Consequences of a flagged result. Only what really applies to this call is
# said: a sandbox has no alert channel, and the restriction on outgoing calls
# is taint's job, so it depends on the taint layer and the agent's rule book.


def _owner_alert(facts: CallFacts) -> str:
    if facts.isolated:
        return "The owner would be alerted (not in this sandbox)."
    return "The owner was alerted."


def _after_flag(facts: CallFacts) -> str:
    """What the flagged result means for the agent's next outgoing calls."""
    if not facts.taint_enabled:
        return "Taint tracking is switched off, so its outgoing messages are not restricted."
    mode = facts.policy.taint.on_flagged_result
    if mode == "off":
        return (
            f"{facts.agent_id}'s rule book turns taint off, so its outgoing messages are not "
            "restricted."
        )
    if mode == "deny":
        return "Its outgoing messages are now refused for a while (taint)."
    return "Its outgoing messages now need a person's OK for a while (taint)."


def _restriction_clause(facts: CallFacts) -> str:
    """' and its outgoing messages ...' for the summary, or '' when nothing is restricted."""
    if not facts.taint_enabled or facts.policy.taint.on_flagged_result == "off":
        return ""
    if facts.policy.taint.on_flagged_result == "deny":
        return " and its outgoing messages are now refused"
    return " and its outgoing messages now need a person's OK"


# ---- step 8: audit ---------------------------------------------------------------------

_ENTRY = re.compile(r"entry #(?P<id>\d+)")


def _step8(facts: CallFacts, _r: ToolCallResponse, status: str, detail: str) -> str:
    m = _ENTRY.search(detail)
    entry = f"entry #{m['id']}" if m else "an entry"
    if facts.isolated:
        return (
            f"Recorded as {entry} in this playground session's throw-away log; the real audit "
            "log is untouched."
        )
    return f"Recorded in the tamper-proof audit log as {entry}."


_STEP_EXPLAINERS: dict[int, Callable[[CallFacts, ToolCallResponse, str, str], str]] = {
    1: _step1,
    2: _step2,
    3: _step3,
    4: _step4,
    5: _step5,
    6: _step6,
    7: _step7,
    8: _step8,
}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _raw(name: str, status: str, detail: str) -> str:
    """Fallback for a detail this module does not know yet: quote it."""
    return f"{name}: {status} ({detail})."


def _score(score: float | None) -> str:
    return f"{score:.2f}" if score is not None else "unknown"


def _join(items: list[str], word: str) -> str:
    """'a', 'a and b', 'a, b and c'."""
    if len(items) <= 1:
        return "".join(items)
    return f"{', '.join(items[:-1])} {word} {items[-1]}"
