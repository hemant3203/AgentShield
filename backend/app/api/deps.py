"""FastAPI dependencies shared by the route modules.

Everything is read from ``request.app.state`` so each app instance (tests,
red-team runs) is fully isolated.
"""

from __future__ import annotations

from fastapi import Request

from app.core.config import Settings
from app.db.session import get_db  # re-exported for route modules
from app.gateway.pipeline import Gateway
from app.tools.mock_data import MockWorld
from app.tools.registry import ToolRegistry

__all__ = ["get_db", "get_gateway", "get_registry", "get_settings_dep", "get_world"]


def get_settings_dep(request: Request) -> Settings:
    return request.app.state.settings


def get_registry(request: Request) -> ToolRegistry:
    return request.app.state.registry


def get_world(request: Request) -> MockWorld:
    return request.app.state.world


def get_gateway(request: Request) -> Gateway:
    return request.app.state.gateway
