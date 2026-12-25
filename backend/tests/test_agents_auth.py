"""Agent authentication (step 1), demo seeding and the agent registry API."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.security import generate_api_key, hash_api_key
from app.db.models import Agent, PolicyVersion, ToolPin
from app.gateway.auth import authenticate, parse_bearer
from app.main import create_app
from app.seed import DEMO_AGENTS


def test_generated_keys_are_random_and_prefixed():
    a, b = generate_api_key(), generate_api_key()
    assert a.startswith("as_") and a != b and len(a) > 40


def test_only_hash_is_stored(db):
    agent = db.get(Agent, "support-bot")
    assert agent.api_key_hash == hash_api_key("as_demo_support_bot")
    assert "as_demo_support_bot" not in agent.api_key_hash
    assert agent.api_key_prefix == "as_demo"


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        ("Bearer as_x", "as_x"),
        ("bearer as_x", "as_x"),
        ("Basic as_x", None),
        ("Bearer ", None),
        (None, None),
    ],
)
def test_parse_bearer(header, expected):
    assert parse_bearer(header) == expected


def test_authenticate(db):
    assert authenticate(db, "as_demo_billing_agent").id == "billing-agent"
    assert authenticate(db, "as_wrong") is None
    assert authenticate(db, None) is None


def test_seed_creates_demo_agents_policies_and_pins(db, app):
    ids = set(db.scalars(select(Agent.id)))
    assert ids == {d.id for d in DEMO_AGENTS}
    assert db.scalar(select(PolicyVersion).where(PolicyVersion.agent_id == "support-bot"))
    pins = set(db.scalars(select(ToolPin.tool)))
    assert pins == app.state.registry.names()


def test_seed_is_idempotent(settings):
    # Starting twice on the same database must not duplicate agents.
    for _ in range(2):
        with TestClient(create_app(settings)) as c:
            assert len(c.get("/v1/agents").json()) == len(DEMO_AGENTS)


def test_list_and_get_agents(client):
    agents = client.get("/v1/agents").json()
    assert {a["id"] for a in agents} >= {"support-bot", "billing-agent"}
    one = client.get("/v1/agents/billing-agent").json()
    assert one["tier"] == "T3" and one["status"] == "active"
    assert one["policy_version"] == 1
    assert set(one["trifecta"]) == {"private_data", "untrusted_input", "external_comm", "score"}
    assert client.get("/v1/agents/nope").status_code == 404


def test_register_agent_returns_key_once(client, db):
    resp = client.post(
        "/v1/agents", json={"id": "new-agent", "name": "New agent", "owner": "team-x", "tier": "T1"}
    )
    assert resp.status_code == 201
    body = resp.json()
    key = body["api_key"]
    assert body["agent"]["api_key_prefix"] == key[:7]
    # New agents get a deny-all policy: no tools.
    assert body["agent"]["tools"] == [] and body["agent"]["policy_version"] == 1
    assert authenticate(db, key).id == "new-agent"
    # The key is never returned again.
    assert "api_key" not in client.get("/v1/agents/new-agent").json()


def test_register_agent_validation(client):
    assert (
        client.post("/v1/agents", json={"id": "support-bot", "name": "x", "owner": "y"}).status_code
        == 409
    )
    assert (
        client.post("/v1/agents", json={"id": "Bad Id!", "name": "x", "owner": "y"}).status_code
        == 422
    )


def test_admin_token_protects_dashboard(settings):
    settings.admin_token = "s3cret"
    with TestClient(create_app(settings)) as c:
        assert c.get("/v1/agents").status_code == 401
        assert c.get("/v1/agents", headers={"X-Admin-Token": "s3cret"}).status_code == 200
        # Health stays open for container health checks.
        assert c.get("/v1/health").status_code == 200
