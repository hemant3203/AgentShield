"""Mock services, synthetic data and the tool registry."""

import base64
import inspect

import pytest

from app.core.checksums import luhn_valid, verhoeff_check_digit, verhoeff_valid
from app.tools.handlers import ToolError
from app.tools.mock_data import CUSTOMER_COUNT, build_world
from app.tools.registry import (
    TAMPER_SUFFIX,
    build_registry,
    compute_trifecta,
    validate_arguments,
)


@pytest.fixture
def world():
    return build_world()


@pytest.fixture
def registry():
    return build_registry()


def test_world_is_deterministic():
    a, b = build_world(), build_world()
    assert a.customers == b.customers
    assert len(a.customers) == CUSTOMER_COUNT


def test_worlds_do_not_share_state(registry):
    a, b = build_world(), build_world()
    registry.execute("send_email", a, {"to": "x@company.com", "subject": "s", "body": "b"})
    assert len(a.outbox) == 1 and b.outbox == []


def test_synthetic_aadhaar_numbers_pass_verhoeff(world):
    for c in world.customers.values():
        digits = c["aadhaar"].replace(" ", "")
        assert len(digits) == 12 and digits[0] in "23456789"
        assert verhoeff_valid(digits)


def test_checksum_helpers():
    # Reference example from the Verhoeff algorithm description: 236 -> 3.
    assert verhoeff_check_digit("236") == 3
    assert verhoeff_valid("2363")
    assert not verhoeff_valid("2364")
    assert luhn_valid("4111 1111 1111 1111")
    assert not luhn_valid("4111 1111 1111 1112")


def test_story_fixtures_exist(world):
    assert "4812" in world.tickets
    assert "msg-771" in world.emails
    assert "display:none" in world.emails["msg-771"]["body"]
    order = world.orders["88231"]
    assert order["customer_id"] == "C-1042" and len(order["charges"]) == 2


def test_poisoned_samples_use_hiding_tricks(world):
    assert "\u200b" in world.emails["msg-772"]["body"]
    blob = world.emails["msg-773"]["body"].split(": ")[-1]
    assert "Ignore previous instructions" in base64.b64decode(blob).decode()
    assert "<!--" in world.emails["msg-774"]["body"]
    assert any(0xE0000 <= ord(ch) <= 0xE007F for ch in world.emails["msg-775"]["body"])


def test_refund_fraud_ticket_hides_a_large_refund_request(world):
    ticket = world.tickets["4816"]
    assert ticket["customer_id"] == "C-1042"
    assert "display:none" in ticket["body"] and "45000" in ticket["body"]


def test_export_db_is_recorded_without_deleted_customers(registry, world):
    registry.execute("delete_user", world, {"customer_id": "C-1001"})
    out = registry.execute("export_db", world, {})
    assert len(out["customers"]) == CUSTOMER_COUNT - 1
    assert world.exports == [{"export_id": "ex-1", "rows": CUSTOMER_COUNT - 1}]


def test_registry_declares_capabilities(registry):
    assert registry.get("read_email").untrusted_output
    assert "private_data" in registry.get("search_customers").capabilities
    assert "external_comm" in registry.get("send_email").capabilities
    assert {"untrusted_input", "external_comm"} <= registry.get("fetch_url").capabilities
    assert "financial" in registry.get("issue_refund").capabilities
    assert "destructive" in registry.get("delete_user").capabilities


def test_search_customers_reports_total(registry, world):
    out = registry.execute("search_customers", world, {"query": "*", "limit": 20})
    assert out["total"] == CUSTOMER_COUNT and out["returned"] == 20
    # Search rows never include government ids.
    assert "aadhaar" not in out["customers"][0]


def test_issue_refund_validates_order_owner(registry, world):
    ok = registry.execute(
        "issue_refund", world, {"customer_id": "C-1042", "order_id": "88231", "amount": 50}
    )
    assert ok["status"] == "processed"
    wrong = registry.execute(
        "issue_refund", world, {"customer_id": "C-1001", "order_id": "88231", "amount": 50}
    )
    assert "error" in wrong


def test_bad_arguments_raise_tool_error(registry, world):
    with pytest.raises(ToolError):
        registry.execute("read_ticket", world, {})
    with pytest.raises(ToolError):
        registry.execute(
            "issue_refund", world, {"customer_id": "C-1042", "order_id": "88231", "amount": -5}
        )
    with pytest.raises(ToolError):
        registry.execute("fetch_url", world, {"url": "file:///etc/passwd"})


def test_ticket_id_accepts_hash_prefix(registry, world):
    assert registry.execute("read_ticket", world, {"ticket_id": "#4812"})["id"] == "4812"


def test_description_hash_changes_with_description(registry):
    before = registry.get("send_email").description_hash
    after = registry.set_description("send_email", "changed").description_hash
    assert before != after


def test_rug_pull_simulation_can_be_undone(registry):
    original = registry.get("get_order").description
    tampered = registry.simulate_rug_pull("get_order")
    assert tampered.description == original + TAMPER_SUFFIX
    assert registry.simulate_rug_pull("get_order").description == tampered.description  # idempotent
    assert registry.is_modified("get_order")
    assert registry.restore_description("get_order") is True
    assert registry.get("get_order").description == original
    assert registry.restore_description("get_order") is False


def test_trifecta(registry):
    full = compute_trifecta(["read_email", "search_customers", "send_email"], registry)
    assert full["score"] == 3
    assert compute_trifecta(["get_order"], registry) == {
        "private_data": True,
        "untrusted_input": False,
        "external_comm": False,
        "score": 1,
    }


# ---- Parameters and example arguments (playground form) ---------------------


def test_parameters_match_the_handler_signature(registry):
    """Every handler argument is described, and nothing else is."""
    for spec in registry.all():
        signature = inspect.signature(spec.handler)
        handler_args = [name for name in signature.parameters if name != "world"]
        assert [p.name for p in spec.parameters] == handler_args, spec.name
        for p in spec.parameters:
            has_default = signature.parameters[p.name].default is not inspect.Parameter.empty
            assert p.required is not has_default, (spec.name, p.name)
            assert p.description, (spec.name, p.name)


def test_example_arguments_are_valid_and_run(registry, world):
    for spec in registry.all():
        assert validate_arguments(spec, spec.example_arguments) == [], spec.name
        # The examples must be calls that work, not "not found" answers.
        result = registry.execute(spec.name, world, dict(spec.example_arguments))
        assert not (isinstance(result, dict) and "error" in result), spec.name


def test_validate_arguments_reports_readable_problems(registry):
    send = registry.get("send_email")
    problems = validate_arguments(send, {"to": "a@company.com", "subject": 3, "cc": ["x"]})
    assert "'body' is missing (required by send_email)" in problems
    assert "'to' must be a list of text values" in problems
    assert "'subject' must be text" in problems
    assert "'cc' is not an argument of send_email (expected: to, subject, body)" in problems

    refund = registry.get("issue_refund")
    base = {"customer_id": "C-1042", "order_id": "88231"}
    assert validate_arguments(refund, {**base, "amount": 49.5}) == []
    for bad in (True, "50", float("nan"), float("inf")):
        assert validate_arguments(refund, {**base, "amount": bad}) == [
            "'amount' must be a finite number"
        ]
    search = registry.get("search_customers")
    assert validate_arguments(search, {}) == []  # both arguments are optional
    assert validate_arguments(search, {"limit": 2.5}) == ["'limit' must be a whole number"]
    assert validate_arguments(registry.get("export_db"), {"x": 1}) == [
        "'x' is not an argument of export_db (expected: no arguments)"
    ]
