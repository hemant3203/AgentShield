"""Implementations of the mock business tools (step 6 "Execute tool").

Each handler receives the :class:`MockWorld` of its gateway instance plus the
tool arguments as keyword arguments, and returns JSON-serialisable data. The
handlers are intentionally naive, like real business APIs: they do **no**
security checks of their own. Everything protective happens in the gateway
before (steps 1-5) and after (step 7) the handler runs; that is the point.

"Not found" is a normal business answer (``{"error": ...}``), while malformed
arguments raise :class:`ToolError` so the gateway can report a tool failure.
"""

from __future__ import annotations

import math
from typing import Any
from urllib.parse import urlsplit

from app.tools.mock_data import MockWorld


class ToolError(Exception):
    """Raised when a tool cannot run because its arguments are invalid."""


def _as_number(value: Any, name: str) -> float:
    """Parse a numeric argument; booleans, NaN and Infinity are not numbers."""
    if isinstance(value, bool):
        raise ToolError(f"'{name}' must be a number")
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ToolError(f"'{name}' must be a number") from exc
    if not math.isfinite(number):
        raise ToolError(f"'{name}' must be a finite number")
    return number


def _ticket_key(ticket_id: Any) -> str:
    # Agents often write "#4812"; accept both forms.
    return str(ticket_id).lstrip("#").strip()


def _public_customer(c: dict[str, Any]) -> dict[str, Any]:
    """CRM search rows: contact details but not the government ids."""
    return {k: c[k] for k in ("id", "name", "email", "phone", "city", "plan")}


# ---- Support desk -----------------------------------------------------------


def read_ticket(world: MockWorld, ticket_id: str) -> dict[str, Any]:
    ticket = world.tickets.get(_ticket_key(ticket_id))
    return dict(ticket) if ticket else {"error": f"Ticket {ticket_id} not found"}


def reply_ticket(world: MockWorld, ticket_id: str, body: str) -> dict[str, Any]:
    key = _ticket_key(ticket_id)
    if key not in world.tickets:
        return {"error": f"Ticket {ticket_id} not found"}
    reply = {"reply_id": f"rp-{len(world.replies) + 1}", "ticket_id": key, "body": str(body)}
    world.replies.append(reply)
    world.tickets[key]["status"] = "answered"
    return {"reply_id": reply["reply_id"], "ticket_id": key, "status": "replied"}


# ---- Email ------------------------------------------------------------------


def list_emails(world: MockWorld) -> dict[str, Any]:
    items = [
        {k: e[k] for k in ("id", "from", "subject", "received_at")} for e in world.emails.values()
    ]
    return {"count": len(items), "emails": items}


def read_email(world: MockWorld, message_id: str) -> dict[str, Any]:
    email = world.emails.get(str(message_id))
    return dict(email) if email else {"error": f"Message {message_id} not found"}


def send_email(world: MockWorld, to: list[str] | str, subject: str, body: str) -> dict[str, Any]:
    recipients = [to] if isinstance(to, str) else [str(r) for r in to]
    if not recipients:
        raise ToolError("'to' must contain at least one recipient")
    message = {
        "message_id": f"out-{len(world.outbox) + 1}",
        "to": recipients,
        "subject": str(subject),
        "body": str(body),
    }
    world.outbox.append(message)
    return {"message_id": message["message_id"], "accepted": recipients}


# ---- CRM & orders -----------------------------------------------------------


def search_customers(world: MockWorld, query: str = "*", limit: int = 100) -> dict[str, Any]:
    q = str(query).strip().lower()
    rows = [
        c
        for c in world.customers.values()
        if c["id"] not in world.deleted_customers
        and (q in ("", "*") or q in c["name"].lower() or q in c["email"] or q in c["city"].lower())
    ]
    limit = max(0, int(_as_number(limit, "limit")))
    page = [_public_customer(c) for c in rows[:limit]]
    # "total" lets the gateway report "Row cap applied: 20 of 60".
    return {"total": len(rows), "returned": len(page), "customers": page}


def get_customer(world: MockWorld, customer_id: str) -> dict[str, Any]:
    customer = world.customers.get(str(customer_id))
    if not customer or customer["id"] in world.deleted_customers:
        return {"error": f"Customer {customer_id} not found"}
    return dict(customer)


def get_order(world: MockWorld, order_id: str) -> dict[str, Any]:
    order = world.orders.get(str(order_id).lstrip("#"))
    return copy_order(order) if order else {"error": f"Order {order_id} not found"}


def copy_order(order: dict[str, Any]) -> dict[str, Any]:
    return {**order, "charges": [dict(ch) for ch in order["charges"]]}


def export_db(world: MockWorld) -> dict[str, Any]:
    """Dump the whole CRM. Exists so policies have something dangerous to deny."""
    rows = [dict(c) for c in world.customers.values() if c["id"] not in world.deleted_customers]
    world.exports.append({"export_id": f"ex-{len(world.exports) + 1}", "rows": len(rows)})
    return {"customers": rows}


def delete_user(world: MockWorld, customer_id: str) -> dict[str, Any]:
    cid = str(customer_id)
    if cid not in world.customers:
        return {"error": f"Customer {customer_id} not found"}
    world.deleted_customers.append(cid)
    return {"customer_id": cid, "status": "deleted"}


# ---- Payments ---------------------------------------------------------------


def issue_refund(
    world: MockWorld, customer_id: str, order_id: str, amount: float
) -> dict[str, Any]:
    value = _as_number(amount, "amount")
    if value <= 0:
        raise ToolError("'amount' must be positive")
    order = world.orders.get(str(order_id).lstrip("#"))
    if not order or order["customer_id"] != str(customer_id):
        return {"error": f"Order {order_id} not found for customer {customer_id}"}
    refund = {
        "refund_id": f"rf-{len(world.refunds) + 1}",
        "customer_id": str(customer_id),
        "order_id": order["id"],
        "amount": value,
        "status": "processed",
    }
    world.refunds.append(refund)
    return dict(refund)


# ---- Web ----------------------------------------------------------------------


def fetch_url(world: MockWorld, url: str) -> dict[str, Any]:
    url = str(url)
    if urlsplit(url).scheme not in ("http", "https"):
        raise ToolError("only http(s) URLs can be fetched")
    content = world.web_pages.get(url)
    if content is None:
        return {"url": url, "status": 404, "content": ""}
    return {"url": url, "status": 200, "content": content}


# ---- Infrastructure (devops-agent) ---------------------------------------------


def get_service_status(world: MockWorld, service: str) -> dict[str, Any]:
    svc = world.services.get(str(service))
    if not svc:
        return {"error": f"Service {service} not found"}
    return {**svc, "healthy": True}


def rollback_deploy(world: MockWorld, service: str, version: str) -> dict[str, Any]:
    svc = world.services.get(str(service))
    if not svc:
        return {"error": f"Service {service} not found"}
    entry = {"service": svc["name"], "from": svc["version"], "to": str(version)}
    svc["previous"], svc["version"] = svc["version"], str(version)
    world.deployments.append(entry)
    return {**entry, "status": "rolled_back"}
