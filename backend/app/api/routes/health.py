"""Liveness endpoint used by Docker health checks and the dashboard sidebar."""

from fastapi import APIRouter, Request

from app import __version__

router = APIRouter(tags=["health"])


@router.get("/health")
def health(request: Request) -> dict[str, str]:
    """Return gateway status, version and enforcement mode."""
    settings = request.app.state.settings
    return {
        "status": "healthy",
        "version": __version__,
        "environment": settings.environment,
        "mode": settings.enforcement_mode,
    }
