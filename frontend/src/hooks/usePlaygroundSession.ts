/**
 * usePlaygroundSession: the Playground's current session, the calls made in
 * it, and which call is on screen.
 *
 *   const session = usePlaygroundSession();
 *   await session.send(call, layerState);   // true when a response came back
 *   session.selected                         // the call shown in "What happened"
 *   session.revealKey                        // changes on every new response
 *   await session.newSession();
 *
 * Behaviour:
 * - The backend assigns the session id on the first call; every later call
 *   reuses it, so taint, breaker and approvals see the session's history.
 * - `revealKey` changes only when a new response arrives, not when an older
 *   call is picked from the history: the page uses it as the reveal
 *   animation's runKey, so new calls play checkpoint by checkpoint while
 *   history entries show at once.
 * - "New session" forgets the sandbox copy of the session on the backend
 *   when any call ran there (real-gateway sessions are part of the audit log
 *   and are never erased). If that request fails the new session still
 *   starts: the sandbox expires after 30 minutes idle anyway.
 * - While "New session" is resetting the sandbox, send() refuses (the page
 *   also disables Send), and replies from before the reset are dropped by
 *   a generation counter, so a late reply cannot revive the old session.
 * - Calls held for approval on the real gateway refresh the sidebar badge.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isAbortError, toApiError } from '../api/client';
import { resetPlaygroundSession, sendPlaygroundCall } from '../api/playground';
import type { PlaygroundCallResponse } from '../api/types';
import { notifyApprovalsChanged } from '../lib/events';
import { logger } from '../lib/logger';
import type { LayerState } from '../lib/playgroundLayers';
import type { DraftCall } from './useCallDraft';

export interface HistoryEntry {
  /** Local, increasing id (1 = first call of the page's life). */
  id: number;
  /** When the response arrived (ISO). */
  at: string;
  call: DraftCall;
  response: PlaygroundCallResponse;
}

export interface UsePlaygroundSessionResult {
  sessionId: string | null;
  /** Newest first. */
  history: HistoryEntry[];
  selected: HistoryEntry | null;
  select: (id: number) => void;
  revealKey: number;
  send: (call: DraftCall, layers: LayerState) => Promise<boolean>;
  sending: boolean;
  /** Error of the last send (cleared by the next one). */
  error: ApiError | null;
  clearError: () => void;
  newSession: () => Promise<void>;
  resetting: boolean;
  /** Error of the last sandbox reset (informational only). */
  resetError: ApiError | null;
}

export function usePlaygroundSession(): UsePlaygroundSessionResult {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [revealKey, setRevealKey] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<ApiError | null>(null);

  const nextIdRef = useRef(1);
  const controllerRef = useRef<AbortController | null>(null);
  // Session generation: bumped by "New session". A reply that belongs to an
  // older generation is dropped even if it slipped past the abort (e.g. it
  // had already arrived and was being parsed), so it can never bring the
  // old session id back into the new session.
  const generationRef = useRef(0);
  // Mirrors `resetting` for send(), which must not read stale state.
  const resettingRef = useRef(false);
  useEffect(() => () => controllerRef.current?.abort(), []);

  const send = useCallback(
    async (call: DraftCall, layers: LayerState): Promise<boolean> => {
      if (resettingRef.current) {
        // The page disables Send while resetting; this guards other callers.
        logger.debug('Playground: send ignored while the session is being reset');
        return false;
      }
      const generation = generationRef.current;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setSending(true);
      setError(null);
      try {
        const response = await sendPlaygroundCall(
          { ...call, session_id: sessionId ?? undefined, layers },
          controller.signal,
        );
        if (controller.signal.aborted || generation !== generationRef.current) {
          return false;
        }
        const entry: HistoryEntry = { id: nextIdRef.current++, at: new Date().toISOString(), call, response };
        logger.debug(
          `Playground: ${call.agent_id} ${call.tool} -> ${response.decision} (${response.isolated ? 'sandbox' : 'real gateway'})`,
        );
        setSessionId(response.session_id);
        setHistory((prev) => [entry, ...prev]);
        setSelectedId(entry.id);
        setRevealKey((k) => k + 1);
        if (response.approval_id !== null && !response.isolated) {
          notifyApprovalsChanged();
        }
        return true;
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err) || generation !== generationRef.current) {
          return false;
        }
        // request() already logged ApiErrors; toApiError logs anything else.
        setError(toApiError(err));
        return false;
      } finally {
        if (controllerRef.current === controller) {
          setSending(false);
        }
      }
    },
    [sessionId],
  );

  const newSession = useCallback(async () => {
    generationRef.current += 1;
    controllerRef.current?.abort();
    setSending(false);
    setResetError(null);
    const usedSandbox = history.some((entry) => entry.response.isolated);
    if (sessionId && usedSandbox) {
      resettingRef.current = true;
      setResetting(true);
      try {
        await resetPlaygroundSession(sessionId);
        logger.info(`Playground: forgot sandbox session ${sessionId}`);
      } catch (err) {
        setResetError(toApiError(err));
      } finally {
        resettingRef.current = false;
        setResetting(false);
      }
    }
    setSessionId(null);
    setHistory([]);
    setSelectedId(null);
    setError(null);
  }, [history, sessionId]);

  const select = useCallback((id: number) => setSelectedId(id), []);
  const clearError = useCallback(() => setError(null), []);

  const selected = history.find((entry) => entry.id === selectedId) ?? null;

  return {
    sessionId,
    history,
    selected,
    select,
    revealKey,
    send,
    sending,
    error,
    clearError,
    newSession,
    resetting,
    resetError,
  };
}
