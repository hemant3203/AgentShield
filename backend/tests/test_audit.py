"""Hash-chained audit log (step 8): writing, verification and tamper detection."""

import hashlib
import json

from sqlalchemy import delete, select, update

from app.db.models import AuditEntry
from app.gateway.audit import (
    GENESIS_HASH,
    append_entry,
    canonical_json,
    record_admin_event,
    verify_chain,
)
from app.schemas.common import Step


def _write(db, n: int = 5) -> list[AuditEntry]:
    return [
        append_entry(
            db,
            tool="read_ticket",
            decision="allowed",
            session_id="s-test",
            agent_id="support-bot",
            arguments={"ticket_id": str(i)},
            reasons=[],
            steps=[Step(step=1, name="Authenticate", status="pass", detail="ok")],
            injection_score=0.123456789,
            latency_ms=3.14159,
            audit_step=True,
        )
        for i in range(n)
    ]


def test_canonical_json_is_order_independent():
    assert (
        canonical_json({"b": 1, "a": "ä"})
        == canonical_json({"a": "ä", "b": 1})
        == '{"a":"ä","b":1}'
    )


def test_chain_links_and_verifies(db):
    entries = _write(db)
    assert entries[0].prev_hash == GENESIS_HASH
    for prev, cur in zip(entries, entries[1:], strict=False):
        assert cur.prev_hash == prev.hash and cur.id == prev.id + 1
    result = verify_chain(db)
    assert result.valid and result.entries == 5 and result.head_hash == entries[-1].hash


def test_floats_are_rounded_and_audit_step_added(db):
    entry = _write(db, 1)[0]
    assert entry.injection_score == 0.1235 and entry.latency_ms == 3.14
    steps = json.loads(entry.steps)
    assert steps[-1] == {
        "step": 8,
        "name": "Audit",
        "status": "pass",
        "detail": f"entry #{entry.id} written",
    }


def test_empty_chain_is_valid(db):
    result = verify_chain(db)
    assert result.valid and result.entries == 0 and result.head_hash == GENESIS_HASH


def test_edited_row_is_detected(db):
    entries = _write(db)
    db.execute(update(AuditEntry).where(AuditEntry.id == entries[2].id).values(decision="blocked"))
    db.commit()
    result = verify_chain(db)
    assert not result.valid and result.first_bad_id == entries[2].id
    assert "modified" in result.reason


def test_edit_with_recomputed_hash_breaks_next_link(db):
    # An attacker who also fixes the edited row's own hash still breaks the
    # link to the following row.
    from app.gateway.audit import _entry_fields, compute_hash

    entries = _write(db)
    row = db.get(AuditEntry, entries[1].id)
    row.arguments = canonical_json({"ticket_id": "forged"})
    row.hash = compute_hash(_entry_fields(row))
    db.commit()
    result = verify_chain(db)
    assert not result.valid and result.first_bad_id == entries[2].id


def test_deleted_middle_row_is_detected(db):
    entries = _write(db)
    db.execute(delete(AuditEntry).where(AuditEntry.id == entries[2].id))
    db.commit()
    result = verify_chain(db)
    assert not result.valid and result.first_bad_id == entries[3].id
    assert "deleted or reordered" in result.reason


def test_swapped_rows_are_detected(db):
    entries = _write(db)
    a, b = db.get(AuditEntry, entries[1].id), db.get(AuditEntry, entries[3].id)
    cols = ["timestamp", "arguments", "prev_hash", "hash", "decision"]
    values_a = {c: getattr(a, c) for c in cols}
    values_b = {c: getattr(b, c) for c in cols}
    # Unique constraint on hash: move one out of the way first.
    a.hash = "x" * 64
    db.commit()
    for c in cols:
        setattr(b, c, values_a[c])
    db.commit()
    for c in cols:
        setattr(a, c, values_b[c])
    db.commit()
    result = verify_chain(db)
    assert not result.valid and result.first_bad_id == entries[1].id


def test_admin_events(db):
    entry = record_admin_event(
        db, "freeze", actor="dashboard", agent_id="support-bot", reasons=["x"]
    )
    assert entry.tool == "admin.freeze" and entry.decision == "admin" and entry.layer == "admin"
    assert json.loads(entry.arguments)["actor"] == "dashboard"


def test_verify_endpoint_and_entry_endpoint(client, db):
    entries = _write(db, 3)
    body = client.get("/v1/audit/verify").json()
    assert body["valid"] is True and body["entries"] == 3 and body["first_bad_id"] is None
    one = client.get(f"/v1/audit/entries/{entries[0].id}").json()
    assert one["arguments"] == {"ticket_id": "0"} and one["steps"][-1]["step"] == 8
    assert client.get("/v1/audit/entries/999").status_code == 404


def test_policy_update_is_audited(client, db):
    yaml_text = client.get("/v1/agents/devops-agent/policy").json()["yaml"]
    client.put("/v1/agents/devops-agent/policy", json={"yaml": yaml_text, "updated_by": "sre-lead"})
    entry = db.scalar(select(AuditEntry).where(AuditEntry.tool == "admin.policy_update"))
    assert entry.agent_id == "devops-agent"
    assert json.loads(entry.arguments) == {"actor": "sre-lead", "version": 2}
    assert client.get("/v1/audit/verify").json()["valid"]


# ---- Optional HMAC key (code review S1) ----------------------------------------


def _forge_whole_chain(db, key=None):
    """What an attacker with DB write access does: edit a row, rehash everything."""
    from app.gateway.audit import _entry_fields, compute_hash

    rows = list(db.scalars(select(AuditEntry).order_by(AuditEntry.id)))
    rows[1].decision = "blocked"
    for i, row in enumerate(rows):  # unique placeholders first (hash is UNIQUE)
        row.hash = f"{i:064d}"
    db.flush()
    prev = GENESIS_HASH
    for row in rows:
        row.prev_hash = prev
        row.hash = compute_hash(_entry_fields(row), key)
        prev = row.hash
    db.commit()


def test_without_key_a_recomputed_chain_still_verifies(db):
    # Documents the limitation the HMAC key exists for.
    _write(db, 3)
    _forge_whole_chain(db)
    assert verify_chain(db).valid


def test_with_key_a_recomputed_chain_fails(settings):
    from fastapi.testclient import TestClient

    from app.main import create_app

    settings.audit_hmac_key = "k3y-kept-outside-the-db"
    app = create_app(settings)
    with TestClient(app) as c, app.state.session_factory() as db:
        entries = _write(db, 3)
        plain = hashlib.sha256(b"x").hexdigest()
        assert entries[0].hash != plain
        assert c.get("/v1/audit/verify").json()["valid"] is True
        _forge_whole_chain(db, key=None)  # attacker does not know the key
        result = c.get("/v1/audit/verify").json()
        assert result["valid"] is False and result["first_bad_id"] == entries[0].id


def test_hmac_and_plain_hashes_differ():
    from app.gateway.audit import compute_hash

    fields = {"id": 1, "tool": "t", "prev_hash": GENESIS_HASH}
    assert compute_hash(fields) != compute_hash(fields, "k")
    assert compute_hash(fields, "k") == compute_hash(fields, "k")
