"""Put the whole system back to a clean demo state (dev/test only).

Before a presentation, or after a rehearsal, the dashboard should show a
fresh story: no old events, no stale approvals, no frozen agents, no
tampered tools, empty outboxes. This wipes and re-seeds everything the demo
touches:

* database, in **one transaction** and in foreign-key-safe order: approvals,
  audit entries, policy versions, tool pins, agents; then the demo agents,
  their policies and the tool pins are seeded again, and the new audit
  chain's first entry (from the genesis hash) is ``admin.demo_reset``.
  Either all of that is committed or none of it.
* in memory, **only after that commit succeeded**: tampered tool
  descriptions, the mock world (outbox, refunds, deletions, exports...)
  and the rate-limit windows. If the database part fails, memory is left
  exactly as it was, so memory and database never disagree. The pins are
  computed from the original descriptions (``registry.pristine()``)
  without touching the live registry first. All three objects are reset
  in place (same objects, fresh contents) because the app state, the
  gateway and its policy engine share them.

Deleting audit rows is normally exactly what the hash chain exists to
detect. Here it is a deliberate, dev-only wipe that starts a new chain, so
``GET /v1/audit/verify`` stays valid; the route is never mounted in prod.
"""

from __future__ import annotations

from pathlib import Path

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.db.models import Agent, Approval, AuditEntry, PolicyVersion, ToolPin
from app.demo.runner import DEMO_ACTOR, exclusive_demo
from app.gateway.audit import chain_locked, record_admin_event
from app.gateway.pipeline import Gateway
from app.seed import ensure_tool_pins, seed_demo_data
from app.tools.mock_data import reset_world

logger = get_logger(__name__)

# Children before parents: policy_versions references agents.
_WIPE_ORDER = (Approval, AuditEntry, PolicyVersion, ToolPin, Agent)


def reset_demo(db: Session, *, gateway: Gateway, policies_dir: Path) -> int:
    """Reset everything the demo touches. Returns the number of agents afterwards.

    Raises :class:`~app.demo.runner.DemoUnavailable` if a protected demo run
    (or another reset) is in progress: wiping the database under a running
    scenario would leave both half done.
    """
    with exclusive_demo():
        return _reset(db, gateway=gateway, policies_dir=policies_dir)


def _reset(db: Session, *, gateway: Gateway, policies_dir: Path) -> int:
    registry = gateway.registry
    tampered = sorted(n for n in registry.names() if registry.is_modified(n))

    try:
        # Hold the audit chain for the whole transaction, in the same lock
        # order as every other writer, so concurrent tool calls (and other
        # workers on Postgres) wait for the new chain instead of deadlocking.
        with chain_locked(db):
            for model in _WIPE_ORDER:
                db.execute(delete(model))
            seed_demo_data(db, policies_dir, commit=False)
            # Pin the reviewed descriptions, not the (still tampered) live ones.
            ensure_tool_pins(db, registry.pristine(), actor=DEMO_ACTOR, commit=False)
            # Appending commits the whole transaction (wipe + seed + pins + entry).
            record_admin_event(
                db,
                "demo_reset",
                actor=DEMO_ACTOR,
                reasons=["Demo state reset: audit log, approvals, policies, agents and pins wiped"],
                details={"restored_tools": tampered},
            )
    except Exception:
        db.rollback()
        logger.exception("demo reset failed, database and memory left unchanged")
        raise

    # Committed: now bring memory in line with the new database state.
    for name in tampered:
        registry.restore_description(name)
    reset_world(gateway.world)
    gateway.policy_engine.rate_limiter.reset()

    agents = db.scalar(select(func.count(Agent.id))) or 0
    logger.warning(
        "demo reset: audit log, approvals, policies, agents and tool pins wiped and re-seeded",
        extra={"agents": agents, "restored_tools": len(tampered)},
    )
    return agents
