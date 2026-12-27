"""Start-up data: demo agents, their policies and tool-description pins.

Runs from the app's lifespan hook. Demo agents are created only when
``AGENTSHIELD_SEED_DEMO_DATA`` is true **and** the agents table is empty, so
restarting never duplicates or overwrites anything an operator changed.

Tool pins are different: :func:`ensure_tool_pins` runs on every start and
pins any tool that has no pin yet ("trust on first use"). Tools that already
have a pin are left alone, so a changed description stays detectable.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.clock import now_iso
from app.core.logging import get_logger, routine_level
from app.core.security import display_prefix, hash_api_key
from app.db.models import Agent, ToolPin
from app.db.queries import add_policy_version
from app.tools.registry import ToolRegistry

logger = get_logger(__name__)


@dataclass(frozen=True)
class DemoAgent:
    id: str
    name: str
    owner: str
    tier: str
    api_key: str


# !!! DEV / DEMO ONLY !!!
# These keys are fixed and public (they are in the git history) so the demo
# agent script and the README examples work out of the box. They are only
# created when seed_demo_data is on. NEVER enable demo seeding in production;
# register real agents through POST /v1/agents, which issues random keys.
DEMO_AGENTS: tuple[DemoAgent, ...] = (
    DemoAgent("support-bot", "Support bot", "support-team", "T2", "as_demo_support_bot"),
    DemoAgent("billing-agent", "Billing agent", "finance-team", "T3", "as_demo_billing_agent"),
    DemoAgent("research-agent", "Research agent", "data-team", "T1", "as_demo_research_agent"),
    DemoAgent("devops-agent", "DevOps agent", "sre-team", "T3", "as_demo_devops_agent"),
)


def default_policy_yaml(agent_id: str, owner: str, tier: str) -> str:
    """Policy given to a brand-new agent: no tools allowed (default deny)."""
    return (
        "# Default policy: everything is denied until tools are explicitly allowed.\n"
        f"agent: {agent_id}\n"
        f"owner: {owner}\n"
        f"tier: {tier}\n"
        "allow_tools: []\n"
    )


def _policy_yaml_for(agent: DemoAgent, policies_dir: Path) -> str:
    path = policies_dir / f"{agent.id}.yaml"
    if path.is_file():
        return path.read_text(encoding="utf-8")
    logger.warning("no policy file for demo agent, using deny-all", extra={"agent_id": agent.id})
    return default_policy_yaml(agent.id, agent.owner, agent.tier)


def seed_demo_data(db: Session, policies_dir: Path, *, commit: bool = True) -> bool:
    """Create the demo agents and their version-1 policies. Returns True if seeded.

    ``commit=False`` only flushes, so the demo reset can wipe and re-seed in
    one transaction.
    """
    if db.scalar(select(func.count(Agent.id))):
        logger.debug("agents exist, skipping demo seed")
        return False
    for demo in DEMO_AGENTS:
        db.add(
            Agent(
                id=demo.id,
                name=demo.name,
                owner=demo.owner,
                tier=demo.tier,
                api_key_hash=hash_api_key(demo.api_key),
                api_key_prefix=display_prefix(demo.api_key),
                created_at=now_iso(),
            )
        )
        db.flush()
        add_policy_version(db, demo.id, _policy_yaml_for(demo, policies_dir), "seed")
    if commit:
        db.commit()
    else:
        db.flush()
    logger.log(routine_level(), "demo agents seeded", extra={"agents": len(DEMO_AGENTS)})
    return True


def ensure_tool_pins(
    db: Session, registry: ToolRegistry, actor: str = "seed", *, commit: bool = True
) -> int:
    """Pin every tool that has no pin yet. Returns how many pins were created."""
    pinned = set(db.scalars(select(ToolPin.tool)))
    created = 0
    for spec in registry.all():
        if spec.name not in pinned:
            db.add(
                ToolPin(
                    tool=spec.name,
                    description_hash=spec.description_hash,
                    pinned_by=actor,
                    pinned_at=now_iso(),
                )
            )
            created += 1
    if commit:
        db.commit()
    else:
        db.flush()
    if created:
        logger.log(routine_level(), "tool descriptions pinned", extra={"count": created})
    return created
