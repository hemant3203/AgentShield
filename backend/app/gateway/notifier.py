"""Owner notifications (flagged injections, frozen agents, approval requests).

Every notification is logged at WARNING (INFO inside a throw-away gateway:
the playground sandbox, red-team runs and unprotected demo runs alert nobody,
and those lines carry ``isolated=True``, so they must not look like real
alerts in the live log). If ``AGENTSHIELD_SLACK_WEBHOOK_URL``
is set it is also posted to Slack from a background thread, so Slack latency
never adds to a tool call's latency, and a Slack outage never fails a tool
call: a security gateway must keep enforcing even when its alert channel is
down.
"""

from __future__ import annotations

import logging
import threading
from collections import deque
from typing import Any

import httpx

from app.core.logging import get_logger, isolated_ctx

logger = get_logger(__name__)


class Notifier:
    """Sends short alerts to the agent's owner."""

    def __init__(self, slack_webhook_url: str | None = None, timeout_s: float = 3.0) -> None:
        self.slack_webhook_url = slack_webhook_url
        self.timeout_s = timeout_s
        # Recent notifications, kept in memory for tests and debugging.
        self.sent: deque[dict[str, Any]] = deque(maxlen=200)

    def notify(self, event: str, text: str, **fields: Any) -> None:
        """Record and dispatch one notification. Never raises."""
        record = {"event": event, "text": text, **fields}
        self.sent.append(record)
        level = logging.INFO if isolated_ctx.get() else logging.WARNING
        logger.log(level, "owner notification: %s", text, extra={"event": event, **fields})
        if self.slack_webhook_url:
            threading.Thread(target=self._post_slack, args=(record,), daemon=True).start()

    def _post_slack(self, record: dict[str, Any]) -> None:
        owner = record.get("owner")
        prefix = f"[AgentShield] {record['event']}" + (f" (owner: {owner})" if owner else "")
        # The webhook URL is itself the secret, and httpx exception messages
        # and tracebacks contain it. Log only the error type / status code.
        try:
            resp = httpx.post(
                self.slack_webhook_url or "",
                json={"text": f"{prefix}: {record['text']}"},
                timeout=self.timeout_s,
            )
        except Exception as exc:  # noqa: BLE001 - alerts are best effort by design
            logger.error(
                "slack notification failed",
                extra={"event": record["event"], "error": type(exc).__name__},
            )
            return
        if resp.status_code >= 400:
            logger.error(
                "slack notification rejected",
                extra={"event": record["event"], "status": resp.status_code},
            )
