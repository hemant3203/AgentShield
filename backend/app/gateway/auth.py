"""Pipeline step 1: authenticate the calling agent.

The agent sends ``Authorization: Bearer as_...``. We hash the presented key
and look the agent up by hash. The agent never holds real tool credentials,
only this key. If a key leaks, freeze the agent (the kill switch) to cut it
off immediately without touching any tool; key rotation/revocation
endpoints are planned.
"""

from __future__ import annotations

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.core.security import display_prefix, hash_api_key, hashes_match
from app.db.models import Agent
from app.db.session import get_db

logger = get_logger(__name__)

_UNAUTHORIZED = HTTPException(
    status.HTTP_401_UNAUTHORIZED,
    detail="Missing or invalid agent API key",
    headers={"WWW-Authenticate": "Bearer"},
)


def parse_bearer(authorization: str | None) -> str | None:
    """Extract the token from an ``Authorization: Bearer <token>`` header."""
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    return token.strip()


def authenticate(db: Session, api_key: str | None) -> Agent | None:
    """Return the agent owning ``api_key``, or ``None`` if it is unknown."""
    if not api_key:
        return None
    key_hash = hash_api_key(api_key)
    agent = db.scalar(select(Agent).where(Agent.api_key_hash == key_hash))
    # The indexed lookup already matched, but compare again in constant time
    # so the check does not depend on database string comparison semantics.
    if agent is None or not hashes_match(agent.api_key_hash, key_hash):
        # Log only the prefix: a full key in logs would be a credential leak.
        logger.warning("agent authentication failed", extra={"key_prefix": display_prefix(api_key)})
        return None
    logger.debug("agent authenticated", extra={"agent_id": agent.id})
    return agent


def get_current_agent(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> Agent:
    """FastAPI dependency for agent-facing endpoints: 401 unless the key is valid."""
    agent = authenticate(db, parse_bearer(authorization))
    if agent is None:
        raise _UNAUTHORIZED
    return agent
