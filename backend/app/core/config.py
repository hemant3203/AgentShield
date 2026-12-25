"""Application settings.

All configuration comes from environment variables (or a local ``.env`` file),
so the same image runs in development, Docker and the cloud. Every variable is
prefixed with ``AGENTSHIELD_`` to avoid clashing with other services.

Example::

    AGENTSHIELD_DATABASE_URL=postgresql+psycopg://user:pass@db:5432/agentshield
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/ folder, used to resolve default paths independent of the working dir
BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Typed settings object. Instantiate via :func:`get_settings`."""

    model_config = SettingsConfigDict(
        env_prefix="AGENTSHIELD_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # ---- General ------------------------------------------------------------
    app_name: str = "AgentShield"
    environment: Literal["dev", "test", "prod"] = "dev"
    log_level: str = "INFO"
    # JSON logs are easier for log aggregators; plain text is easier to read locally.
    log_json: bool = False

    # ---- Storage ------------------------------------------------------------
    # SQLite by default so the backend runs with zero setup; Docker uses Postgres.
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'agentshield.db').as_posix()}"
    policies_dir: Path = BACKEND_DIR / "policies"
    seed_demo_data: bool = True

    # ---- HTTP ---------------------------------------------------------------
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:5180", "http://localhost:8780"]
    )

    # ---- Gateway behaviour --------------------------------------------------
    # "enforce" blocks; "monitor" (shadow mode) records what would be blocked
    # but lets the call through. Useful when rolling out new policies.
    enforcement_mode: Literal["enforce", "monitor"] = "enforce"


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide settings (cached after the first call)."""
    return Settings()
