"""Throw-away gateways for measuring and demonstrating "what if?".

The red-team ablation runner, the live demo's "without AgentShield" run and
the playground's switched-off layers all need a gateway that behaves like the
real one but owns *nothing* real:
its own in-memory SQLite database (seeded with the demo agents), its own mock
world and tool registry, and a chosen set of defence layers switched off.
Building it through :func:`app.main.create_app` (instead of wiring the parts
by hand) guarantees it is the same code path as production, just configured
differently.

Isolation is the point: a run with every layer off sends "emails" to
evil.com and issues refunds. That must never touch the real database, the
real audit chain, the real mock world or global logging configuration.
Its log lines still go to the live server's log (the loggers are shared),
so everything logged inside :func:`isolated_app` is tagged ``isolated=True``
and its start-up lines are logged at DEBUG.

Two shapes: :func:`isolated_app` (a context manager with a test client, for
one run) and :class:`IsolatedGateway` (kept open across HTTP requests by the
playground, so a session's taint, approvals and breaker count carry over
from one call to the next; the owner closes it).
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.logging import get_logger, isolated_ctx

logger = get_logger(__name__)

# Every layer toggle in Settings, in pipeline order.
ALL_LAYERS: tuple[str, ...] = (
    "enable_policy",
    "enable_dlp",
    "enable_injection",
    "enable_taint",
    "enable_approvals",
    "enable_breaker",
    "enable_tool_pins",
)


def layer_toggles(*enabled: str) -> dict[str, bool]:
    """``{"enable_policy": True, ...}`` with only ``enabled`` switched on."""
    unknown = set(enabled) - set(ALL_LAYERS)
    if unknown:
        raise ValueError(f"unknown layer toggle(s): {', '.join(sorted(unknown))}")
    return {name: name in enabled for name in ALL_LAYERS}


def isolated_settings(base: Settings, toggles: dict[str, bool]) -> Settings:
    """Copy of ``base`` for a throw-away gateway with the given layer toggles."""
    return base.model_copy(
        update={
            **toggles,
            "environment": "test",  # mounts the dev rug-pull simulator
            "database_url": "sqlite://",  # in-memory, gone when the app is
            "seed_demo_data": True,
            "enforcement_mode": "enforce",
            "admin_token": None,
            "slack_webhook_url": None,  # never alert real owners about a simulation
            # Load no heavy model per run; the classifier is scored separately.
            "injection_model": None,
        }
    )


@contextmanager
def isolated_app(settings: Settings) -> Iterator[tuple[FastAPI, TestClient]]:
    """Start a throw-away app (lifespan included: tables, seed, pins).

    Yields the app (for direct access to ``app.state``) and a test client
    (for HTTP calls). ``configure_logs=False`` keeps the caller's logging
    setup untouched, which matters when this runs inside a live server.
    """
    # Imported here: app.main imports the API routes, and some of them use
    # this module, so a top-level import would be circular.
    from app.main import create_app

    # The test client's portal thread and request threads copy this context,
    # so start-up, requests and direct gateway calls are all tagged.
    token = isolated_ctx.set(True)
    try:
        app = create_app(settings, configure_logs=False)
        with TestClient(app) as client:
            yield app, client
    finally:
        isolated_ctx.reset(token)


class IsolatedGateway:
    """A throw-away app that stays open until :meth:`close` (no event loop, no thread).

    Built with the same :func:`app.main.create_app` and start-up as the real
    gateway (tables, demo seed, tool pins), on its own in-memory database.
    It never serves HTTP: callers use ``app.state`` (gateway, session
    factory, registry) directly. Not thread-safe on its own: the in-memory
    database is a single shared connection, so the owner must serialise
    calls (the playground holds a lock per session).
    """

    def __init__(self, settings: Settings) -> None:
        # Imported here for the same reason as in isolated_app (circular import).
        from app.main import create_app, startup

        token = isolated_ctx.set(True)  # tags start-up logs and drops them to DEBUG
        try:
            self.app: FastAPI = create_app(settings, configure_logs=False)
            startup(self.app)
            logger.debug("isolated gateway opened")
        finally:
            isolated_ctx.reset(token)
        self.closed = False

    @property
    def state(self) -> Any:
        """The app's state: ``gateway``, ``session_factory``, ``registry``, ``world``..."""
        return self.app.state

    def close(self) -> None:
        """Drop the in-memory database (idempotent)."""
        if not self.closed:
            self.closed = True
            self.app.state.engine.dispose()
