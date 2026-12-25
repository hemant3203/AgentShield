"""Circuit breaker (step 2) and the kill-switch endpoints."""

import json

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db.models import Agent, AuditEntry
from app.main import create_app
from tests.conftest import auth_headers

DELETE = {"customer_id": "C-1001"}


def _step2(resp):
    return next(s for s in resp["steps"] if s["step"] == 2)


def test_breaker_counts_and_freezes_at_limit(call_tool, db, app):
    first = call_tool("devops-agent", "delete_user", DELETE)
    assert _step2(first)["detail"] == "closed (0/5)"
    for _ in range(3):
        call_tool("devops-agent", "delete_user", DELETE)
    fifth = call_tool("devops-agent", "delete_user", DELETE)
    assert _step2(fifth)["detail"] == "closed (4/5)"
    assert fifth["layer"] == "policy"  # the 5th call itself was blocked by policy

    agent = db.get(Agent, "devops-agent")
    db.refresh(agent)
    assert agent.status == "frozen" and "5 violations in 10 minutes" in agent.frozen_reason

    # Even an allowed tool is now blocked at step 2.
    after = call_tool("devops-agent", "get_service_status", {"service": "checkout"})
    assert after["decision"] == "blocked" and after["layer"] == "breaker"
    assert _step2(after)["status"] == "fail"

    freeze = db.scalar(select(AuditEntry).where(AuditEntry.tool == "admin.freeze"))
    assert json.loads(freeze.arguments)["actor"] == "circuit-breaker"
    assert app.state.gateway.notifier.sent[-1]["event"] == "agent_frozen"


def test_tool_errors_and_breaker_blocks_are_not_violations(call_tool, db):
    for _ in range(6):
        call_tool("devops-agent", "get_service_status", {})  # missing argument -> tool error
    assert db.get(Agent, "devops-agent").status == "active"


def test_unfreeze_resets_the_count(call_tool, client):
    for _ in range(5):
        call_tool("devops-agent", "delete_user", DELETE)
    assert client.get("/v1/agents/devops-agent").json()["status"] == "frozen"
    body = client.post("/v1/agents/devops-agent/unfreeze", json={"actor": "sre-lead"}).json()
    assert body["status"] == "active" and body["frozen_reason"] is None
    resp = call_tool("devops-agent", "get_service_status", {"service": "checkout"})
    assert resp["decision"] == "allowed" and _step2(resp)["detail"] == "closed (0/5)"


def test_manual_freeze_and_freeze_all(client, call_tool):
    body = client.post(
        "/v1/agents/support-bot/freeze", json={"reason": "suspicious", "actor": "dashboard"}
    ).json()
    assert body["status"] == "frozen" and body["frozen_reason"] == "suspicious"
    resp = call_tool("support-bot", "read_ticket", {"ticket_id": "1"})
    assert resp["layer"] == "breaker" and resp["reasons"] == ["Agent is frozen: suspicious"]

    all_frozen = client.post("/v1/agents/freeze-all", json={"reason": "incident"}).json()
    assert all_frozen["frozen"] == sorted(
        ["support-bot", "billing-agent", "research-agent", "devops-agent"]
    )
    events = client.get("/v1/audit/verify").json()
    assert events["valid"] and events["entries"] >= 5
    assert client.post("/v1/agents/nope/freeze", json={}).status_code == 404


def test_breaker_disabled_never_trips_but_kill_switch_works(settings):
    settings.enable_breaker = False
    with TestClient(create_app(settings)) as c:
        for _ in range(7):
            resp = c.post(
                "/v1/tools/call",
                json={"tool": "delete_user", "arguments": DELETE},
                headers=auth_headers("devops-agent"),
            ).json()
        assert _step2(resp)["status"] == "skip"
        assert c.get("/v1/agents/devops-agent").json()["status"] == "active"
        c.post("/v1/agents/devops-agent/freeze", json={})
        resp = c.post(
            "/v1/tools/call",
            json={"tool": "get_service_status", "arguments": {"service": "x"}},
            headers=auth_headers("devops-agent"),
        ).json()
        assert resp["layer"] == "breaker"
