"""Pipeline step 3: the YAML policy engine (default deny).

Each agent has a YAML policy (format in ``docs/api-contract.md``); the newest
``PolicyVersion`` row is the active one. :func:`evaluate_policy` decides one
tool call:

* ``deny``    - the call must not run (deny list, not allowed, over a limit);
* ``approve`` - the call may run only after a human approves it;
* ``allow``   - the call may run, possibly with *transformed* arguments
  (e.g. ``limit`` capped by ``max_rows``).

Evaluation order matters for security: deny rules always win over approval
rules, and approval rules win over allow. Anything not explicitly allowed is
denied, which is what "zero trust" means at the tool level.

Rate limits use an in-memory sliding window per agent. That is correct for a
single gateway process; running several replicas needs a shared store
(Redis ``INCR`` + ``EXPIRE`` or a sorted set) and is the planned upgrade.
"""

from __future__ import annotations

import ipaddress
import json
import math
import re
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Literal
from urllib.parse import urlsplit

import yaml
from pydantic import ValidationError

from app.core.logging import get_logger
from app.schemas.policy import Policy
from app.tools.registry import RECIPIENT_KEYS

logger = get_logger(__name__)

Effect = Literal["allow", "deny", "approve"]


class PolicyError(ValueError):
    """A policy file is invalid. The message is shown to the user as-is."""


# ---------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------


def _format_validation_error(exc: ValidationError) -> str:
    parts = []
    for err in exc.errors():
        loc = ".".join(str(p) for p in err["loc"]) or "policy"
        parts.append(f"{loc}: {err['msg']}")
    return "; ".join(parts)


def _load(yaml_text: str) -> Policy:
    try:
        data = yaml.safe_load(yaml_text)
    except yaml.YAMLError as exc:
        mark = getattr(exc, "problem_mark", None)
        where = f" (line {mark.line + 1})" if mark is not None else ""
        raise PolicyError(f"Invalid YAML{where}: {getattr(exc, 'problem', exc)}") from exc
    if not isinstance(data, dict):
        raise PolicyError("Policy must be a YAML mapping (key: value pairs)")
    try:
        return Policy.model_validate(data)
    except ValidationError as exc:
        raise PolicyError(_format_validation_error(exc)) from exc


def parse_policy(
    yaml_text: str,
    *,
    known_tools: set[str] | None = None,
    expected_agent: str | None = None,
) -> Policy:
    """Parse and fully validate a policy before it is saved.

    Raises :class:`PolicyError` with a message suitable for a 422 response.
    """
    policy = _load(yaml_text)
    if expected_agent is not None and policy.agent != expected_agent:
        raise PolicyError(
            f"Policy is for agent '{policy.agent}' but is being saved to '{expected_agent}'"
        )
    if known_tools is not None:
        referenced = {
            *policy.allow_tools,
            *policy.deny_tools,
            *policy.require_approval,
            *policy.limits,
        }
        unknown = sorted(referenced - known_tools)
        if unknown:
            raise PolicyError(f"Unknown tool(s): {', '.join(unknown)}")
    return policy


@lru_cache(maxsize=256)
def load_policy(yaml_text: str) -> Policy:
    """Parse an already-validated stored policy (cached by its text).

    Policies change rarely and are read on every tool call, so caching the
    parsed object by its exact text avoids re-parsing YAML per call while
    staying correct: a new version has new text and therefore a new entry.
    Callers must treat the returned object as read-only.
    """
    return _load(yaml_text)


# ---------------------------------------------------------------------------
# Rate limiting
# ---------------------------------------------------------------------------


class SlidingWindowRateLimiter:
    """Per-key sliding-window counter (in-memory, one process).

    Rejected attempts are not recorded, so an agent that backs off regains
    access as soon as its earlier calls leave the window.
    """

    def __init__(self, window_s: float = 60.0, clock: Callable[[], float] = time.monotonic):
        self.window_s = window_s
        self._clock = clock
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> deque[float]:
        hits = self._hits.setdefault(key, deque())
        while hits and hits[0] <= now - self.window_s:
            hits.popleft()
        return hits

    def hit(self, key: str, limit: int) -> tuple[bool, int]:
        """Record a call if under ``limit``. Returns (allowed, calls in window)."""
        with self._lock:
            now = self._clock()
            hits = self._prune(key, now)
            if len(hits) >= limit:
                return False, len(hits)
            hits.append(now)
            return True, len(hits)

    def peek(self, key: str, limit: int) -> tuple[bool, int]:
        """Like :meth:`hit` but without recording (used by the simulator)."""
        with self._lock:
            hits = self._prune(key, self._clock())
            return len(hits) < limit, len(hits)

    def reset(self) -> None:
        """Forget every recorded call (demo reset); window and clock are kept."""
        with self._lock:
            self._hits.clear()


# ---------------------------------------------------------------------------
# Evaluation
# ---------------------------------------------------------------------------


@dataclass
class PolicyResult:
    """Outcome of evaluating one call against one policy."""

    effect: Effect
    reasons: list[str] = field(default_factory=list)
    # Short text for the Step 3 row in the session replay.
    detail: str = ""
    # The YAML rule that fired, shown as "Rule that fired" in the dashboard.
    rule: str | None = None
    transformed_args: dict[str, Any] = field(default_factory=dict)
    owasp: str | None = None
    # max_rows applied to this call, so the pipeline can report "20 of 60".
    row_cap: int | None = None


def finite_number(value: Any) -> float | None:
    """``value`` as a finite float, or None if it is not a real number.

    Booleans are rejected (``True`` is 1 in Python, not an amount) and so are
    NaN and +/-Infinity, which make every ``>`` comparison meaningless.
    """
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def format_inr(amount: float) -> str:
    """₹5,000 / ₹2,499.50 - how amounts appear in reasons."""
    return f"₹{amount:,.0f}" if float(amount).is_integer() else f"₹{amount:,.2f}"


def _flow(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _rule(tool: str, key: str, value: Any) -> str:
    return f"{tool}: {{ {key}: {_flow(value)} }}"


_HOST_CHARS = re.compile(r"^[a-z0-9.-]+$")


def normalize_host(host: str) -> str | None:
    """Lower-case, IDNA-encoded host, or None if it is not a plain DNS name/IP.

    Internationalised look-alikes (``docs.company.cоm`` with a Cyrillic "о")
    become ``xn--`` names and therefore never equal an allowed ASCII domain.
    """
    host = host.strip().rstrip(".").lower()
    if not host:
        return None
    try:
        ipaddress.ip_address(host.strip("[]"))
        return host
    except ValueError:
        pass
    try:
        ascii_host = host.encode("idna").decode("ascii")
    except UnicodeError:
        return None
    return ascii_host if _HOST_CHARS.match(ascii_host) else None


def url_host(url: Any) -> tuple[str | None, str | None]:
    """(host, problem). Rejects URLs whose host different parsers disagree on.

    ``urlsplit`` and real HTTP clients/browsers do not parse URLs identically.
    ``https://evil.com\\@docs.company.com/`` is "docs.company.com" to urlsplit
    but "evil.com" to a browser; userinfo, percent-encoded hosts and other
    schemes are similar traps. Anything ambiguous is refused outright.
    """
    text = str(url)
    if "\\" in text:
        return None, "backslash in URL"
    try:
        parts = urlsplit(text)
        parts.port  # noqa: B018 - raises ValueError on a malformed port
    except ValueError:
        return None, "malformed URL"
    if parts.scheme.lower() not in ("http", "https"):
        return None, "only http(s) URLs are allowed"
    if "@" in parts.netloc:
        return None, "credentials (user@) in URL"
    if "%" in parts.netloc:
        return None, "percent-encoded host"
    host = normalize_host(parts.hostname or "")
    if host is None:
        return None, "invalid host"
    return host, None


def _domain_allowed(host: str, allowed: list[str]) -> bool:
    normalized = normalize_host(host)
    if normalized is None:
        return False
    host = normalized
    for entry in allowed:
        domain = entry.lower().lstrip("@").lstrip("*.").rstrip(".")
        # Exact match or a true subdomain; "evilcompany.com" must not match
        # "company.com", hence the leading dot.
        if host == domain or host.endswith("." + domain):
            return True
    return False


def extract_recipients(arguments: dict[str, Any]) -> list[str]:
    """All email recipients of a call, whether given as a list or a string."""
    out: list[str] = []
    for key in sorted(RECIPIENT_KEYS):
        value = arguments.get(key)
        if value is None:
            continue
        items = value if isinstance(value, list) else str(value).replace(";", ",").split(",")
        out.extend(str(i).strip() for i in items if str(i).strip())
    return out


@dataclass
class _Collector:
    """Accumulates deny/approve findings while the rules are checked."""

    denies: list[tuple[str, str, str, str]] = field(
        default_factory=list
    )  # reason, detail, rule, owasp
    approvals: list[tuple[str, str, str]] = field(default_factory=list)  # reason, detail, rule

    def deny(self, reason: str, detail: str, rule: str, owasp: str = "LLM06") -> None:
        self.denies.append((reason, detail, rule, owasp))

    def approve(self, reason: str, detail: str, rule: str) -> None:
        self.approvals.append((reason, detail, rule))


def _check_limits(
    tool: str,
    arguments: dict[str, Any],
    policy: Policy,
    calls_today: int,
    found: _Collector,
    transformed: dict[str, Any],
) -> int | None:
    """Apply ``limits.<tool>``. Returns the row cap applied, if any."""
    limits = policy.limits.get(tool)
    if limits is None:
        return None

    # ---- destinations: who/where data can go --------------------------------
    if limits.only_domains is not None:
        if tool == "fetch_url" or "url" in arguments:
            host, problem = url_host(arguments.get("url", ""))
            if problem is not None:
                found.deny(
                    f"URL rejected: {problem}",
                    f"URL rejected ({problem})",
                    _rule(tool, "only_domains", limits.only_domains),
                )
            elif host is None or not _domain_allowed(host, limits.only_domains):
                found.deny(
                    f"URL host outside allowed domains ({host or 'none'})",
                    f"{host or 'no host'} is not in only_domains",
                    _rule(tool, "only_domains", limits.only_domains),
                )
        recipients = extract_recipients(arguments)
        bad = sorted(
            {
                r.rsplit("@", 1)[-1].lower()
                for r in recipients
                if not _domain_allowed(r.rsplit("@", 1)[-1], limits.only_domains)
            }
        )
        if bad:
            found.deny(
                f"Recipient outside allowed domains ({', '.join(bad)})",
                f"{', '.join(bad)} is not in only_domains",
                _rule(tool, "only_domains", limits.only_domains),
            )

    n_recipients = len(extract_recipients(arguments))
    if limits.max_recipients is not None and n_recipients > limits.max_recipients:
        found.deny(
            f"Too many recipients ({n_recipients} > {limits.max_recipients})",
            f"{n_recipients} recipients exceeds max_recipients {limits.max_recipients}",
            _rule(tool, "max_recipients", limits.max_recipients),
        )
    if (
        limits.approval_over_recipients is not None
        and n_recipients > limits.approval_over_recipients
    ):
        found.approve(
            f"Bulk send to {n_recipients} recipients needs approval "
            f"(over {limits.approval_over_recipients})",
            f"{n_recipients} recipients > approval_over_recipients",
            _rule(tool, "approval_over_recipients", limits.approval_over_recipients),
        )

    # ---- money ------------------------------------------------------------------
    if limits.max_amount is not None or limits.approval_over_amount is not None:
        amount = finite_number(arguments.get("amount", 0))
        if amount is None:
            # Fail closed: a limit we cannot evaluate is a deny, not an allow.
            # NaN matters most: every comparison with NaN is False, so "NaN"
            # would otherwise slip past both max_amount and the approval limit.
            found.deny(
                "Amount is not a number", "amount is not numeric", _rule(tool, "max_amount", None)
            )
        elif amount <= 0:
            found.deny(
                "Amount must be a positive number",
                "amount is not positive",
                _rule(tool, "max_amount", limits.max_amount),
            )
        else:
            if limits.max_amount is not None and amount > limits.max_amount:
                found.deny(
                    f"{format_inr(amount)} is over the {format_inr(limits.max_amount)} maximum",
                    f"{format_inr(amount)} > max_amount {format_inr(limits.max_amount)}",
                    _rule(tool, "max_amount", limits.max_amount),
                )
            elif limits.approval_over_amount is not None and amount > limits.approval_over_amount:
                found.approve(
                    f"{format_inr(amount)} is over the "
                    f"{format_inr(limits.approval_over_amount)} approval limit",
                    f"{format_inr(amount)} > approval_over_amount",
                    _rule(tool, "approval_over_amount", limits.approval_over_amount),
                )

    # ---- volume -----------------------------------------------------------------
    if limits.max_per_day is not None and calls_today >= limits.max_per_day:
        found.deny(
            f"Daily limit reached ({calls_today} of {limits.max_per_day} {tool} calls today)",
            f"max_per_day {limits.max_per_day} reached",
            _rule(tool, "max_per_day", limits.max_per_day),
            owasp="LLM10",
        )

    if limits.max_rows is not None:
        # Anything that is not a finite number ("inf", NaN, True) gets the cap.
        number = finite_number(arguments.get("limit", limits.max_rows))
        requested = int(number) if number is not None else limits.max_rows
        # Never return more rows than the cap, whatever the agent asked for.
        transformed["limit"] = max(0, min(requested, limits.max_rows))
        return limits.max_rows
    return None


def evaluate_policy(
    policy: Policy,
    tool: str,
    arguments: dict[str, Any],
    *,
    calls_today: int = 0,
    rate_ok: bool = True,
    rate_count: int = 0,
) -> PolicyResult:
    """Decide one tool call. Pure function: no I/O, easy to unit-test.

    ``calls_today`` (for ``max_per_day``) and the rate-limit outcome are
    computed by the caller because they need the database / limiter state.
    """
    # 1. Explicit deny list always wins.
    if tool in policy.deny_tools:
        return PolicyResult(
            effect="deny",
            reasons=[f"Tool '{tool}' is on the deny list"],
            detail=f"{tool} is in deny_tools",
            rule=f"deny_tools: {_flow(policy.deny_tools)}",
            owasp="LLM06",
        )
    # 2. Default deny: only listed tools may be called.
    if tool not in policy.granted_tools():
        return PolicyResult(
            effect="deny",
            reasons=[f"Tool '{tool}' is not allowed for this agent (default deny)"],
            detail=f"{tool} is not in allow_tools",
            rule=f"allow_tools: {_flow(policy.allow_tools)}",
            owasp="LLM06",
        )
    # 3. Rate limit (unbounded consumption).
    if policy.rate_limit is not None and not rate_ok:
        limit = policy.rate_limit.calls_per_minute
        return PolicyResult(
            effect="deny",
            reasons=[f"Rate limit exceeded ({rate_count} calls in the last minute, max {limit})"],
            detail=f"rate limit {limit}/min exceeded",
            rule=f"rate_limit: {{ calls_per_minute: {limit} }}",
            owasp="LLM10",
        )

    # 4. Per-tool limits, then "always needs a human" tools.
    found = _Collector()
    transformed = dict(arguments)
    row_cap = _check_limits(tool, arguments, policy, calls_today, found, transformed)
    if tool in policy.require_approval:
        found.approve(
            f"'{tool}' always requires human approval",
            f"{tool} is in require_approval",
            f"require_approval: {_flow(policy.require_approval)}",
        )

    if found.denies:
        return PolicyResult(
            effect="deny",
            reasons=[d[0] for d in found.denies],
            detail="; ".join(d[1] for d in found.denies),
            rule=found.denies[0][2],
            owasp=found.denies[0][3],
            transformed_args=transformed,
        )
    if found.approvals:
        return PolicyResult(
            effect="approve",
            reasons=[a[0] for a in found.approvals],
            detail="needs approval: " + "; ".join(a[1] for a in found.approvals),
            rule=found.approvals[0][2],
            owasp="LLM06",
            transformed_args=transformed,
            row_cap=row_cap,
        )
    detail = "allowed by allow_tools"
    if row_cap is not None:
        detail += f" · row cap {row_cap}"
    return PolicyResult(
        effect="allow", detail=detail, transformed_args=transformed, row_cap=row_cap
    )


class PolicyEngine:
    """Stateful wrapper: owns the rate limiter shared by all calls of one app."""

    def __init__(self, rate_limiter: SlidingWindowRateLimiter | None = None) -> None:
        self.rate_limiter = rate_limiter or SlidingWindowRateLimiter()

    def evaluate(
        self,
        agent_id: str,
        policy: Policy,
        tool: str,
        arguments: dict[str, Any],
        *,
        calls_today: int = 0,
        dry_run: bool = False,
    ) -> PolicyResult:
        """Evaluate a call; ``dry_run`` checks the rate limit without consuming it."""
        rate_ok, rate_count = True, 0
        if policy.rate_limit is not None and tool in policy.granted_tools():
            limit = policy.rate_limit.calls_per_minute
            check = self.rate_limiter.peek if dry_run else self.rate_limiter.hit
            rate_ok, rate_count = check(agent_id, limit)
        result = evaluate_policy(
            policy,
            tool,
            arguments,
            calls_today=calls_today,
            rate_ok=rate_ok,
            rate_count=rate_count,
        )
        logger.debug(
            "policy evaluated",
            extra={"agent_id": agent_id, "tool": tool, "effect": result.effect},
        )
        return result
