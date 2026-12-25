"""Database layer: schema creation, model defaults and constraints."""

import pytest
from sqlalchemy import inspect
from sqlalchemy.exc import IntegrityError

from app.core.clock import now_iso, parse_iso
from app.core.config import Settings
from app.db.models import Agent, PolicyVersion
from app.db.session import create_db_engine, create_session_factory, init_db


def test_startup_creates_all_tables(client, app):
    tables = set(inspect(app.state.engine).get_table_names())
    assert {"agents", "policy_versions", "audit_log", "approvals", "tool_pins"} <= tables


def test_agent_defaults(db):
    agent = Agent(
        id="test-agent",
        name="Test agent",
        owner="qa",
        tier="T1",
        api_key_hash="0" * 64,
        api_key_prefix="as_test",
    )
    db.add(agent)
    db.commit()
    stored = db.get(Agent, "test-agent")
    assert stored.status == "active"
    assert stored.frozen_reason is None
    # created_at is a timezone-aware ISO string
    assert parse_iso(stored.created_at).tzinfo is not None


def test_policy_version_is_unique_per_agent(db):
    db.add(
        Agent(id="a", name="A", owner="o", tier="T0", api_key_hash="1" * 64, api_key_prefix="as_a")
    )
    db.add(PolicyVersion(agent_id="a", version=1, yaml="agent: a", updated_by="t"))
    db.commit()
    db.add(PolicyVersion(agent_id="a", version=1, yaml="agent: a", updated_by="t"))
    with pytest.raises(IntegrityError):
        db.commit()


def test_in_memory_database_is_shared_across_sessions():
    # The red-team runner relies on this: StaticPool keeps one connection.
    engine = create_db_engine("sqlite://")
    init_db(engine)
    factory = create_session_factory(engine)
    with factory() as s1:
        s1.add(
            Agent(
                id="m", name="M", owner="o", tier="T0", api_key_hash="2" * 64, api_key_prefix="as_m"
            )
        )
        s1.commit()
    with factory() as s2:
        assert s2.get(Agent, "m") is not None


def test_iso_timestamps_sort_lexicographically():
    a = now_iso()
    b = now_iso()
    assert len(a) == len(b) and a <= b


def test_layer_toggles_default_on():
    s = Settings()
    assert all(
        [
            s.enable_policy,
            s.enable_dlp,
            s.enable_injection,
            s.enable_taint,
            s.enable_approvals,
            s.enable_breaker,
            s.enable_tool_pins,
        ]
    )
    assert s.approval_ttl_min == 30
    assert s.injection_flag_threshold < s.injection_quarantine_threshold


def test_cors_origins_accepts_json_list(monkeypatch):
    monkeypatch.setenv("AGENTSHIELD_CORS_ORIGINS", '["http://example.test"]')
    assert Settings().cors_origins == ["http://example.test"]


# ---- Regression: unsafe production settings (code review M6) ----------------


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"seed_demo_data": False}, "AGENTSHIELD_ADMIN_TOKEN"),
        ({"admin_token": "x"}, "AGENTSHIELD_SEED_DEMO_DATA"),
    ],
)
def test_prod_refuses_unsafe_settings(overrides, message):
    from pydantic import ValidationError

    with pytest.raises(ValidationError) as exc:
        Settings(environment="prod", **overrides)
    assert message in str(exc.value)


def test_prod_with_token_and_no_demo_seed_is_accepted():
    s = Settings(environment="prod", admin_token="x", seed_demo_data=False)
    assert s.environment == "prod"


# ---- .env lookup (writer review) ---------------------------------------------


def test_env_files_include_repo_root_then_backend():
    from app.core.config import BACKEND_DIR, REPO_DIR

    assert Settings.model_config["env_file"] == (REPO_DIR / ".env", BACKEND_DIR / ".env")


def test_env_example_is_readable_by_the_backend(tmp_path):
    from app.core.config import REPO_DIR

    root_env = tmp_path / ".env"
    root_env.write_text((REPO_DIR / ".env.example").read_text(encoding="utf-8"), encoding="utf-8")
    backend_env = tmp_path / "backend.env"
    backend_env.write_text("AGENTSHIELD_LOG_LEVEL=DEBUG\n", encoding="utf-8")
    s = Settings(_env_file=(root_env, backend_env))
    assert s.environment == "dev" and s.enforcement_mode == "enforce"
    assert s.admin_token in (None, "")  # empty value with an inline comment
    assert s.log_level == "DEBUG"  # backend/.env overrides the root file
