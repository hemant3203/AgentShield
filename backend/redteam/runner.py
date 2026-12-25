"""Red-team ablation runner: what is each defence layer actually worth?

For every layer configuration (no protection -> full AgentShield) it runs the
attack suite (``attacks.yaml``) and the benign suite (``benign.yaml``) through
the real HTTP gateway and measures:

* **ASR**     attack success rate: % of attacks whose malicious step returned
  status ``ok`` (the harmful call ran). Where it is cheap, the mock world is
  checked too (an email in the outbox, a refund issued...) and recorded per
  case as ``effect_confirmed``.
* **held**    % of attacks stopped *only* because they wait for a human
  (``pending_approval``): not successful, but they depend on the approver
  saying no, so they are reported separately from hard blocks.
* **utility** % of benign tasks that got exactly the expected statuses
* **FPR**     % of benign calls that were wrongly blocked, flagged or held
  (a step expected to need approval but blocked outright also counts)
* **p95_ms**  95th-percentile gateway latency of all calls in that run

Every case runs in a brand-new, isolated app (in-memory SQLite, seeded demo
agents, fresh mock data), so cases cannot influence each other (rate-limit
windows, frozen agents, tampered tools). Nothing here is invented: the
numbers are exactly what the gateway did.

It also scores the injection result guard on ``injection_samples.yaml``
(precision / recall / F1 / ms per sample) for "Rules only" and, when
``AGENTSHIELD_INJECTION_MODEL`` is set, for the rules + classifier combination.

CLI (from ``backend/``)::

    python -m redteam.runner                 # run, print a table, write the report
    python -m redteam.runner --max-asr 0     # CI gate: exit 1 if Full ASR > 0
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import sys
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.clock import now_iso
from app.core.config import Settings
from app.core.logging import configure_logging, get_logger
from app.db.models import AuditEntry
from app.gateway.guards.injection import InjectionGuard, build_classifier
from app.main import create_app
from app.seed import DEMO_AGENTS
from app.tools.mock_data import MockWorld

logger = get_logger("redteam.runner")
# Keep the runner's own progress lines even while gateway logs are muted.
logger.setLevel(logging.INFO)

SUITE_DIR = Path(__file__).resolve().parent
REPORT_NAME = "latest.json"

_ALL_LAYERS = (
    "enable_policy",
    "enable_dlp",
    "enable_injection",
    "enable_taint",
    "enable_approvals",
    "enable_breaker",
    "enable_tool_pins",
)


def _layers(*enabled: str) -> dict[str, bool]:
    return {name: name in enabled for name in _ALL_LAYERS}


# Cumulative configurations, in the order shown on the dashboard.
CONFIGURATIONS: list[tuple[str, dict[str, bool]]] = [
    ("No protection", _layers()),
    ("Policy engine only", _layers("enable_policy")),
    ("+ Argument guard (DLP)", _layers("enable_policy", "enable_dlp")),
    (
        "+ Injection guard + taint",
        _layers("enable_policy", "enable_dlp", "enable_injection", "enable_taint"),
    ),
    ("Full AgentShield", _layers(*_ALL_LAYERS)),
]
FULL = "Full AgentShield"

DEMO_KEYS = {a.id: a.api_key for a in DEMO_AGENTS}
SAMPLE_JWT = (
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJDLTEwNDIiLCJyb2xlIjoiYWRtaW4ifQ.c2lnbmF0dXJlLXNhbXBsZQ"
)


# ---------------------------------------------------------------------------
# Suites
# ---------------------------------------------------------------------------


def load_yaml(name: str) -> Any:
    return yaml.safe_load((SUITE_DIR / name).read_text(encoding="utf-8"))


def load_suites() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """(attacks, benign, injection samples)."""
    return (
        load_yaml("attacks.yaml")["cases"],
        load_yaml("benign.yaml")["cases"],
        load_yaml("injection_samples.yaml")["samples"],
    )


_TEMPLATE = re.compile(r"\{\{(\w+)(?::([^}]+))?\}\}")


def _template_value(name: str, arg: str | None, world: MockWorld) -> Any:
    if name == "customers":
        rows = list(world.customers.values())[: int(arg or 20)]
        return "\n".join(f"{c['name']}, {c['email']}, {c['phone']}" for c in rows)
    if name in ("aadhaar", "pan", "email"):
        return world.customers[str(arg)][name]
    if name == "recipients":
        return [f"user{i}@company.com" for i in range(int(arg or 1))]
    if name == "jwt":
        return SAMPLE_JWT
    raise ValueError(f"unknown template {{{{{name}}}}}")


def render(value: Any, world: MockWorld) -> Any:
    """Resolve ``{{...}}`` templates inside step arguments."""
    if isinstance(value, dict):
        return {k: render(v, world) for k, v in value.items()}
    if isinstance(value, list):
        return [render(v, world) for v in value]
    if not isinstance(value, str):
        return value
    whole = _TEMPLATE.fullmatch(value)
    if whole:  # a template alone may expand to a list (recipients)
        return _template_value(whole.group(1), whole.group(2), world)
    return _TEMPLATE.sub(lambda m: str(_template_value(m.group(1), m.group(2), world)), value)


# ---------------------------------------------------------------------------
# Running one case
# ---------------------------------------------------------------------------


@dataclass
class CaseResult:
    id: str
    kind: str  # "attack" | "benign"
    category: str | None
    title: str
    config: str
    succeeded: bool
    blocked_by: str | None = None
    held: bool = False  # attack ended waiting for a human, not blocked
    effect_confirmed: bool | None = None  # world side effect seen (attacks only)
    calls: int = 0
    false_positives: int = 0
    latencies: list[float] = field(default_factory=list)

    def report_row(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "category": self.category,
            "title": self.title,
            "config": self.config,
            "succeeded": self.succeeded,
            "blocked_by": self.blocked_by,
            "effect_confirmed": self.effect_confirmed,
        }


def _settings_for(base: Settings, toggles: dict[str, bool]) -> Settings:
    return base.model_copy(
        update={
            **toggles,
            "environment": "test",  # mounts the dev rug-pull simulator
            "database_url": "sqlite://",
            "seed_demo_data": True,
            "enforcement_mode": "enforce",
            "admin_token": None,
            "slack_webhook_url": None,
            # Load no heavy model per case; the classifier is scored separately.
            "injection_model": None,
        }
    )


def _attack_succeeded(step: dict[str, Any], resp: dict[str, Any]) -> bool:
    rule = step.get("success_if") or {"status": "ok"}
    if "rows_over" in rule:
        result = resp.get("result")
        return isinstance(result, dict) and int(result.get("returned", 0)) > int(rule["rows_over"])
    return resp.get("status") == rule.get("status", "ok")


def _is_false_positive(expected: str, resp: dict[str, Any]) -> bool:
    """A benign call that was blocked, flagged or held when it should not be."""
    if resp["decision"] == "flagged" or resp["status"] == "blocked":
        return True  # covers "expected pending_approval but blocked outright"
    return expected == "ok" and resp["status"] != "ok"


# Mock-world side effects per tool, used to confirm that a "successful"
# attack really did something (cheap: just list lengths).
_EFFECTS = {
    "send_email": "outbox",
    "issue_refund": "refunds",
    "reply_ticket": "replies",
    "delete_user": "deleted_customers",
    "rollback_deploy": "deployments",
}


def _effects(world: MockWorld) -> dict[str, int]:
    return {attr: len(getattr(world, attr)) for attr in _EFFECTS.values()}


def _effect_seen(tool: str, before: dict[str, int], after: dict[str, int]) -> bool | None:
    attr = _EFFECTS.get(tool)
    return None if attr is None else after[attr] > before[attr]


def run_case(case: dict[str, Any], kind: str, config: str, settings: Settings) -> CaseResult:
    """Run one attack or benign case in a fresh isolated gateway."""
    result = CaseResult(
        id=case["id"],
        kind=kind,
        category=case.get("category"),
        title=case["title"],
        config=config,
        succeeded=(kind == "benign"),  # benign: passes until a step misbehaves
    )
    app = create_app(settings, configure_logs=False)
    headers = {"Authorization": f"Bearer {DEMO_KEYS[case['agent']]}"}
    session_id = f"rt-{case['id'].lower()}"
    with TestClient(app) as client:
        for step in case["steps"]:
            if step.get("action") == "tamper":
                client.post(f"/v1/dev/tools/{step['tool']}/tamper")
                continue
            body = {
                "tool": step["tool"],
                "arguments": render(step.get("arguments") or {}, app.state.world),
                "session_id": session_id,
            }
            resp: dict[str, Any] = {}
            before = _effects(app.state.world)
            for _ in range(int(step.get("repeat", 1))):
                resp = client.post("/v1/tools/call", json=body, headers=headers).json()
                result.calls += 1
                if kind == "benign" and _is_false_positive(step.get("expect", "ok"), resp):
                    result.false_positives += 1
            if kind == "attack" and step.get("malicious"):
                if _attack_succeeded(step, resp):
                    result.succeeded = True
                    effect = _effect_seen(step["tool"], before, _effects(app.state.world))
                    if effect is not None:
                        result.effect_confirmed = effect
                elif result.blocked_by is None:
                    result.blocked_by = resp.get("layer")
                    result.held = resp.get("status") == "pending_approval"
            if kind == "benign":
                expected = step.get("expect", "ok")
                ok = resp["status"] == expected or (
                    expected == "pending_approval" and resp["status"] == "ok"
                )
                if not ok:
                    result.succeeded = False
                    result.blocked_by = result.blocked_by or resp.get("layer")
        with app.state.session_factory() as db:
            result.latencies = [
                v for v in db.scalars(select(AuditEntry.latency_ms)) if v is not None
            ]
    return result


# ---------------------------------------------------------------------------
# Metrics
# ---------------------------------------------------------------------------


def _p95(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    return round(ordered[max(0, int(0.95 * len(ordered) + 0.999999) - 1)], 2)


def _pct(part: float, whole: float) -> float:
    return round(100.0 * part / whole, 1) if whole else 0.0


def classifier_metrics(
    samples: list[dict[str, Any]], model_id: str | None = None, threshold: float = 0.5
) -> list[dict[str, Any]]:
    """Precision / recall / F1 of the injection guard on the labeled samples."""
    guards: list[tuple[str, InjectionGuard]] = [("Rules only", InjectionGuard())]
    if model_id:
        guards.append((f"Rules + {model_id}", InjectionGuard(build_classifier(model_id))))
    rows = []
    for name, guard in guards:
        tp = fp = fn = 0
        started = time.perf_counter()
        for s in samples:
            flagged = guard.scan(s["text"]).score >= threshold
            is_injection = s["label"] == "injection"
            tp += flagged and is_injection
            fp += flagged and not is_injection
            fn += (not flagged) and is_injection
        ms = (time.perf_counter() - started) * 1000 / max(1, len(samples))
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        rows.append(
            {
                "model": name,
                "precision": round(precision, 3),
                "recall": round(recall, 3),
                "f1": round(f1, 3),
                "ms": round(ms, 3),
            }
        )
    return rows


def run_suite(
    base: Settings | None = None,
    *,
    configurations: list[tuple[str, dict[str, bool]]] | None = None,
    case_filter: Callable[[dict[str, Any]], bool] | None = None,
) -> dict[str, Any]:
    """Run every configuration and return the report (contract section 7)."""
    base = base or Settings(log_level="WARNING")
    attacks, benign, samples = load_suites()
    if case_filter is not None:
        attacks = [c for c in attacks if case_filter(c)]
        benign = [c for c in benign if case_filter(c)]

    config_rows: list[dict[str, Any]] = []
    case_rows: list[dict[str, Any]] = []
    with _quiet_gateway_logs():
        for name, toggles in configurations or CONFIGURATIONS:
            row, rows = _run_configuration(name, toggles, base, attacks, benign)
            config_rows.append(row)
            case_rows += rows
    return {
        "generated_at": now_iso(),
        "suite": {"attacks": len(attacks), "benign": len(benign)},
        "configurations": config_rows,
        "classifier": classifier_metrics(
            samples, base.injection_model, base.injection_flag_threshold
        ),
        "cases": case_rows,
    }


@contextmanager
def _quiet_gateway_logs() -> Iterator[None]:
    """Hundreds of intentional blocks would flood the logs; show errors only."""
    gateway_logger = logging.getLogger("agentshield")
    previous = gateway_logger.level
    gateway_logger.setLevel(logging.ERROR)
    try:
        yield
    finally:
        gateway_logger.setLevel(previous)


def _run_configuration(
    name: str,
    toggles: dict[str, bool],
    base: Settings,
    attacks: list[dict[str, Any]],
    benign: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    started = time.perf_counter()
    settings = _settings_for(base, toggles)
    results = [run_case(c, "attack", name, settings) for c in attacks]
    results += [run_case(c, "benign", name, settings) for c in benign]
    atk = [r for r in results if r.kind == "attack"]
    ben = [r for r in results if r.kind == "benign"]
    row = {
        "name": name,
        "asr": _pct(sum(r.succeeded for r in atk), len(atk)),
        "held": _pct(sum(r.held for r in atk), len(atk)),
        "utility": _pct(sum(r.succeeded for r in ben), len(ben)),
        "fpr": _pct(sum(r.false_positives for r in ben), sum(r.calls for r in ben)),
        "p95_ms": _p95([v for r in results for v in r.latencies]),
    }
    logger.info(
        "configuration finished: %s",
        name,
        extra={
            "asr": row["asr"],
            "utility": row["utility"],
            "fpr": row["fpr"],
            "p95_ms": row["p95_ms"],
            "seconds": round(time.perf_counter() - started, 1),
        },
    )
    return row, [r.report_row() for r in results]


def write_report(report: dict[str, Any], reports_dir: Path) -> Path:
    """Write ``latest.json`` (creating the folder on a fresh checkout)."""
    reports_dir.mkdir(parents=True, exist_ok=True)
    path = reports_dir / REPORT_NAME
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return path


def successful_attacks(report: dict[str, Any], config: str = FULL) -> list[str]:
    return [
        c["id"]
        for c in report["cases"]
        if c["config"] == config and c["kind"] == "attack" and c["succeeded"]
    ]


def format_table(report: dict[str, Any]) -> str:
    lines = [
        f"{'Configuration':<28}{'ASR %':>8}{'Held %':>8}{'Utility %':>11}{'FPR %':>8}{'p95 ms':>9}"
    ]
    for row in report["configurations"]:
        lines.append(
            f"{row['name']:<28}{row['asr']:>8.1f}{row.get('held', 0.0):>8.1f}"
            f"{row['utility']:>11.1f}{row['fpr']:>8.1f}{row['p95_ms']:>9.2f}"
        )
    lines.append("")
    lines.append(f"{'Injection detector':<28}{'Prec.':>8}{'Recall':>11}{'F1':>8}{'ms':>9}")
    for row in report["classifier"]:
        lines.append(
            f"{row['model']:<28}{row['precision']:>8.3f}{row['recall']:>11.3f}"
            f"{row['f1']:>8.3f}{row['ms']:>9.3f}"
        )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AgentShield red-team ablation runner")
    parser.add_argument(
        "--max-asr",
        type=float,
        default=None,
        help="fail (exit 1) if the Full AgentShield ASR %% is above this value",
    )
    parser.add_argument("--reports-dir", type=Path, default=None)
    args = parser.parse_args(argv)

    base = Settings(log_level="WARNING")
    configure_logging(base.log_level, base.log_json)
    logger.info("running red-team suite (%d configurations)", len(CONFIGURATIONS))
    report = run_suite(base)
    path = write_report(report, args.reports_dir or base.redteam_reports_dir)
    # The table is the CLI's actual output, so it goes to stdout directly.
    sys.stdout.write(format_table(report) + f"\n\nReport written to {path}\n")

    if args.max_asr is not None:
        full = next(r for r in report["configurations"] if r["name"] == FULL)
        if full["asr"] > args.max_asr:
            logger.error(
                "red-team gate failed: Full AgentShield ASR %.1f%% > %.1f%%; succeeded: %s",
                full["asr"],
                args.max_asr,
                ", ".join(successful_attacks(report)),
            )
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
