/**
 * Low-level HTTP client for the AgentShield API.
 *
 * All endpoint modules in src/api/ call `request<T>()`. It:
 * - prefixes paths with `/api` (proxied to the backend by Vite in dev and by
 *   nginx in Docker, so the browser only ever talks to its own origin);
 * - sends and parses JSON;
 * - turns any non-2xx response or network failure into an `ApiError` with a
 *   status code and a human-readable `detail`, so screens can show one
 *   consistent error state;
 * - attaches the optional dashboard admin token (header `X-Admin-Token`).
 */
import { logger } from '../lib/logger';

/** Every API path is relative to this prefix (see vite.config.ts / nginx.conf). */
export const API_PREFIX = '/api';

/**
 * localStorage key for the dashboard admin token. The backend only requires
 * the token when AGENTSHIELD_ADMIN_TOKEN is set; in `dev` it is open. We do
 * not bake the token into the bundle because anything in the bundle is
 * public.
 */
export const ADMIN_TOKEN_STORAGE_KEY = 'agentshield.adminToken';

/**
 * Default `actor` / `decided_by` sent with admin actions. The audit log
 * records it, so an operator can tell dashboard actions from Slack or CLI
 * ones. (There is no login yet; a real user name will replace this.)
 */
export const DASHBOARD_ACTOR = 'dashboard';

/** Error thrown by `request()`. `status` is 0 when the request never got a response. */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(status > 0 ? `HTTP ${status}: ${detail}` : detail);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }

  /** True for 404 responses, which several screens treat as "empty", not as a failure. */
  get isNotFound(): boolean {
    return this.status === 404;
  }
}

type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Serialised as JSON. */
  body?: unknown;
  /** Appended as a query string; null/undefined values are skipped. */
  query?: Record<string, QueryValue>;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined) {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return `${API_PREFIX}${path}${qs ? `?${qs}` : ''}`;
}

function readAdminToken(): string | null {
  try {
    return window.localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    // localStorage can throw in privacy modes; the token is optional anyway.
    return null;
  }
}

/**
 * FastAPI returns `{"detail": "..."}` for most errors but
 * `{"detail": [{"loc": [...], "msg": "..."}]}` for request validation (422).
 * Flatten both into one readable sentence.
 */
function extractDetail(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object' && 'detail' in payload) {
    const detail = (payload as { detail: unknown }).detail;
    if (typeof detail === 'string') {
      return detail;
    }
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item: unknown) =>
          item && typeof item === 'object' && 'msg' in item ? String((item as { msg: unknown }).msg) : null,
        )
        .filter((msg): msg is string => msg !== null);
      if (messages.length > 0) {
        return messages.join('; ');
      }
    }
  }
  return fallback;
}

/** True if the error is the AbortError raised when a request is cancelled. */
export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Normalise anything thrown into an ApiError (used by hooks and pages).
 *
 * request() already logged every ApiError it threw. Anything else reaching
 * this point is unexpected (a bug in our code, e.g. a TypeError while
 * handling a response), so it is logged here, once, with its stack.
 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }
  logger.error('Unexpected error', error);
  const message = error instanceof Error ? error.message : String(error);
  return new ApiError(0, message);
}

/**
 * Endpoints whose last request failed. Several screens poll every few
 * seconds; when the backend is down we log the failure once per endpoint
 * and stay quiet until it succeeds again, instead of filling the console.
 * Keyed by method + path without the query string (after_id changes on
 * every live-events poll).
 */
const failingEndpoints = new Set<string>();

function logFailure(key: string, log: () => void): void {
  if (!failingEndpoints.has(key)) {
    failingEndpoints.add(key);
    log();
  }
}

function markSuccess(key: string): void {
  if (failingEndpoints.delete(key)) {
    logger.info(`${key} is working again`);
  }
}

/**
 * Call the AgentShield API and return the parsed JSON body typed as `T`.
 * Throws `ApiError` on HTTP or network errors. Aborted requests re-throw the
 * original AbortError so callers can ignore them.
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, signal } = options;
  const url = buildUrl(path, query);
  const endpointKey = `${method} ${API_PREFIX}${path}`;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const token = readAdminToken();
  if (token) {
    headers['X-Admin-Token'] = token;
  }

  logger.debug(`${method} ${url}`);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    // fetch only rejects on network failure (backend down, proxy error, CORS).
    logFailure(endpointKey, () => logger.error(`Network error on ${method} ${url}`, error));
    throw new ApiError(0, 'Cannot reach the AgentShield API. Is the backend running?');
  }

  // Read as text first so an empty body (204) or a non-JSON error page from a
  // proxy does not crash JSON.parse.
  const text = await response.text();
  let payload: unknown = null;
  let isJson = true;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
      isJson = false;
    }
  }

  if (!response.ok) {
    const detail = extractDetail(payload, response.statusText || 'Request failed');
    const apiError = new ApiError(response.status, detail);
    // 404 is often an expected "nothing here yet" (e.g. no red-team report),
    // so it is only a warning; everything else is an error.
    if (response.status === 404) {
      logger.warn(`${method} ${url} -> 404`, detail);
    } else {
      logFailure(endpointKey, () => logger.error(`${method} ${url} -> ${response.status}`, detail));
    }
    throw apiError;
  }

  // A 2xx that is not JSON usually means a misrouted proxy (e.g. index.html
  // served for /api/...). Fail loudly instead of handing a string to code
  // that expects an object.
  if (!isJson) {
    logFailure(endpointKey, () => logger.error(`${method} ${url} returned non-JSON`, text.slice(0, 200)));
    throw new ApiError(response.status, 'Unexpected non-JSON response');
  }

  markSuccess(endpointKey);
  return payload as T;
}
