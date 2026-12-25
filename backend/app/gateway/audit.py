"""Pipeline step 8: the tamper-evident audit log (SHA-256 hash chain).

Every decision (allowed, blocked, flagged, pending, approvals, admin actions)
becomes one ``AuditEntry``. Each entry stores::

    hash = sha256( canonical_json({id, timestamp, ..., owasp, prev_hash}) )

where ``prev_hash`` is the hash of the entry before it (64 zeros for the very
first entry, the "genesis"). Changing, deleting or reordering any row breaks
the chain from that point on, and :func:`verify_chain` reports the first bad
row. That turns the log into evidence: "the agent was blocked at 10:42" can be
proven, not just claimed.

Writes are serialised. Two concurrent writers must never read the same head
and both link to it (that would fork the chain), so appends take a process
lock and, on Postgres, a transaction-scoped advisory lock that also covers
multiple gateway processes.

Known limitation: a chain proves integrity *relative to its head*. Someone
with database access who deletes the newest rows (truncates the tail) leaves
a shorter but still valid chain. Detecting that needs an external anchor of
``head_hash`` (e.g. periodically written to object storage with retention
lock, or to a transparency log); that is a planned upgrade.
"""

from __future__ import annotations

import hashlib
import json
import threading
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.clock import now_iso
from app.core.logging import get_logger
from app.db.models import AuditEntry
from app.schemas.common import Step

logger = get_logger(__name__)

GENESIS_HASH = "0" * 64
# Arbitrary constant identifying "the audit chain" lock on Postgres.
_PG_ADVISORY_KEY = 7_420_001
_CHAIN_LOCK = threading.Lock()

# Columns covered by the hash, in a fixed set (order is irrelevant: sorted keys).
HASHED_FIELDS = (
    "id",
    "timestamp",
    "session_id",
    "agent_id",
    "tool",
    "arguments",
    "decision",
    "layer",
    "reasons",
    "steps",
    "injection_score",
    "latency_ms",
    "owasp",
    "result",
    "prev_hash",
)
# Stored tool results are capped so one huge web page cannot bloat the log.
RESULT_MAX_CHARS = 2000
TRUNCATION_MARK = "…[truncated]"


def canonical_json(value: Any) -> str:
    """Deterministic JSON: sorted keys, no whitespace, UTF-8 kept as-is.

    The same data must always serialise to the same bytes, otherwise
    verification would fail on entries nobody touched.
    """
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def compute_hash(fields: dict[str, Any]) -> str:
    """SHA-256 over the canonical JSON of the hashed fields."""
    payload = {name: fields.get(name) for name in HASHED_FIELDS}
    return hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def _entry_fields(entry: AuditEntry) -> dict[str, Any]:
    return {name: getattr(entry, name) for name in HASHED_FIELDS}


def _round(value: float | None, digits: int) -> float | None:
    # Floats are rounded *before* hashing so the stored value and the hashed
    # value are identical on every database (no float re-formatting surprises).
    return None if value is None else round(float(value), digits)


def truncate_result(result: str | None) -> str | None:
    """Cap a stored tool result at RESULT_MAX_CHARS (marking the cut)."""
    if result is None or len(result) <= RESULT_MAX_CHARS:
        return result
    return result[:RESULT_MAX_CHARS] + TRUNCATION_MARK


def append_entry(
    db: Session,
    *,
    tool: str,
    decision: str,
    layer: str = "none",
    session_id: str | None = None,
    agent_id: str | None = None,
    arguments: dict[str, Any] | None = None,
    reasons: list[str] | None = None,
    steps: list[Step] | None = None,
    injection_score: float | None = None,
    latency_ms: float | None = None,
    owasp: str | None = None,
    result: str | None = None,
    audit_step: bool = False,
) -> AuditEntry:
    """Append one entry to the chain and commit.

    The commit also persists any other pending changes in ``db`` (for example
    an agent being frozen), so a state change and its audit record land
    atomically. ``audit_step=True`` appends the "8 Audit" step to ``steps``
    (it needs the entry id, which is only known here).
    """
    with _CHAIN_LOCK:
        if db.get_bind().dialect.name == "postgresql":
            # Covers other gateway processes; released at commit/rollback.
            db.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _PG_ADVISORY_KEY})
        head = db.scalar(select(AuditEntry).order_by(AuditEntry.id.desc()).limit(1))
        entry_id = (head.id + 1) if head else 1
        all_steps = list(steps or [])
        if audit_step:
            all_steps.append(
                Step(step=8, name="Audit", status="pass", detail=f"entry #{entry_id} written")
            )
        entry = AuditEntry(
            id=entry_id,
            timestamp=now_iso(),
            session_id=session_id,
            agent_id=agent_id,
            tool=tool,
            arguments=canonical_json(arguments or {}),
            decision=decision,
            layer=layer,
            reasons=canonical_json(reasons or []),
            steps=canonical_json([s.model_dump() for s in all_steps]),
            injection_score=_round(injection_score, 4),
            latency_ms=_round(latency_ms, 2),
            owasp=owasp,
            result=truncate_result(result),
            prev_hash=head.hash if head else GENESIS_HASH,
        )
        entry.hash = compute_hash(_entry_fields(entry))
        db.add(entry)
        db.commit()
    logger.debug("audit entry written", extra={"entry_id": entry_id, "decision": decision})
    return entry


def record_admin_event(
    db: Session,
    action: str,
    *,
    actor: str,
    agent_id: str | None = None,
    reasons: list[str] | None = None,
    details: dict[str, Any] | None = None,
    session_id: str | None = None,
) -> AuditEntry:
    """Audit an administrative action (freeze, policy update...) as ``admin.<action>``."""
    entry = append_entry(
        db,
        tool=f"admin.{action}",
        decision="admin",
        layer="admin",
        session_id=session_id,
        agent_id=agent_id,
        arguments={"actor": actor, **(details or {})},
        reasons=reasons,
    )
    logger.info(
        "admin action audited",
        extra={"action": action, "actor": actor, "agent_id": agent_id, "entry_id": entry.id},
    )
    return entry


@dataclass
class VerifyResult:
    valid: bool
    entries: int
    head_hash: str
    first_bad_id: int | None
    reason: str | None
    checked_at: str


def verify_chain(db: Session) -> VerifyResult:
    """Walk the whole chain and report the first entry that does not check out."""
    expected_prev = GENESIS_HASH
    total = db.scalar(select(func.count(AuditEntry.id))) or 0
    rows = db.scalars(select(AuditEntry).order_by(AuditEntry.id).execution_options(yield_per=500))
    for entry in rows:
        if entry.prev_hash != expected_prev:
            reason = "prev_hash does not match the previous entry (row deleted or reordered)"
            return _bad(total, entry, reason)
        if compute_hash(_entry_fields(entry)) != entry.hash:
            return _bad(total, entry, "hash mismatch (row contents were modified)")
        expected_prev = entry.hash
    return VerifyResult(
        valid=True,
        entries=total,
        head_hash=expected_prev,
        first_bad_id=None,
        reason=None,
        checked_at=now_iso(),
    )


def _bad(total: int, entry: AuditEntry, reason: str) -> VerifyResult:
    logger.warning(
        "audit chain verification failed", extra={"entry_id": entry.id, "reason": reason}
    )
    return VerifyResult(
        valid=False,
        entries=total,
        head_hash=entry.hash,
        first_bad_id=entry.id,
        reason=reason,
        checked_at=now_iso(),
    )
