"""Application settings.

All configuration comes from environment variables, so the same image runs in
development, Docker and the cloud. Locally they can also come from ``.env``
files: the repository root ``.env`` (described by ``.env.example`` and shared
with docker compose) and then ``backend/.env``, which wins over the root file.
Real environment variables win over both. Every variable is prefixed with
``AGENTSHIELD_`` to avoid clashing with other services.

Example::

    AGENTSHIELD_DATABASE_URL=postgresql+psycopg://user:pass@db:5432/agentshield
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/ folder, used to resolve default paths independent of the working dir
BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Typed settings object. Instantiate via :func:`get_settings`."""

    model_config = SettingsConfigDict(
        env_prefix="AGENTSHIELD_",
        # Root .env first (shared with docker compose, see .env.example), then
        # backend/.env, which wins if both set a value. Absolute paths, so it
        # works from any working directory; real env vars override both.
        env_file=(REPO_DIR / ".env", BACKEND_DIR / ".env"),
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
    # Where the red-team runner writes latest.json (gitignored).
    redteam_reports_dir: Path = BACKEND_DIR / "redteam" / "reports"
    seed_demo_data: bool = True

    # ---- HTTP ---------------------------------------------------------------
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:5180", "http://localhost:8780"]
    )

    # ---- Security -----------------------------------------------------------
    # When set, every dashboard endpoint requires the header ``X-Admin-Token``.
    # Left unset in local development so the dashboard works out of the box.
    admin_token: str | None = None

    # ---- Gateway behaviour --------------------------------------------------
    # "enforce" blocks; "monitor" (shadow mode) records what would be blocked
    # but lets the call through. Useful when rolling out new policies.
    enforcement_mode: Literal["enforce", "monitor"] = "enforce"

    # Layer toggles. Production keeps all of them on; the red-team ablation
    # runner switches them off one by one to measure what each layer is worth.
    enable_policy: bool = True
    enable_dlp: bool = True
    enable_injection: bool = True
    enable_taint: bool = True
    enable_approvals: bool = True
    enable_breaker: bool = True
    enable_tool_pins: bool = True

    # Circuit-breaker defaults, used when an agent's policy has no `breaker:` block.
    breaker_violations: int = 5
    breaker_window_min: int = 10

    # Pending approvals expire after this many minutes (the agent is told "no").
    approval_ttl_min: int = 30

    # Prompt-injection score thresholds (0..1). At or above `flag` the result is
    # flagged and the owner notified; at or above `quarantine` the result is
    # replaced by a notice so the agent never sees the payload at all.
    injection_flag_threshold: float = 0.5
    injection_quarantine_threshold: float = 0.97
    # Optional HuggingFace model id for the layer-2 injection classifier
    # (needs `pip install transformers torch`, not in requirements.txt).
    injection_model: str | None = None

    # Secret key for the audit hash chain (HMAC-SHA256). Without it the chain
    # uses plain SHA-256, which anyone with DB write access can recompute.
    # Keep it outside the database (env / secret manager); changing it makes
    # older entries fail verification.
    audit_hmac_key: str | None = None

    # ---- Notifications ------------------------------------------------------
    # Optional Slack incoming-webhook URL for owner alerts. Unset = log only.
    slack_webhook_url: str | None = None

    @model_validator(mode="after")
    def _safe_for_production(self) -> Settings:
        """Refuse to start a production gateway with known-unsafe defaults.

        An open dashboard lets anyone unfreeze agents, approve refunds and
        rewrite policies; demo seeding creates agents whose API keys are
        public (they are in the git history). Both are fine on a laptop and
        never acceptable in prod, so fail loudly at start-up instead.
        """
        if self.environment != "prod":
            return self
        problems = []
        if not self.admin_token:
            problems.append(
                "AGENTSHIELD_ADMIN_TOKEN must be set (otherwise the dashboard API is open)"
            )
        if self.seed_demo_data:
            problems.append(
                "AGENTSHIELD_SEED_DEMO_DATA must be false (demo agents have public API keys)"
            )
        if problems:
            raise ValueError("Unsafe production settings: " + "; ".join(problems))
        return self


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide settings (cached after the first call)."""
    return Settings()
