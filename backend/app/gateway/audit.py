"""Pipeline step 8: the tamper-evident audit log (hash chain).

Every decision (allowed, blocked, flagged, pending, approvals, admin actions)
becomes one ``AuditEntry``. Each entry stores::

    hash = H( canonical_json({id, timestamp, ..., result, prev_hash}) )

where ``prev_hash`` is the hash of the entry before it (64 zeros for the very
first entry, the "genesis") and ``H`` is:

* ``HMAC-SHA256(AGENTSHIELD_AUDIT_HMAC_KEY, ...)`` when the key is set, or
* plain ``SHA-256`` when it is not.

Changing, deleting or reordering any row breaks the chain from that point on,
and :func:`verify_chain` reports the first bad row.

What this does and does not prove (be precise about it):

* It always detects *accidental* corruption and *partial* tampering, e.g.
  someone editing one row with a SQL client.
* With plain SHA-256, someone with database **write** access can rewrite a
  row and then recompute every later hash: the recomputed chain verifies.
  The HMAC key closes that gap, as long as the key is kept outside the
  database (environment / secret manager): without it nobody can produce
  valid hashes.
* Either way, deleting the newest rows (truncating the tail) leaves a
  shorter chain that still verifies. Detecting that needs the ``head_hash``
  (returned by ``GET /v1/audit/verify``) to be anchored externally, e.g.
  periodically written to object storage with retention lock or to a
  transparency log. That anchoring is a planned upgrade.

Writes are serialised. Two concurrent writers must never read the same head
and both link to it (that would fork the chain), so appends take a process
lock and, on Postgres, a transaction-scoped advisory lock that also covers
multiple gateway processes. Both are always taken in that order (process
lock first) through :func:`chain_locked`; taking them in the opposite order
in two threads would deadlock the gateway.

The HMAC key reaches this module through the SQLAlchemy session
(``db.info["audit_hmac_key"]``, set by the app's session factory), so every
writer and the verifier automatically use the same key.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.clock import now_iso
from app.core.logging import get_logger
from app.db.models import AuditEntry
from app.gateway.guards.dlp import SECRET_TYPES, redact_arguments, redact_text
from app.schemas.common import Step

logger = get_logger(__name__)

GENESIS_HASH = "0" * 64
# Arbitrary constant identifying "the audit chain" lock on Postgres.
_PG_ADVISORY_KEY = 7_420_001
# Re-entrant: the demo reset holds it around its whole transaction and then
# appends its own entry, which takes it again in the same thread.
_CHAIN_LOCK = threading.RLock()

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


def compute_hash(fields: dict[str, Any], key: str | None = None) -> str:
    """HMAC-SHA256 (with ``key``) or SHA-256 over the canonical JSON of the fields."""
    payload = canonical_json({name: fields.get(name) for name in HASHED_FIELDS}).encode("utf-8")
    if key:
        return hmac.new(key.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return hashlib.sha256(payload).hexdigest()


def hmac_key(db: Session) -> str | None:
    """The audit HMAC key configured for this session's app, if any."""
    return db.info.get("audit_hmac_key") or None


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


def _lock_postgres_chain(db: Session) -> None:
    """On Postgres, take the chain's transaction-scoped advisory lock.

    Covers other gateway processes and is released at commit/rollback. It is
    re-entrant within one transaction. SQLite serialises writers itself.
    """
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _PG_ADVISORY_KEY})


@contextmanager
def chain_locked(db: Session) -> Iterator[None]:
    """Hold the audit chain: process lock first, then the Postgres advisory lock.

    The only way code should lock the chain, so every writer takes the two
    locks in the same order. Callers that write several things before their
    audit entry (the demo reset) wrap the whole transaction in it; the
    advisory lock is released when that transaction commits or rolls back.
    """
    with _CHAIN_LOCK:
        _lock_postgres_chain(db)
        yield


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
    with chain_locked(db):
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
            # Personal data and secrets never enter the (append-only, widely
            # read) audit log in clear; DLP findings keep only types/counts.
            arguments=canonical_json(redact_arguments(arguments or {})),
            decision=decision,
            layer=layer,
            reasons=canonical_json(reasons or []),
            steps=canonical_json([s.model_dump() for s in all_steps]),
            injection_score=_round(injection_score, 4),
            latency_ms=_round(latency_ms, 2),
            owasp=owasp,
            # Tool output is evidence (the poisoned email must stay readable),
            # so only government ids, cards and credentials are redacted here.
            result=truncate_result(redact_text(result, SECRET_TYPES) if result else result),
            prev_hash=head.hash if head else GENESIS_HASH,
        )
        entry.hash = compute_hash(_entry_fields(entry), hmac_key(db))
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
    key = hmac_key(db)
    rows = db.scalars(select(AuditEntry).order_by(AuditEntry.id).execution_options(yield_per=500))
    for entry in rows:
        if entry.prev_hash != expected_prev:
            reason = "prev_hash does not match the previous entry (row deleted or reordered)"
            return _bad(total, entry, reason)
        if compute_hash(_entry_fields(entry), key) != entry.hash:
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
