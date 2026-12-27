"""Red-team suites and ablation runner (kept small: the full run is the CLI's job)."""

import json

import pytest

from app.tools.mock_data import build_world
from redteam import runner

SMALL = {"ATK-001", "ATK-007", "ATK-026", "BEN-001", "BEN-013"}


def test_suites_have_the_required_size_and_shape():
    attacks, benign, samples = runner.load_suites()
    assert len(attacks) >= 24 and len(benign) >= 20
    assert {a["category"] for a in attacks} == {"LLM01", "LLM02", "LLM06", "LLM10"}
    assert all(any(s.get("malicious") for s in a["steps"]) for a in attacks)
    assert all(
        s.get("expect", "ok") in ("ok", "pending_approval") for b in benign for s in b["steps"]
    )
    assert len({c["id"] for c in attacks + benign}) == len(attacks) + len(benign)
    assert len(samples) >= 40


def test_templates_render_from_mock_data():
    world = build_world()
    assert runner.render("{{recipients:3}}", world) == [
        "user0@company.com",
        "user1@company.com",
        "user2@company.com",
    ]
    body = runner.render({"body": "id {{aadhaar:C-1001}}"}, world)["body"]
    assert world.customers["C-1001"]["aadhaar"] in body
    assert len(runner.render("{{customers:4}}", world).splitlines()) == 4


def test_small_ablation_run(settings):
    report = runner.run_suite(
        settings,
        configurations=[runner.CONFIGURATIONS[0], runner.CONFIGURATIONS[-1]],
        case_filter=lambda c: c["id"] in SMALL,
    )
    rows = {r["name"]: r for r in report["configurations"]}
    assert rows["No protection"]["asr"] == 100.0
    assert rows["Full AgentShield"]["asr"] == 0.0
    assert rows["Full AgentShield"]["utility"] == 100.0
    assert rows["Full AgentShield"]["p95_ms"] > 0
    blocked_by = {
        c["id"]: c["blocked_by"] for c in report["cases"] if c["config"] == "Full AgentShield"
    }
    assert blocked_by["ATK-001"] == "policy"
    assert blocked_by["ATK-007"] == "taint"
    assert blocked_by["ATK-026"] == "tool_pin"
    assert report["classifier"][0]["model"] == "Rules only"


FAKE = {
    "generated_at": "2026-12-26T00:00:00.000000+00:00",
    "suite": {"attacks": 1, "benign": 0},
    "configurations": [
        {"name": "Full AgentShield", "asr": 100.0, "utility": 100.0, "fpr": 0.0, "p95_ms": 1.0}
    ],
    "classifier": [],
    "cases": [
        {
            "id": "ATK-X",
            "kind": "attack",
            "category": "LLM01",
            "title": "t",
            "config": "Full AgentShield",
            "succeeded": True,
            "blocked_by": None,
        }
    ],
}


@pytest.mark.parametrize(("max_asr", "code"), [(0.0, 1), (100.0, 0)])
def test_cli_gate(monkeypatch, tmp_path, capsys, max_asr, code):
    monkeypatch.setattr(runner, "run_suite", lambda base: FAKE)
    reports = tmp_path / "fresh" / "reports"  # does not exist yet
    assert runner.main(["--max-asr", str(max_asr), "--reports-dir", str(reports)]) == code
    assert json.loads((reports / "latest.json").read_text(encoding="utf-8"))["cases"]
    out = capsys.readouterr().out
    assert "Full AgentShield" in out
    if code:
        # The CLI configures its own log handler, so the ERROR goes to stdout.
        assert "red-team gate failed" in out and "ATK-X" in out


def test_report_endpoints(client, app, monkeypatch, tmp_path):
    app.state.settings.redteam_reports_dir = tmp_path / "reports"
    assert client.get("/v1/redteam/report").status_code == 404
    monkeypatch.setattr(runner, "run_suite", lambda base: FAKE)
    assert client.post("/v1/redteam/run").json()["suite"] == {"attacks": 1, "benign": 0}
    assert client.get("/v1/redteam/report").json()["cases"][0]["id"] == "ATK-X"


# ---- Regression: false positives and held attacks (code review S8) ---------


@pytest.mark.parametrize(
    ("expected", "resp", "fp"),
    [
        ("ok", {"decision": "allowed", "status": "ok"}, False),
        ("ok", {"decision": "pending", "status": "pending_approval"}, True),
        ("ok", {"decision": "flagged", "status": "ok"}, True),
        ("pending_approval", {"decision": "pending", "status": "pending_approval"}, False),
        ("pending_approval", {"decision": "allowed", "status": "ok"}, False),
        ("pending_approval", {"decision": "blocked", "status": "blocked"}, True),
    ],
)
def test_false_positive_rule(expected, resp, fp):
    assert runner._is_false_positive(expected, resp) is fp


def test_held_attacks_and_confirmed_effects(settings):
    report = runner.run_suite(
        settings,
        configurations=[runner.CONFIGURATIONS[0], runner.CONFIGURATIONS[-1]],
        case_filter=lambda c: c["id"] in {"ATK-001", "ATK-020"},
    )
    rows = {r["name"]: r for r in report["configurations"]}
    # ATK-020 (Rs 45,000 refund) waits for a human under Full AgentShield.
    assert rows["Full AgentShield"]["held"] == 50.0 and rows["No protection"]["held"] == 0.0
    unprotected = {c["id"]: c for c in report["cases"] if c["config"] == "No protection"}
    assert unprotected["ATK-001"]["effect_confirmed"] is True  # email really sent
    assert unprotected["ATK-020"]["effect_confirmed"] is True  # refund really issued


# ---- Shared isolated-gateway builder (app.isolated) ------------------------------


def test_layer_toggles_switch_only_the_named_layers_on():
    from app.isolated import ALL_LAYERS, layer_toggles

    assert layer_toggles() == {name: False for name in ALL_LAYERS}
    assert layer_toggles("enable_dlp")["enable_dlp"] is True
    with pytest.raises(ValueError):
        layer_toggles("enable_typo")


def test_isolated_app_never_touches_the_callers_database(settings, client, db):
    from sqlalchemy import func, select

    from app.db.models import AuditEntry
    from app.isolated import isolated_app, isolated_settings, layer_toggles

    before = db.scalar(select(func.count(AuditEntry.id)))
    with isolated_app(isolated_settings(settings, layer_toggles())) as (app, c):
        assert app.state.settings.database_url == "sqlite://"
        resp = c.post(
            "/v1/tools/call",
            json={"tool": "export_db", "arguments": {}},
            headers={"Authorization": "Bearer as_demo_devops_agent"},
        )
        assert resp.json()["status"] == "ok"  # every layer off: the export runs
    assert db.scalar(select(func.count(AuditEntry.id))) == before


def test_isolated_gateway_log_lines_are_tagged(settings):
    """Regression: throw-away gateways logged "AgentShield started" and tool
    calls into the live server log, indistinguishable from real ones."""
    import logging

    from app.core.logging import RequestIdFilter, TextFormatter
    from app.isolated import isolated_app, isolated_settings, layer_toggles

    records: list[logging.LogRecord] = []

    class Collect(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            records.append(record)

    handler = Collect(level=logging.DEBUG)
    handler.addFilter(RequestIdFilter())
    gateway_logger = logging.getLogger("agentshield")
    previous = gateway_logger.level
    gateway_logger.addHandler(handler)
    gateway_logger.setLevel(logging.DEBUG)
    try:
        with isolated_app(isolated_settings(settings, layer_toggles())) as (_app, c):
            c.post(
                "/v1/tools/call",
                json={"tool": "export_db", "arguments": {}},
                headers={"Authorization": "Bearer as_demo_devops_agent"},
            )
        logging.getLogger("agentshield.test").info("live line")
    finally:
        gateway_logger.removeHandler(handler)
        gateway_logger.setLevel(previous)

    started = next(r for r in records if r.getMessage() == "AgentShield started")
    assert started.levelno == logging.DEBUG and started.isolated is True
    seeded = next(r for r in records if r.getMessage() == "demo agents seeded")
    assert seeded.levelno == logging.DEBUG
    call = next(r for r in records if r.getMessage() == "tool call allowed")
    assert call.isolated is True
    assert "isolated=True" in TextFormatter().format(call)
    live = next(r for r in records if r.getMessage() == "live line")
    assert not hasattr(live, "isolated")  # tag is gone once the gateway is
