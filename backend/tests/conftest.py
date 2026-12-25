"""Shared pytest fixtures.

Each test gets a fresh app backed by its own throw-away SQLite file, so tests
are independent and never touch the developer's local database.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.main import create_app


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        environment="test",
        database_url=f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        log_level="WARNING",
    )


@pytest.fixture
def app(settings: Settings) -> FastAPI:
    return create_app(settings)


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    # Entering the context runs the lifespan hook (creates tables, seeds data).
    with TestClient(app) as c:
        yield c


@pytest.fixture
def db(client: TestClient, app: FastAPI) -> Iterator[Session]:
    """A session on the same database the test client's app uses."""
    with app.state.session_factory() as session:
        yield session


# Demo keys created by app.seed (dev/test only).
DEMO_KEYS = {
    "support-bot": "as_demo_support_bot",
    "billing-agent": "as_demo_billing_agent",
    "research-agent": "as_demo_research_agent",
    "devops-agent": "as_demo_devops_agent",
}


def auth_headers(agent_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {DEMO_KEYS[agent_id]}"}


@pytest.fixture
def call_tool(client: TestClient):
    """``call_tool(agent, tool, args, session_id=None)`` -> response JSON."""

    def _call(
        agent_id: str,
        tool: str,
        arguments: dict | None = None,
        session_id: str | None = None,
        reason: str | None = None,
    ) -> dict:
        body: dict = {"tool": tool, "arguments": arguments or {}}
        if session_id:
            body["session_id"] = session_id
        if reason:
            body["reason"] = reason
        resp = client.post("/v1/tools/call", json=body, headers=auth_headers(agent_id))
        assert resp.status_code == 200, resp.text
        return resp.json()

    return _call
