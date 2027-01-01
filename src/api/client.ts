import { clearConnection, getConnection, getToken } from "./connection";
import type { ApiErrorCode } from "./types";

// The ONLY module that calls `fetch` (a test enforces it). Everything the app
// sends to the Coach API goes through `apiRequest`, which refuses to run unless
// `coach.connected` is on, so an app without Coach never touches the network.

export const REQUEST_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly retryAfterSec: number;

  constructor(code: ApiErrorCode, message: string, status = 0, retryAfterSec = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

/** Nothing came back, or the server had a problem: worth retrying later. */
export function isTransientError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return (
    err.code === "network" ||
    err.code === "timeout" ||
    err.code === "internal" ||
    err.code === "rate_limited" ||
    err.status >= 500
  );
}

const KNOWN_CODES: ReadonlySet<string> = new Set<ApiErrorCode>([
  "bad_request",
  "unauthorized",
  "not_found",
  "payload_too_large",
  "rate_limited",
  "pairing_invalid",
  "validation_failed",
  "needs_key",
  "needs_model",
  "openrouter_invalid_key",
  "openrouter_insufficient_credits",
  "openrouter_budget_exceeded",
  "openrouter_rate_limited",
  "openrouter_unavailable",
  "openrouter_model_unavailable",
  "stale_analysis",
  "ai_invalid_output",
  "internal",
]);

function fallbackCode(status: number): ApiErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 413) return "payload_too_large";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "internal";
  if (status === 422) return "validation_failed";
  return "bad_request";
}

async function toApiError(res: Response): Promise<ApiError> {
  let code: ApiErrorCode = fallbackCode(res.status);
  let message = `Erro ${res.status} do servidor do Coach.`;
  let retryAfterSec = Number(res.headers.get("Retry-After")) || 0;
  try {
    const body = (await res.json()) as {
      error?: { code?: string; message?: string; retryAfterSec?: number };
    };
    const e = body?.error;
    if (e) {
      if (e.code && KNOWN_CODES.has(e.code)) code = e.code as ApiErrorCode;
      if (e.message) message = e.message;
      if (typeof e.retryAfterSec === "number" && e.retryAfterSec > 0) retryAfterSec = e.retryAfterSec;
    }
  } catch {
    // Not JSON (a proxy's error page): the status-based fallback stands.
  }
  return new ApiError(code, message, res.status, retryAfterSec);
}

export interface RequestOptions {
  body?: unknown;
  /** Adds the Bearer token. Default true. */
  auth?: boolean;
  /**
   * Targets a server that is not (yet) the connected one: only the pairing flow
   * and the URL check use it, each on an explicit user action.
   */
  baseUrl?: string;
  timeoutMs?: number;
}

export async function apiRequest<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const conn = opts.baseUrl ? null : getConnection();
  const base = opts.baseUrl ?? conn?.url;
  if (!base) throw new ApiError("not_connected", "O Coach não está conectado.");

  const headers: Record<string, string> = { Accept: "application/json" };
  const auth = opts.auth ?? true;
  if (auth) {
    const token = await getToken();
    if (!token) {
      if (conn) await clearConnection({ authError: true });
      throw new ApiError("unauthorized", "Sessão do Coach expirada. Pareie de novo.", 401);
    }
    headers.Authorization = `Bearer ${token}`;
  }
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(opts.body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(base + path, { method, headers, body: payload, signal: controller.signal });
  } catch (e) {
    if (controller.signal.aborted) {
      throw new ApiError("timeout", "O servidor do Coach demorou demais para responder.");
    }
    throw new ApiError("network", e instanceof Error ? e.message : "Sem conexão com o servidor do Coach.");
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const err = await toApiError(res);
    // A rejected token on the connected server means this device is no longer paired.
    if (err.code === "unauthorized" && auth && conn) await clearConnection({ authError: true });
    throw err;
  }
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError("internal", "Resposta inválida do servidor do Coach.", res.status);
  }
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => apiRequest<T>("GET", path, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => apiRequest<T>("POST", path, { ...opts, body }),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => apiRequest<T>("PUT", path, { ...opts, body }),
  del: <T>(path: string, opts?: RequestOptions) => apiRequest<T>("DELETE", path, opts),
};
