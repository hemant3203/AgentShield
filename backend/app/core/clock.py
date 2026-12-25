"""Time helpers.

Every timestamp AgentShield stores or returns is an ISO-8601 UTC string with
microseconds, e.g. ``2026-12-26T10:42:18.123456+00:00``.

Why strings instead of database ``DATETIME`` columns: SQLite (local dev and
tests) has no real timezone-aware datetime type, while Postgres does. Storing
one fixed-width string format behaves identically on both, and because the
format is fixed-width and always UTC, plain string comparison sorts correctly
(``"2026-12-26T09..." < "2026-12-26T10..."``), so range queries still work.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta


def utcnow() -> datetime:
    """Return the current time as a timezone-aware UTC datetime."""
    return datetime.now(UTC)


def to_iso(dt: datetime) -> str:
    """Format ``dt`` as a fixed-width ISO string (always with microseconds)."""
    # timespec="microseconds" matters: the default isoformat() drops the
    # fraction when it is exactly zero, which would break string ordering.
    return dt.astimezone(UTC).isoformat(timespec="microseconds")


def now_iso() -> str:
    """Return the current UTC time as an ISO string."""
    return to_iso(utcnow())


def iso_minutes_ago(minutes: float) -> str:
    """Return the ISO string for ``minutes`` before now (used for time windows)."""
    return to_iso(utcnow() - timedelta(minutes=minutes))


def parse_iso(value: str) -> datetime:
    """Parse an ISO string produced by :func:`to_iso`."""
    return datetime.fromisoformat(value)
