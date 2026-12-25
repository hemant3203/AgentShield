"""ORM models (SQLAlchemy 2.0 typed style).

Tables:

* ``agents``          registered AI agents and their (hashed) API keys
* ``policy_versions`` every version of every agent's YAML policy (append-only)
* ``audit_log``       the SHA-256 hash-chained record of every decision
* ``approvals``       human-in-the-loop requests for high-risk calls
* ``tool_pins``       approved hash of each tool description (rug-pull check)

Timestamps are ISO-8601 UTC strings; see ``app.core.clock`` for why. JSON
payloads (arguments, reasons, steps, checks) are stored as text because the
audit hash is computed over the exact stored text, and text round-trips
byte-for-byte on every database.
"""

from __future__ import annotations

from sqlalchemy import Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.clock import now_iso
from app.db.base import Base


class Agent(Base):
    """An AI agent allowed to call tools through the gateway."""

    __tablename__ = "agents"

    # Human-readable slug such as "support-bot"; also used in policy files.
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    owner: Mapped[str] = mapped_column(String(128))
    tier: Mapped[str] = mapped_column(String(2))
    # Only the SHA-256 of the key is stored; the key itself is shown once.
    api_key_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    # First characters of the key so people can tell keys apart in the UI.
    api_key_prefix: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), default="active")
    frozen_reason: Mapped[str | None] = mapped_column(Text, default=None)
    frozen_at: Mapped[str | None] = mapped_column(String(40), default=None)
    created_at: Mapped[str] = mapped_column(String(40), default=now_iso)


class PolicyVersion(Base):
    """One saved version of an agent's policy. The highest version is active."""

    __tablename__ = "policy_versions"
    __table_args__ = (UniqueConstraint("agent_id", "version", name="uq_policy_agent_version"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    agent_id: Mapped[str] = mapped_column(ForeignKey("agents.id"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    yaml: Mapped[str] = mapped_column(Text)
    updated_by: Mapped[str] = mapped_column(String(128))
    updated_at: Mapped[str] = mapped_column(String(40), default=now_iso)


class AuditEntry(Base):
    """One link of the tamper-evident audit chain.

    ``hash = sha256(canonical_json(all other columns + prev_hash))``; see
    ``app.gateway.audit``. ``agent_id`` is deliberately *not* a foreign key:
    the audit trail must outlive the agents it describes.
    """

    __tablename__ = "audit_log"

    # Assigned explicitly by the audit writer (not autoincrement) because the
    # id is part of the hashed content and must be known before the insert.
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    timestamp: Mapped[str] = mapped_column(String(40), index=True)
    session_id: Mapped[str | None] = mapped_column(String(64), index=True, default=None)
    agent_id: Mapped[str | None] = mapped_column(String(64), index=True, default=None)
    tool: Mapped[str] = mapped_column(String(128), index=True)
    arguments: Mapped[str] = mapped_column(Text, default="{}")
    decision: Mapped[str] = mapped_column(String(16), index=True)
    layer: Mapped[str] = mapped_column(String(32), default="none")
    reasons: Mapped[str] = mapped_column(Text, default="[]")
    steps: Mapped[str] = mapped_column(Text, default="[]")
    injection_score: Mapped[float | None] = mapped_column(Float, default=None)
    latency_ms: Mapped[float | None] = mapped_column(Float, default=None)
    owasp: Mapped[str | None] = mapped_column(String(8), default=None)
    # What an untrusted tool returned to the agent (wrapped/quarantined,
    # truncated), so the replay can show the poisoned content. NULL otherwise.
    result: Mapped[str | None] = mapped_column(Text, default=None)
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64), unique=True)


class Approval(Base):
    """A high-risk tool call waiting for (or decided by) a human."""

    __tablename__ = "approvals"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    created_at: Mapped[str] = mapped_column(String(40), default=now_iso)
    expires_at: Mapped[str] = mapped_column(String(40))
    agent_id: Mapped[str] = mapped_column(String(64), index=True)
    agent_tier: Mapped[str] = mapped_column(String(2))
    session_id: Mapped[str] = mapped_column(String(64), index=True)
    tool: Mapped[str] = mapped_column(String(128))
    arguments: Mapped[str] = mapped_column(Text, default="{}")
    agent_reason: Mapped[str | None] = mapped_column(Text, default=None)
    policy_reason: Mapped[str] = mapped_column(Text, default="")
    checks: Mapped[str] = mapped_column(Text, default="[]")
    status: Mapped[str] = mapped_column(String(16), index=True, default="pending")
    decided_by: Mapped[str | None] = mapped_column(String(128), default=None)
    decided_at: Mapped[str | None] = mapped_column(String(40), default=None)
    note: Mapped[str | None] = mapped_column(Text, default=None)
    result: Mapped[str | None] = mapped_column(Text, default=None)
    # Audit entries for the original "pending" call and for the final decision,
    # so the agent's poll endpoint can return the matching steps and call id.
    request_entry_id: Mapped[int | None] = mapped_column(Integer, default=None)
    decision_entry_id: Mapped[int | None] = mapped_column(Integer, default=None)


class ToolPin(Base):
    """The reviewed SHA-256 of a tool's description (MCP rug-pull defence)."""

    __tablename__ = "tool_pins"

    tool: Mapped[str] = mapped_column(String(128), primary_key=True)
    description_hash: Mapped[str] = mapped_column(String(64))
    pinned_by: Mapped[str] = mapped_column(String(128))
    pinned_at: Mapped[str] = mapped_column(String(40), default=now_iso)
