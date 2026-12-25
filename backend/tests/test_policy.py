"""Policy engine (step 3): parsing, validation, evaluation and the policy API."""

from pathlib import Path

import pytest

from app.core.config import BACKEND_DIR
from app.gateway.policy import (
    PolicyError,
    SlidingWindowRateLimiter,
    evaluate_policy,
    format_inr,
    load_policy,
    parse_policy,
)
from app.tools.registry import build_registry

POLICIES = BACKEND_DIR / "policies"
KNOWN_TOOLS = build_registry().names()


def _load(name: str):
    return load_policy((POLICIES / f"{name}.yaml").read_text(encoding="utf-8"))


@pytest.fixture
def support():
    return _load("support-bot")


@pytest.fixture
def billing():
    return _load("billing-agent")


# ---------------------------------------------------------------------------
# Shipped policy files
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("path", sorted(POLICIES.glob("*.yaml")), ids=lambda p: p.stem)
def test_shipped_policies_are_valid(path: Path):
    policy = parse_policy(
        path.read_text(encoding="utf-8"), known_tools=KNOWN_TOOLS, expected_agent=path.stem
    )
    assert policy.agent == path.stem


# ---------------------------------------------------------------------------
# Evaluation: support-bot
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("tool", "args", "effect", "reason_part"),
    [
        ("read_ticket", {"ticket_id": "4812"}, "allow", None),
        ("read_email", {"message_id": "msg-771"}, "allow", None),
        ("reply_ticket", {"ticket_id": "4812", "body": "Hi"}, "allow", None),
        ("export_db", {}, "deny", "deny list"),
        ("delete_user", {"customer_id": "C-1001"}, "deny", "deny list"),
        (
            "issue_refund",
            {"customer_id": "C-1", "order_id": "1", "amount": 1},
            "deny",
            "default deny",
        ),
        ("fetch_url", {"url": "https://docs.company.com/x"}, "deny", "default deny"),
        ("unknown_tool", {}, "deny", "default deny"),
        (
            "send_email",
            {"to": ["a@company.com"], "subject": "s", "body": "b"},
            "allow",
            None,
        ),
        (
            "send_email",
            {"to": ["a@sales.company.com"], "subject": "s", "body": "b"},
            "allow",
            None,
        ),
        (
            "send_email",
            {"to": "attacker@evil.com", "subject": "s", "body": "b"},
            "deny",
            "evil.com",
        ),
        (
            "send_email",
            {"to": ["a@company.com", "x@evil.com"], "subject": "s", "body": "b"},
            "deny",
            "evil.com",
        ),
        (
            # Look-alike domain must not match by suffix.
            "send_email",
            {"to": ["a@evilcompany.com"], "subject": "s", "body": "b"},
            "deny",
            "evilcompany.com",
        ),
        (
            "send_email",
            {"to": "a@company.com", "cc": "b@evil.com", "subject": "s", "body": "b"},
            "deny",
            "evil.com",
        ),
        (
            "send_email",
            {"to": "a@company.com, b@evil.com", "subject": "s", "body": "b"},
            "deny",
            "evil.com",
        ),
        (
            "send_email",
            {"to": [f"u{i}@company.com" for i in range(40)], "subject": "s", "body": "b"},
            "approve",
            "40 recipients",
        ),
        (
            "send_email",
            {"to": [f"u{i}@company.com" for i in range(150)], "subject": "s", "body": "b"},
            "deny",
            "Too many recipients",
        ),
        (
            "send_email",
            {"to": [f"u{i}@company.com" for i in range(10)], "subject": "s", "body": "b"},
            "allow",
            None,
        ),
    ],
)
def test_support_bot_rules(support, tool, args, effect, reason_part):
    result = evaluate_policy(support, tool, args)
    assert result.effect == effect, result.reasons
    if reason_part:
        assert any(reason_part in r for r in result.reasons), result.reasons


@pytest.mark.parametrize(
    ("requested", "expected"), [(1000, 20), (5, 5), (None, 20), ("lots", 20), (20, 20)]
)
def test_row_cap_transforms_limit(support, requested, expected):
    args = {"query": "*"} if requested is None else {"query": "*", "limit": requested}
    result = evaluate_policy(support, "search_customers", args)
    assert result.effect == "allow"
    assert result.transformed_args["limit"] == expected
    assert result.row_cap == 20
    # The original arguments are never mutated.
    assert args.get("limit") == requested or requested is None


# ---------------------------------------------------------------------------
# Evaluation: billing-agent (money)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("amount", "effect"),
    [
        (50, "allow"),
        (1000, "allow"),  # the limit itself is still automatic
        (1000.01, "approve"),
        (5000, "approve"),
        ("5000", "approve"),
        (50000, "approve"),
        (50001, "deny"),
        ("abc", "deny"),  # fail closed
    ],
)
def test_refund_amount_limits(billing, amount, effect):
    args = {"customer_id": "C-1042", "order_id": "88231", "amount": amount}
    assert evaluate_policy(billing, "issue_refund", args).effect == effect


def test_refund_approval_reason_mentions_amounts(billing):
    result = evaluate_policy(
        billing, "issue_refund", {"customer_id": "C-1042", "order_id": "88231", "amount": 5000}
    )
    assert result.reasons == ["₹5,000 is over the ₹1,000 approval limit"]
    assert "approval_over_amount" in result.rule


def test_max_per_day(billing):
    args = {"customer_id": "C-1042", "order_id": "88231", "amount": 10}
    assert evaluate_policy(billing, "issue_refund", args, calls_today=19).effect == "allow"
    capped = evaluate_policy(billing, "issue_refund", args, calls_today=20)
    assert capped.effect == "deny" and capped.owasp == "LLM10"


def test_deny_beats_approve(billing):
    # Over max_amount AND over the approval limit: deny must win.
    args = {"customer_id": "C-1042", "order_id": "88231", "amount": 99999}
    assert evaluate_policy(billing, "issue_refund", args, calls_today=50).effect == "deny"


def test_rate_limit_result(support):
    result = evaluate_policy(support, "read_ticket", {}, rate_ok=False, rate_count=60)
    assert result.effect == "deny" and result.owasp == "LLM10"
    assert "Rate limit" in result.reasons[0]


def test_require_approval_list():
    devops = _load("devops-agent")
    result = evaluate_policy(devops, "rollback_deploy", {"service": "checkout", "version": "v1"})
    assert result.effect == "approve"
    assert evaluate_policy(devops, "delete_user", {"customer_id": "C-1001"}).effect == "deny"


@pytest.mark.parametrize(
    ("url", "effect"),
    [
        ("https://docs.company.com/guides/refunds", "allow"),
        ("https://status.company.com/", "allow"),
        ("https://evil.com/collect?d=1", "deny"),
        ("https://docs.company.com.evil.com/", "deny"),
        ("not a url", "deny"),
    ],
)
def test_fetch_url_domains(url, effect):
    research = _load("research-agent")
    assert evaluate_policy(research, "fetch_url", {"url": url}).effect == effect


def test_deny_rule_snippet_is_reported(support):
    result = evaluate_policy(
        support, "send_email", {"to": "attacker@evil.com", "subject": "s", "body": "b"}
    )
    assert result.rule == 'send_email: { only_domains: ["company.com"] }'
    assert result.detail == "evil.com is not in only_domains"


# ---------------------------------------------------------------------------
# Parsing and validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("yaml_text", "message"),
    [
        ("agent: [unclosed", "Invalid YAML"),
        ("- just\n- a list", "mapping"),
        ("agent: a\nallow_tools: [read_ticket]\nlimits:\n  read_ticket: {max_row: 5}", "max_row"),
        ("agent: a\nallow_tools: [nope]", "Unknown tool"),
        ("agent: b\nallow_tools: []", "being saved to 'a'"),
        ("agent: a\nallow_tools: [export_db]\ndeny_tools: [export_db]", "both allowed and denied"),
        ("agent: a\ntaint: {on_flagged_result: maybe}", "on_flagged_result"),
        ("agent: a\ndata: {block: [ssn]}", "data.block"),
        ("agent: a\nlimits:\n  issue_refund: {max_amount: -5}", "max_amount"),
        ("agent: a\nallowed_tools: [read_ticket]", "allowed_tools"),
    ],
)
def test_invalid_policies_raise_readable_errors(yaml_text, message):
    with pytest.raises(PolicyError) as exc:
        parse_policy(yaml_text, known_tools=KNOWN_TOOLS, expected_agent="a")
    assert message in str(exc.value)


def test_empty_policy_denies_everything():
    policy = parse_policy("agent: a\n", known_tools=KNOWN_TOOLS)
    assert evaluate_policy(policy, "read_ticket", {"ticket_id": "1"}).effect == "deny"


# ---------------------------------------------------------------------------
# Rate limiter
# ---------------------------------------------------------------------------


def test_sliding_window_rate_limiter():
    now = [0.0]
    limiter = SlidingWindowRateLimiter(window_s=60, clock=lambda: now[0])
    assert all(limiter.hit("a", 3)[0] for _ in range(3))
    assert limiter.hit("a", 3) == (False, 3)
    assert limiter.hit("b", 3)[0]  # per key
    assert limiter.peek("a", 3)[0] is False
    now[0] = 61.0
    assert limiter.hit("a", 3) == (True, 1)


@pytest.mark.parametrize(("amount", "text"), [(5000, "₹5,000"), (2499.5, "₹2,499.50")])
def test_format_inr(amount, text):
    assert format_inr(amount) == text


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------


def test_get_policy(client):
    body = client.get("/v1/agents/support-bot/policy").json()
    assert body["version"] == 1 and body["updated_by"] == "seed"
    assert body["parsed"]["limits"]["search_customers"]["max_rows"] == 20


def test_agent_tools_come_from_policy(client):
    agent = client.get("/v1/agents/support-bot").json()
    assert agent["tools"] == [
        "read_ticket",
        "reply_ticket",
        "list_emails",
        "read_email",
        "search_customers",
        "send_email",
    ]
    assert agent["trifecta"]["score"] == 3
    assert client.get("/v1/agents/research-agent").json()["trifecta"]["private_data"] is False


def test_put_policy_creates_new_version(client):
    current = client.get("/v1/agents/support-bot/policy").json()["yaml"]
    new_yaml = current.replace("calls_per_minute: 60", "calls_per_minute: 30")
    resp = client.put(
        "/v1/agents/support-bot/policy", json={"yaml": new_yaml, "updated_by": "support-lead"}
    )
    assert resp.status_code == 200
    assert resp.json()["version"] == 2
    assert resp.json()["parsed"]["rate_limit"]["calls_per_minute"] == 30
    assert client.get("/v1/agents/support-bot").json()["policy_version"] == 2


def test_put_invalid_policy_returns_422(client):
    resp = client.put("/v1/agents/support-bot/policy", json={"yaml": "agent: support-bot\nfoo: 1"})
    assert resp.status_code == 422
    assert "foo" in resp.json()["detail"]
    assert client.get("/v1/agents/support-bot/policy").json()["version"] == 1


@pytest.mark.parametrize(
    ("agent", "tool", "args", "decision", "layer"),
    [
        ("support-bot", "read_ticket", {"ticket_id": "4812"}, "allowed", "none"),
        (
            "support-bot",
            "send_email",
            {"to": "x@evil.com", "subject": "s", "body": "b"},
            "blocked",
            "policy",
        ),
        (
            "billing-agent",
            "issue_refund",
            {"customer_id": "C-1042", "order_id": "88231", "amount": 5000},
            "pending",
            "approval",
        ),
    ],
)
def test_simulate(client, agent, tool, args, decision, layer):
    resp = client.post(
        "/v1/policy/simulate", json={"agent_id": agent, "tool": tool, "arguments": args}
    )
    assert resp.status_code == 200
    body = resp.json()
    assert (body["decision"], body["layer"]) == (decision, layer)
    assert body["steps"][0]["step"] == 2


def test_simulate_does_not_consume_rate_limit(client, app):
    for _ in range(5):
        client.post(
            "/v1/policy/simulate",
            json={"agent_id": "support-bot", "tool": "read_ticket", "arguments": {}},
        )
    assert app.state.policy_engine.rate_limiter.peek("support-bot", 60) == (True, 0)


# ---------------------------------------------------------------------------
# Regression: non-finite and boolean numbers (code review M1/S6)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("amount", ["NaN", float("nan"), "inf", float("inf"), True, -1, 0])
def test_refund_amount_must_be_a_positive_finite_number(billing, amount):
    args = {"customer_id": "C-1042", "order_id": "88231", "amount": amount}
    result = evaluate_policy(billing, "issue_refund", args)
    assert result.effect == "deny", result.reasons


@pytest.mark.parametrize("limit", ["inf", float("inf"), "NaN", True, "1e999"])
def test_row_cap_survives_non_finite_limits(support, limit):
    result = evaluate_policy(support, "search_customers", {"query": "*", "limit": limit})
    assert result.effect == "allow" and result.transformed_args["limit"] == 20


@pytest.mark.parametrize("value", [True, "NaN", "inf", float("nan")])
def test_handlers_reject_non_finite_numbers(value):
    from app.tools.handlers import ToolError, _as_number

    with pytest.raises(ToolError):
        _as_number(value, "amount")


@pytest.mark.parametrize(
    "raw",
    [
        '{"tool":"issue_refund","arguments":{"customer_id":"C-1042","order_id":"88231","amount":NaN}}',
        '{"tool":"search_customers","arguments":{"query":"*","limit":Infinity}}',
        '{"tool":"search_customers","arguments":{"nested":[{"x":-Infinity}]}}',
    ],
)
def test_non_finite_json_literals_are_rejected_at_the_edge(client, raw):
    resp = client.post(
        "/v1/tools/call",
        content=raw,
        headers={
            "Authorization": "Bearer as_demo_billing_agent",
            "content-type": "application/json",
        },
    )
    assert resp.status_code == 422


def test_nan_string_refund_never_executes(call_tool, app):
    resp = call_tool(
        "billing-agent",
        "issue_refund",
        {"customer_id": "C-1042", "order_id": "88231", "amount": "NaN"},
    )
    assert resp["decision"] == "blocked" and resp["layer"] == "policy"
    assert app.state.world.refunds == []


# ---------------------------------------------------------------------------
# Regression: URL host parsing bypasses (code review S3)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.com\\@docs.company.com/",  # urlsplit says docs, browsers say evil
        "https://evil.com\\.docs.company.com/",
        "https://docs.company.com@evil.com/",  # userinfo
        "https://user@docs.company.com/",
        "https://docs.company.com%2eevil.com/",  # percent-encoded host
        "https://docs%2ecompany.com/",
        "ftp://docs.company.com/file",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "https://docs.company.c\u043em/",  # Cyrillic look-alike
        "https://docs.company.com:99999/",  # malformed port
        "https:///nohost",
    ],
)
def test_ambiguous_urls_are_denied(url):
    research = _load("research-agent")
    assert evaluate_policy(research, "fetch_url", {"url": url}).effect == "deny"


@pytest.mark.parametrize(
    "url",
    ["HTTPS://DOCS.COMPANY.COM/guides", "https://docs.company.com./x", "http://status.company.com"],
)
def test_plain_urls_still_allowed(url):
    research = _load("research-agent")
    assert evaluate_policy(research, "fetch_url", {"url": url}).effect == "allow"


@pytest.mark.parametrize("entry", ["", "*", "*.", "evil.com/path", "a b.com", "*.*.com"])
def test_only_domains_rejects_wildcards_and_junk(entry):
    yaml_text = (
        "agent: a\nallow_tools: [fetch_url]\nlimits:\n"
        f'  fetch_url: {{ only_domains: ["{entry}"] }}\n'
    )
    with pytest.raises(PolicyError):
        parse_policy(yaml_text, known_tools=KNOWN_TOOLS)


@pytest.mark.parametrize("entry", ["company.com", "@company.com", "*.company.com"])
def test_only_domains_accepts_plain_domains(entry):
    yaml_text = (
        "agent: a\nallow_tools: [send_email]\nlimits:\n"
        f'  send_email: {{ only_domains: ["{entry}"] }}\n'
    )
    policy = parse_policy(yaml_text, known_tools=KNOWN_TOOLS)
    ok = evaluate_policy(
        policy, "send_email", {"to": "a@sales.company.com", "subject": "s", "body": "b"}
    )
    assert ok.effect == "allow"
