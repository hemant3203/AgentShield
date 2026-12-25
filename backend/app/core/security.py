"""API-key and admin-token primitives.

Agent API keys look like ``as_<43 url-safe chars>`` (256 bits of randomness).
Only ``sha256(key)`` is stored. A fast hash is fine here, unlike passwords:
the keys are long random strings, so brute-forcing the hash is hopeless, and
a deterministic hash lets us find the agent with one indexed lookup.

The dashboard is protected by an optional shared admin token (header
``X-Admin-Token``). It is a deliberately simple first step; SSO/OIDC for the
dashboard is a later upgrade.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets

from fastapi import Header, HTTPException, Request, status

from app.core.logging import get_logger

logger = get_logger(__name__)

API_KEY_PREFIX = "as_"
# How many leading characters are stored in clear to tell keys apart in the UI.
DISPLAY_PREFIX_LEN = 7


def generate_api_key() -> str:
    """Return a new random agent API key."""
    return API_KEY_PREFIX + secrets.token_urlsafe(32)


def hash_api_key(api_key: str) -> str:
    """SHA-256 hex digest of an API key (what the database stores)."""
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()


def display_prefix(api_key: str) -> str:
    """The non-secret prefix shown in the dashboard, e.g. ``as_k3Vq``."""
    return api_key[:DISPLAY_PREFIX_LEN]


def hashes_match(a: str, b: str) -> bool:
    """Constant-time comparison so response timing leaks nothing about hashes."""
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def require_admin(request: Request, x_admin_token: str | None = Header(default=None)) -> None:
    """FastAPI dependency guarding dashboard endpoints.

    Open when ``AGENTSHIELD_ADMIN_TOKEN`` is unset, which Settings only allows
    in dev/test (a prod gateway refuses to start without a token); otherwise
    the header must match exactly.
    """
    expected: str | None = request.app.state.settings.admin_token
    if not expected:
        return
    if x_admin_token is None or not hashes_match(x_admin_token, expected):
        logger.warning("dashboard request rejected: bad or missing admin token")
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token")
