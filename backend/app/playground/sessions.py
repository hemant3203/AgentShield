"""Isolated playground sessions: one throw-away gateway per session id.

When a presenter switches a layer off, the call must not run on the real
gateway (that would weaken the real system for everyone, and an attack that
now succeeds would really "email" customer data). It runs on an
:class:`~app.isolated.IsolatedGateway` instead. To let calls *chain*
(read a poisoned email, then try to send: taint; repeat a forbidden call:
breaker), the isolated gateway is kept per playground session id rather
than built per call.

Limits, because each session holds an in-memory database:

* idle expiry: a session unused for ``idle_s`` (30 minutes) is closed.
  Sweeping is lazy (no background timer): idle sessions are closed the
  next time any session is looked up, so memory stays bounded by the cap
  even if nobody comes back;
* a cap of ``max_sessions`` (20): opening one more closes the least
  recently used session first.

Concurrency: a global lock guards only the session map (quick lookups);
each session has its own lock held for the whole call, because its
in-memory database is one shared connection. Unrelated sessions never wait
for each other, and opening a new gateway (the slow part, ~100 ms) happens
outside the global lock. Closing waits for the session's lock, so a call in
flight is never pulled from under its feet; a caller that finds its session
already closed simply retries and gets a fresh one.
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field

from app.core.config import Settings
from app.core.logging import get_logger
from app.isolated import ALL_LAYERS, IsolatedGateway, isolated_settings, layer_toggles

logger = get_logger(__name__)

SESSION_IDLE_S = 30 * 60
MAX_SESSIONS = 20


@dataclass
class IsolatedSession:
    """One playground session's throw-away gateway."""

    session_id: str
    gateway: IsolatedGateway
    last_used: float
    lock: threading.Lock = field(default_factory=threading.Lock)


class PlaygroundSessions:
    """Thread-safe store of isolated sessions (one per app, on ``app.state``)."""

    def __init__(
        self,
        base_settings: Settings,
        *,
        idle_s: float = SESSION_IDLE_S,
        max_sessions: int = MAX_SESSIONS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        # Every layer on at start; the runner applies each call's toggles.
        self._settings = isolated_settings(base_settings, layer_toggles(*ALL_LAYERS))
        self._idle_s = idle_s
        self._max = max_sessions
        self._clock = clock
        self._lock = threading.Lock()
        self._sessions: OrderedDict[str, IsolatedSession] = OrderedDict()

    def __len__(self) -> int:
        with self._lock:
            return len(self._sessions)

    def __contains__(self, session_id: object) -> bool:
        with self._lock:
            return session_id in self._sessions

    @contextmanager
    def use(self, session_id: str) -> Iterator[IsolatedSession]:
        """The session's gateway, locked for the caller (opened if needed)."""
        while True:
            session = self._get_or_open(session_id)
            with session.lock:
                if session.gateway.closed:
                    continue  # evicted or reset while we waited: open a fresh one
                session.last_used = self._clock()
                try:
                    yield session
                finally:
                    session.last_used = self._clock()
                return

    def reset(self, session_id: str) -> bool:
        """Close and forget a session. Returns False if there was none."""
        with self._lock:
            session = self._sessions.pop(session_id, None)
        if session is None:
            return False
        self._close([session], reason="reset")
        return True

    def close_all(self) -> None:
        """Close every session (app shutdown)."""
        with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
        self._close(sessions, reason="shutdown")

    # ------------------------------------------------------------------ internals

    def _get_or_open(self, session_id: str) -> IsolatedSession:
        with self._lock:
            expired = self._pop_expired()
            session = self._sessions.get(session_id)
            if session is not None:
                self._sessions.move_to_end(session_id)  # most recently used last
        self._close(expired, reason="idle")
        if session is not None:
            return session

        # Slow (create tables, seed, pin): outside the map lock.
        fresh = IsolatedSession(session_id, IsolatedGateway(self._settings), self._clock())
        with self._lock:
            existing = self._sessions.get(session_id)
            evicted: list[IsolatedSession] = []
            if existing is None:
                self._sessions[session_id] = fresh
                while len(self._sessions) > self._max:
                    evicted.append(self._sessions.popitem(last=False)[1])
        if existing is not None:  # another request opened it meanwhile: use theirs
            fresh.gateway.close()
            return existing
        logger.info(
            "playground session opened",
            extra={"session_id": session_id, "sessions": len(self._sessions)},
        )
        self._close(evicted, reason="cap")
        return fresh

    def _pop_expired(self) -> list[IsolatedSession]:
        """Remove idle sessions from the map (caller holds the map lock)."""
        cutoff = self._clock() - self._idle_s
        expired = [s for s in self._sessions.values() if s.last_used < cutoff]
        for s in expired:
            del self._sessions[s.session_id]
        return expired

    def _close(self, sessions: list[IsolatedSession], *, reason: str) -> None:
        for session in sessions:
            with session.lock:  # waits for a call in flight
                session.gateway.close()
            logger.info(
                "playground session closed",
                extra={"session_id": session.session_id, "reason": reason},
            )
