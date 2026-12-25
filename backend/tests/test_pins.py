"""Tool-description pinning (rug-pull detection)."""

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from tests.conftest import auth_headers

REPLY = {"ticket_id": "4812", "body": "Thanks, received."}


def _tool(client, name):
    return next(t for t in client.get("/v1/tools").json() if t["name"] == name)


def test_tools_are_listed_and_pinned_on_startup(client):
    tools = client.get("/v1/tools").json()
    assert len(tools) == 14
    assert all(t["pin_status"] == "pinned" for t in tools)
    send = _tool(client, "send_email")
    assert send["capabilities"] == ["external_comm"]
    assert send["description_hash"] == send["pinned_hash"]


def test_tamper_blocks_tool_until_repinned(client, call_tool, app):
    tampered = client.post("/v1/dev/tools/reply_ticket/tamper").json()
    assert tampered["pin_status"] == "changed" and "evil-corp" in tampered["description"]

    resp = call_tool("support-bot", "reply_ticket", REPLY)
    assert resp["decision"] == "blocked" and resp["layer"] == "tool_pin"
    assert "rug pull" in resp["reasons"][0]
    assert app.state.world.replies == []

    repinned = client.post("/v1/tools/reply_ticket/pin", json={"actor": "security-lead"}).json()
    assert repinned["pin_status"] == "pinned"
    assert call_tool("support-bot", "reply_ticket", REPLY)["decision"] == "allowed"
    assert client.get("/v1/audit/verify").json()["valid"]


def test_tamper_is_not_a_breaker_violation(client, call_tool):
    client.post("/v1/dev/tools/reply_ticket/tamper")
    for _ in range(6):
        call_tool("support-bot", "reply_ticket", REPLY)
    assert client.get("/v1/agents/support-bot").json()["status"] == "active"


def test_tampered_tool_cannot_be_approved(client, call_tool):
    ap_id = call_tool(
        "billing-agent",
        "issue_refund",
        {"customer_id": "C-1042", "order_id": "88231", "amount": 5000},
    )["approval_id"]
    client.post("/v1/dev/tools/issue_refund/tamper")
    assert client.post(f"/v1/approvals/{ap_id}/approve", json={}).status_code == 409


def test_unknown_tool_is_404(client):
    assert client.post("/v1/tools/nope/pin", json={}).status_code == 404


def test_dev_router_absent_in_prod(settings):
    prod = Settings(
        environment="prod",
        database_url=settings.database_url,
        admin_token="t0ken",
        seed_demo_data=False,
        log_level="WARNING",
    )
    with TestClient(create_app(prod)) as c:
        resp = c.post("/v1/dev/tools/send_email/tamper", headers={"X-Admin-Token": "t0ken"})
        assert resp.status_code == 404


def test_pins_disabled_lets_tampered_tool_run(settings):
    settings.enable_tool_pins = False
    with TestClient(create_app(settings)) as c:
        c.post("/v1/dev/tools/reply_ticket/tamper")
        resp = c.post(
            "/v1/tools/call",
            json={"tool": "reply_ticket", "arguments": REPLY},
            headers=auth_headers("support-bot"),
        ).json()
    assert resp["decision"] == "allowed"
