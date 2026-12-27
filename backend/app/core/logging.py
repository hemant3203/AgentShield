"""Structured logging for the whole backend.

Usage in any module::

    from app.core.logging import get_logger
    logger = get_logger(__name__)
    logger.info("policy loaded", extra={"agent_id": "support-bot"})

Every log line carries the current ``request_id`` (set by the request-ID
middleware in ``app.main``), so all lines produced by one tool call can be
grepped together. Anything passed in ``extra=`` is included as structured
fields in JSON mode and appended as ``key=value`` pairs in text mode.

Lines written while a throw-away gateway runs (``app.isolated``: the
red-team runner, unprotected demo runs) carry ``isolated=True``, so a
simulated attack's "tool call allowed" or "AgentShield started" is never
mistaken for the live gateway's. Use :func:`routine_level` for start-up
chatter that should drop to DEBUG inside such a gateway.
"""

from __future__ import annotations

import json
import logging
import sys
from contextvars import ContextVar
from datetime import UTC, datetime

# Holds the ID of the HTTP request being processed by the current task.
request_id_ctx: ContextVar[str] = ContextVar("request_id", default="-")
# True while code runs inside a throw-away gateway (set by app.isolated).
isolated_ctx: ContextVar[bool] = ContextVar("isolated_gateway", default=False)

# Attributes that exist on every LogRecord; anything else came from extra=.
_STANDARD_ATTRS = set(vars(logging.makeLogRecord({}))) | {"message", "asctime", "request_id"}


def _extra_fields(record: logging.LogRecord) -> dict[str, object]:
    return {k: v for k, v in vars(record).items() if k not in _STANDARD_ATTRS}


class RequestIdFilter(logging.Filter):
    """Injects the current request ID (and the isolated-gateway tag) into every record."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_ctx.get()
        if isolated_ctx.get():
            # An extra field: "isolated": true in JSON, "isolated=True" in text.
            record.isolated = True
        return True


def routine_level(level: int = logging.INFO) -> int:
    """``level``, or DEBUG inside a throw-away gateway (its start-up is noise)."""
    return logging.DEBUG if isolated_ctx.get() else level


class JsonFormatter(logging.Formatter):
    """One JSON object per line, for log aggregation tools."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", "-"),
            "msg": record.getMessage(),
            **_extra_fields(record),
        }
        if record.exc_info:
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


class TextFormatter(logging.Formatter):
    """Human-friendly single-line format for local development."""

    def format(self, record: logging.LogRecord) -> str:
        base = (
            f"{self.formatTime(record, '%H:%M:%S')} {record.levelname:<7} "
            f"[{getattr(record, 'request_id', '-')}] {record.name}: {record.getMessage()}"
        )
        extras = _extra_fields(record)
        if extras:
            base += " | " + " ".join(f"{k}={v}" for k, v in extras.items())
        if record.exc_info:
            base += "\n" + self.formatException(record.exc_info)
        return base


def configure_logging(level: str = "INFO", json_logs: bool = False) -> None:
    """Configure the root logger once at start-up (idempotent)."""
    # Log lines can contain non-ASCII text (e.g. "₹5,000"). On consoles with a
    # legacy code page (Windows cp1252) that used to raise inside logging;
    # escape such characters instead of failing.
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        reconfigure(errors="backslashreplace")
    handler = logging.StreamHandler(sys.stdout)
    handler.addFilter(RequestIdFilter())
    handler.setFormatter(JsonFormatter() if json_logs else TextFormatter())

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level.upper())

    # Uvicorn's access log duplicates our own request log line; keep it quiet.
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    # httpx/httpcore log full request URLs at INFO/DEBUG. Outbound URLs can be
    # secrets (a Slack webhook URL *is* the credential), so keep them quiet.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


def get_logger(name: str) -> logging.Logger:
    """Return a logger namespaced under ``agentshield``."""
    short = name.removeprefix("app.")
    return logging.getLogger(f"agentshield.{short}")
