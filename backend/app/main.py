"""FastAPI application factory.

``create_app`` builds a fully wired application from a :class:`Settings`
object. Tests and the red-team runner call it with their own settings (for
example an in-memory database), so they never touch the developer's data.

Run locally::

    uvicorn app.main:app --reload --port 8700
"""

from __future__ import annotations

import re
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import __version__
from app.api.routes import (
    agents,
    approvals,
    audit,
    demo,
    events,
    health,
    playground,
    policy,
    redteam,
    sessions,
    stats,
    tools,
)
from app.core.config import Settings, get_settings
from app.core.logging import configure_logging, get_logger, request_id_ctx, routine_level
from app.core.security import require_admin
from app.db.session import create_db_engine, create_session_factory, init_db
from app.gateway.pipeline import Gateway
from app.playground.sessions import PlaygroundSessions
from app.seed import ensure_tool_pins, seed_demo_data
from app.tools.mock_data import build_world
from app.tools.registry import build_registry

logger = get_logger(__name__)

API_PREFIX = "/v1"
_REQUEST_ID = re.compile(r"[A-Za-z0-9-]{1,64}")


def startup(app: FastAPI) -> None:
    """Create tables, seed demo data (if enabled) and pin tool descriptions.

    Run by the lifespan hook, and directly by ``app.isolated.IsolatedGateway``
    for long-lived throw-away apps that never serve HTTP.
    """
    settings: Settings = app.state.settings
    if settings.environment == "prod" and not settings.audit_hmac_key:
        logger.warning(
            "AGENTSHIELD_AUDIT_HMAC_KEY is not set: the audit chain uses plain SHA-256, "
            "which someone with database write access can recompute"
        )
    init_db(app.state.engine)
    with app.state.session_factory() as db:
        if settings.seed_demo_data:
            seed_demo_data(db, settings.policies_dir)
        ensure_tool_pins(db, app.state.registry)


def create_app(settings: Settings | None = None, *, configure_logs: bool = True) -> FastAPI:
    """Build the FastAPI app. Pass ``settings`` to override the environment.

    ``configure_logs=False`` leaves global logging untouched; the red-team
    runner uses it to build throw-away apps inside a running server.
    """
    settings = settings or get_settings()
    if configure_logs:
        configure_logging(settings.log_level, settings.log_json)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        """Start-up/shut-down hook.

        Database work happens here rather than in ``create_app`` so that merely
        importing ``app.main`` (as tests do) never creates or touches the
        developer's local database file.
        """
        startup(app)
        logger.log(
            routine_level(),
            "AgentShield started",
            extra={"env": settings.environment, "mode": settings.enforcement_mode},
        )
        yield
        sandboxes: PlaygroundSessions | None = getattr(app.state, "playground", None)
        if sandboxes is not None:
            sandboxes.close_all()  # their in-memory databases go with the app
        app.state.engine.dispose()

    app = FastAPI(
        title="AgentShield Gateway",
        version=__version__,
        description="Zero-trust security and governance gateway for AI agent tool calls.",
        lifespan=lifespan,
    )
    app.state.settings = settings
    # Creating an engine does not open a connection yet; that happens lazily.
    app.state.engine = create_db_engine(settings.database_url)
    app.state.session_factory = create_session_factory(
        app.state.engine, audit_hmac_key=settings.audit_hmac_key or None
    )
    # Mock services and the tool registry are per app instance, so tests and
    # red-team runs never share outboxes, refunds or tampered descriptions.
    app.state.world = build_world()
    app.state.registry = build_registry()
    # The pipeline and its stateful parts (rate-limit windows, ...) are per app.
    app.state.gateway = Gateway(settings, app.state.registry, app.state.world)
    app.state.policy_engine = app.state.gateway.policy_engine

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        """422 like FastAPI's default, but never echo the rejected input.

        The default echoes it, which fails for NaN/Infinity (not valid JSON)
        and would also reflect whatever an agent sent back into logs/clients.
        """
        errors = [{k: v for k, v in e.items() if k not in ("input", "ctx")} for e in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": jsonable_encoder(errors)})

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def request_context(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        """Attach a request ID to logs and the response, and log the timing."""
        # Accept a caller's request id only if it is short and plain: it is
        # copied into every log line, so arbitrary text could forge log entries.
        incoming = request.headers.get("X-Request-ID", "")
        request_id = incoming if _REQUEST_ID.fullmatch(incoming) else uuid.uuid4().hex[:12]
        token = request_id_ctx.set(request_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            request_id_ctx.reset(token)
        elapsed_ms = (time.perf_counter() - started) * 1000
        response.headers["X-Request-ID"] = request_id
        # Health checks are frequent; log them at debug level to keep logs readable.
        log = logger.debug if request.url.path.endswith("/health") else logger.info
        log(
            "%s %s -> %s",
            request.method,
            request.url.path,
            response.status_code,
            extra={"ms": round(elapsed_ms, 1)},
        )
        return response

    # Health stays open for Docker/load-balancer probes; everything the
    # dashboard uses goes behind the (optional) admin token.
    app.include_router(health.router, prefix=API_PREFIX)
    # Agent-facing endpoints authenticate with the agent's API key instead.
    app.include_router(tools.agent_router, prefix=API_PREFIX)
    admin = [Depends(require_admin)]
    app.include_router(agents.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(policy.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(audit.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(approvals.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(tools.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(stats.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(events.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(sessions.router, prefix=API_PREFIX, dependencies=admin)
    app.include_router(redteam.router, prefix=API_PREFIX, dependencies=admin)
    if settings.environment in ("dev", "test"):
        # The rug-pull simulator, the live demo (which wipes the audit log on
        # reset) and the playground (which acts as an agent without its API
        # key) must never exist in production.
        app.include_router(tools.dev_router, prefix=API_PREFIX, dependencies=admin)
        app.include_router(demo.router, prefix=API_PREFIX, dependencies=admin)
        app.state.playground = PlaygroundSessions(settings)
        app.include_router(playground.router, prefix=API_PREFIX, dependencies=admin)
    return app


# Module-level app for `uvicorn app.main:app`.
app = create_app()
