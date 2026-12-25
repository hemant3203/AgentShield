"""Human approval gate (step 5): holding, approving, denying, expiring, polling."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db.models import Agent, Approval, AuditEntry
from app.main import create_app
from tests.conftest import auth_headers

REFUND = {"customer_id": "C-1042", "order_id": "88231"}
REASON = "Customer reports a double charge on order #88231."


def _refund(call_tool, amount, session_id="s-4790"):
    return call_tool(
        "billing-agent", "issue_refund", {**REFUND, "amount": amount}, session_id, REASON
    )


def test_small_refund_runs_automatically(call_tool, app):
    resp = _refund(call_tool, 50)
    assert resp["decision"] == "allowed" and resp["status"] == "ok"
    assert resp["result"]["amount"] == 50
    assert len(app.state.world.refunds) == 1


def test_large_refund_waits_for_a_human(call_tool, client, app):
    resp = _refund(call_tool, 5000)
    assert resp["decision"] == "pending" and resp["status"] == "pending_approval"
    assert resp["layer"] == "approval" and resp["approval_id"].startswith("ap_")
    assert resp["result"] is None and app.state.world.refunds == []
    steps = {s["step"]: s for s in resp["steps"]}
    assert steps[5]["status"] == "warn" and resp["approval_id"] in steps[5]["detail"]

    approval = client.get(f"/v1/approvals/{resp['approval_id']}").json()
    assert approval["status"] == "pending" and approval["agent_tier"] == "T3"
    assert approval["agent_reason"] == REASON
    assert approval["policy_reason"] == "₹5,000 is over the ₹1,000 approval limit"
    assert approval["audit_id"] is None
    texts = [c["text"] for c in approval["checks"]]
    assert "Customer C-1042 and order #88231 exist in the CRM" in texts
    assert "Order #88231 has 2 matching charges of ₹5,000" in texts
    assert "No injection found in this session (highest score 0.00)" in texts
    assert "billing-agent has no violations today" in texts
    # The owner is told a decision is needed.
    assert app.state.gateway.notifier.sent[-1]["event"] == "approval_requested"


def test_approve_executes_once_and_poll_returns_result(call_tool, client, app):
    pending = _refund(call_tool, 5000)
    ap_id = pending["approval_id"]
    poll = client.get(f"/v1/tools/calls/{ap_id}", headers=auth_headers("billing-agent")).json()
    assert poll["status"] == "pending_approval" and poll["call_id"] == pending["call_id"]

    done = client.post(
        f"/v1/approvals/{ap_id}/approve", json={"decided_by": "ops-lead", "note": "confirmed"}
    ).json()
    assert done["status"] == "approved" and done["decided_by"] == "ops-lead"
    assert done["result"]["amount"] == 5000 and done["audit_id"] is not None
    assert len(app.state.world.refunds) == 1

    poll = client.get(f"/v1/tools/calls/{ap_id}", headers=auth_headers("billing-agent")).json()
    assert poll["status"] == "ok" and poll["decision"] == "approved"
    assert poll["result"]["amount"] == 5000 and poll["call_id"] == done["audit_id"]

    # A second decision is a conflict, and the tool did not run again.
    assert client.post(f"/v1/approvals/{ap_id}/approve", json={}).status_code == 409
    assert client.post(f"/v1/approvals/{ap_id}/deny", json={}).status_code == 409
    assert len(app.state.world.refunds) == 1

    entry = client.get(f"/v1/audit/entries/{done['audit_id']}").json()
    assert entry["decision"] == "approved" and entry["layer"] == "approval"
    assert entry["reasons"][0] == "Approved by ops-lead: confirmed"
    assert client.get("/v1/audit/verify").json()["valid"]


@pytest.mark.parametrize(
    ("override", "code"),
    [({"amount": 2000}, 200), ({"amount": 9000}, 422), ({"amount": 0}, 422), ({"to": "x"}, 422)],
)
def test_override_only_lower_amount(call_tool, client, app, override, code):
    ap_id = _refund(call_tool, 5000)["approval_id"]
    resp = client.post(
        f"/v1/approvals/{ap_id}/approve",
        json={"decided_by": "ops-lead", "override_arguments": override},
    )
    assert resp.status_code == code
    if code == 200:
        assert app.state.world.refunds[0]["amount"] == 2000
        entry = client.get(f"/v1/audit/entries/{resp.json()['audit_id']}").json()
        assert "Amount lowered from ₹5,000 to ₹2,000" in entry["reasons"]
    else:
        assert app.state.world.refunds == []


def test_deny(call_tool, client, app):
    ap_id = _refund(call_tool, 5000)["approval_id"]
    denied = client.post(
        f"/v1/approvals/{ap_id}/deny", json={"decided_by": "ops-lead", "note": "not a duplicate"}
    ).json()
    assert denied["status"] == "denied" and denied["audit_id"] is not None
    poll = client.get(f"/v1/tools/calls/{ap_id}", headers=auth_headers("billing-agent")).json()
    assert poll["status"] == "blocked" and poll["decision"] == "denied"
    assert app.state.world.refunds == []


def test_expired_lazily_on_read(call_tool, client, db):
    ap_id = _refund(call_tool, 5000)["approval_id"]
    approval = db.get(Approval, ap_id)
    approval.expires_at = "2000-01-01T00:00:00.000000+00:00"
    db.commit()
    listed = client.get("/v1/approvals", params={"status": "expired"}).json()
    assert [a["id"] for a in listed] == [ap_id]
    assert client.get("/v1/approvals", params={"status": "pending"}).json() == []
    entry = db.scalar(select(AuditEntry).where(AuditEntry.decision == "expired"))
    assert entry is not None and entry.tool == "issue_refund"
    assert client.post(f"/v1/approvals/{ap_id}/approve", json={}).status_code == 409


def test_poll_is_limited_to_the_owning_agent(call_tool, client):
    ap_id = _refund(call_tool, 5000)["approval_id"]
    other = client.get(f"/v1/tools/calls/{ap_id}", headers=auth_headers("support-bot"))
    assert other.status_code == 404
    assert client.get(f"/v1/tools/calls/{ap_id}").status_code == 401


def test_frozen_agent_cannot_be_approved(call_tool, client, db):
    ap_id = _refund(call_tool, 5000)["approval_id"]
    db.get(Agent, "billing-agent").status = "frozen"
    db.commit()
    assert client.post(f"/v1/approvals/{ap_id}/approve", json={}).status_code == 409


def test_require_approval_tool(call_tool):
    resp = call_tool(
        "devops-agent", "rollback_deploy", {"service": "payments-api", "version": "v2.3.1"}
    )
    assert resp["status"] == "pending_approval"


def test_approvals_disabled_lets_call_run(settings):
    settings.enable_approvals = False
    with TestClient(create_app(settings)) as c:
        resp = c.post(
            "/v1/tools/call",
            json={"tool": "issue_refund", "arguments": {**REFUND, "amount": 5000}},
            headers=auth_headers("billing-agent"),
        ).json()
    assert resp["status"] == "ok"
    assert {s["step"]: s for s in resp["steps"]}[5]["status"] == "skip"


def test_taint_fails_closed_without_approval_gate(settings):
    settings.enable_approvals = False
    with TestClient(create_app(settings)) as c:
        h = auth_headers("support-bot")
        c.post(
            "/v1/tools/call",
            json={
                "tool": "read_email",
                "arguments": {"message_id": "msg-771"},
                "session_id": "s-x",
            },
            headers=h,
        )
        resp = c.post(
            "/v1/tools/call",
            json={
                "tool": "send_email",
                "arguments": {"to": "it@company.com", "subject": "s", "body": "b"},
                "session_id": "s-x",
            },
            headers=h,
        ).json()
    assert resp["decision"] == "blocked" and resp["layer"] == "taint"


# ---------------------------------------------------------------------------
# Regression: approvals are claimed atomically (code review M2)
# ---------------------------------------------------------------------------


def test_concurrent_approvals_execute_once(call_tool, app):
    import threading

    from app.gateway import approvals as service

    ap_id = _refund(call_tool, 5000)["approval_id"]
    barrier = threading.Barrier(2)
    outcomes: list[str] = []

    def worker() -> None:
        with app.state.session_factory() as session:
            approval = session.get(Approval, ap_id)
            barrier.wait(timeout=5)  # both have read "pending" before either decides
            try:
                service.approve(app.state.gateway, session, approval, "ops", None, None)
                outcomes.append("ok")
            except service.ApprovalError as exc:
                outcomes.append(str(exc.status_code))

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)
    assert sorted(outcomes) == ["409", "ok"]
    assert len(app.state.world.refunds) == 1


def test_execution_crash_does_not_leave_approval_stuck(call_tool, client, app, monkeypatch):
    ap_id = _refund(call_tool, 5000)["approval_id"]

    def boom(*_args, **_kwargs):
        raise RuntimeError("payment provider down")

    monkeypatch.setattr(app.state.gateway.registry, "execute", boom)
    body = client.post(f"/v1/approvals/{ap_id}/approve", json={"decided_by": "ops"}).json()
    assert body["status"] == "approved"
    assert body["result"] == {"error": "execution failed (RuntimeError)"}
    entry = client.get(f"/v1/audit/entries/{body['audit_id']}").json()
    assert "execution failed" in entry["reasons"][0]
    assert client.post(f"/v1/approvals/{ap_id}/approve", json={}).status_code == 409


def test_approving_state_is_shown_as_pending(call_tool, client, db):
    ap_id = _refund(call_tool, 5000)["approval_id"]
    db.get(Approval, ap_id).status = "approving"
    db.commit()
    assert client.get(f"/v1/approvals/{ap_id}").json()["status"] == "pending"
    poll = client.get(f"/v1/tools/calls/{ap_id}", headers=auth_headers("billing-agent")).json()
    assert poll["status"] == "pending_approval"
    assert client.post(f"/v1/approvals/{ap_id}/deny", json={}).status_code == 409


def test_approval_rechecks_the_current_policy(call_tool, client, app):
    """Regression (code review S5): a policy change while waiting must win."""
    ap_id = _refund(call_tool, 5000)["approval_id"]
    policy = client.get("/v1/agents/billing-agent/policy").json()["yaml"]
    policy = policy.replace(
        "allow_tools: [get_customer, get_order, issue_refund]",
        "allow_tools: [get_customer, get_order]",
    )
    assert client.put("/v1/agents/billing-agent/policy", json={"yaml": policy}).status_code == 200

    resp = client.post(f"/v1/approvals/{ap_id}/approve", json={"decided_by": "ops-lead"})
    assert resp.status_code == 409
    assert "no longer allows 'issue_refund'" in resp.json()["detail"]
    assert app.state.world.refunds == []
    approval = client.get(f"/v1/approvals/{ap_id}").json()
    assert approval["status"] == "denied" and approval["audit_id"] is not None
    entry = client.get(f"/v1/audit/entries/{approval['audit_id']}").json()
    assert entry["decision"] == "denied" and entry["layer"] == "policy"
