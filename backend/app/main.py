"""FastAPI application factory.

``create_app`` builds a fully wired application from a :class:`Settings`
object. Tests and the red-team runner call it with their own settings (for
example an in-memory database), so they never touch the developer's data.

Run locally::

    uvicorn app.main:app --reload --port 8700
"""

from __future__ import annotations

import time
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.api.routes import health
from app.core.config import Settings, get_settings
from app.core.logging import configure_logging, get_logger, request_id_ctx

logger = get_logger(__name__)

API_PREFIX = "/v1"


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the FastAPI app. Pass ``settings`` to override the environment."""
    settings = settings or get_settings()
    configure_logging(settings.log_level, settings.log_json)

    app = FastAPI(
        title="AgentShield Gateway",
        version=__version__,
        description="Zero-trust security and governance gateway for AI agent tool calls.",
    )
    app.state.settings = settings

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
        request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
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

    app.include_router(health.router, prefix=API_PREFIX)

    logger.info(
        "AgentShield started",
        extra={"env": settings.environment, "mode": settings.enforcement_mode},
    )
    return app


# Module-level app for `uvicorn app.main:app`.
app = create_app()
