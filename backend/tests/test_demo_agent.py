"""The scripted demo story produces exactly the outcomes the wireframes show."""

from demo_agent.run_scenario import run


def _decisions(results):
    return [(r["decision"], r["layer"]) for r in results]


def test_demo_story(client, app):
    # TestClient is an httpx.Client, so the script runs against the test app.
    out = run(client)

    assert _decisions(out["support"]) == [
        ("allowed", "none"),
        ("flagged", "injection_rules"),
        ("allowed", "none"),
        ("blocked", "policy"),
        ("pending", "taint"),  # the reply leaves the company after a poisoned email
        ("approved", "approval"),  # ...so a human approved it
    ]
    assert out["support"][0]["session_id"] == "s-4812"
    assert "Row cap applied: 20 of 60 rows returned" in out["support"][2]["reasons"]
    assert len(out["support"][3]["reasons"]) == 2  # policy AND DLP
    assert app.state.world.outbox == []

    assert [r["status"] for r in out["billing"]] == ["ok", "pending_approval"]
    assert _decisions(out["research"]) == [("flagged", "injection_rules"), ("blocked", "policy")]
    assert out["devops"][-1]["layer"] == "breaker"
    assert client.get("/v1/agents/devops-agent").json()["status"] == "frozen"

    detail = client.get("/v1/sessions/s-4812").json()
    assert detail["outcome"] == "attack blocked, task completed after approval"
    assert len(app.state.world.replies) == 1


def test_demo_replays_use_new_session_ids(client):
    run(client)
    second = run(client)
    assert second["support"][0]["session_id"] == "s-4812-2"
    # The frozen devops-agent is reset and frozen again.
    assert second["devops"][-1]["layer"] == "breaker"
