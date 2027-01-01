// jest.mock calls must precede the imports that use them.
/* eslint-disable import/first */
import * as fs from "fs";
import * as path from "path";
import { createInMemoryDb } from "./testDb";
import { CREATE_INDEXES, CREATE_TABLES } from "../schema";
import type { DbHandle } from "../dbHandle";

let mockDb: DbHandle;
let mockToken: string | null = null;

jest.mock("../client", () => ({
  get db() {
    return mockDb;
  },
}));
jest.mock("../../api/token", () => ({
  getToken: async () => mockToken,
  setToken: async (t: string) => {
    mockToken = t;
  },
  clearToken: async () => {
    mockToken = null;
  },
}));
jest.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));

import { apiRequest, ApiError } from "../../api/client";
import { clearConnection, getConnection, needsRepairing, saveConnection } from "../../api/connection";
import {
  BACKOFF_MS,
  backoffMs,
  enqueueBootstrap,
  enqueueSession,
  flushOutbox,
  sendSessionNow,
  startOutboxRunner,
  syncCoachState,
} from "../../api/outbox";
import { buildBootstrapBody, buildSessionRequest } from "../../api/payloads";
import { applyImport } from "../importExportApply";
import {
  getCoachCache,
  getMeta,
  getOutboxItem,
  listDeadOutbox,
  listPendingOutbox,
  nextOutboxAttemptAt,
  setMeta,
} from "../queries";
import type { ExportPayload } from "../importExport";
import { DEFAULT_EXERCISE_CONFIG } from "../../data/exerciseConfig";

const T0 = new Date("2027-01-01T12:00:00.000Z");
const later = (ms: number) => new Date(T0.getTime() + ms);

type FetchCall = { url: string; method: string; body: unknown; auth: string | undefined };
let calls: FetchCall[];
let responder: (call: FetchCall) => { status: number; body?: unknown; headers?: Record<string, string> } | Error;

function fakeResponse(r: { status: number; body?: unknown; headers?: Record<string, string> }) {
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    headers: { get: (k: string) => r.headers?.[k] ?? null },
    json: async () => {
      if (r.body === undefined) throw new Error("no body");
      return r.body;
    },
  };
}

beforeEach(async () => {
  mockDb = await createInMemoryDb();
  for (const ddl of CREATE_TABLES) mockDb.execSync(ddl);
  for (const ddl of CREATE_INDEXES) mockDb.execSync(ddl);
  mockToken = null;
  calls = [];
  responder = () => ({ status: 200, body: {} });
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const call: FetchCall = {
      url,
      method: init.method ?? "GET",
      body: init.body ? JSON.parse(init.body as string) : undefined,
      auth: headers.Authorization,
    };
    calls.push(call);
    const out = responder(call);
    if (out instanceof Error) throw out;
    return fakeResponse(out);
  });
});

const fetchMock = () => (global as unknown as { fetch: jest.Mock }).fetch;

async function connect() {
  await saveConnection("http://coach.test", "dev-1", "tok-secret", T0.toISOString());
}

const exercise = (uuid: string, name: string, parent: string | null = null) => ({
  uuid,
  name,
  muscle_groups: [{ muscle_group: "chest", counting_factor: 1 }],
  equipment: "barbell",
  type: "compound",
  is_custom: 0 as const,
  modality: "musculacao" as const,
  config: DEFAULT_EXERCISE_CONFIG,
  is_archived: 0 as const,
  parent_exercise_uuid: parent,
  is_default_variation: 0 as const,
});

function seedSession(uuid: string, endTime: string | null, withCheckin = false) {
  const payload: ExportPayload = {
    exportFormatVersion: 10,
    exportedAt: "2027-01-01T00:00:00.000Z",
    appSchemaVersion: 23,
    exercises: [exercise("ex-1", "Supino reto"), exercise("ex-2", "Agachamento")],
    routineSplits: [],
    trainingPrograms: [],
    sessions: [
      {
        uuid,
        date: "2027-01-01",
        name: "Peito",
        notes: null,
        duration_seconds: 3600,
        start_time: "2027-01-01T10:00:00.000Z",
        end_time: endTime,
        modality: "musculacao",
        sets: [
          {
            exercise_uuid: "ex-1",
            set_number: 1,
            reps: 8,
            weight_kg: 80,
            rpe: null,
            rir: 2,
            notes: null,
            distance_km: null,
            duration_sec: null,
            pace_sec: null,
            failure: 0,
          },
        ],
        exercises: [{ exercise_uuid: "ex-1", order: 0, config: DEFAULT_EXERCISE_CONFIG, muscle_groups: [] }],
        checkin: withCheckin
          ? {
              session_rpe: 8,
              sleep: 3,
              readiness: null,
              soreness: null,
              stress: null,
              pain_region: null,
              pain_text: null,
              notes: "ok",
              created_at: "2027-01-01T12:00:00.000Z",
            }
          : null,
      },
    ],
  };
  applyImport(payload);
}

describe("no network without Coach", () => {
  it("apiRequest refuses to run and never calls fetch", async () => {
    await expect(apiRequest("GET", "/v1/analyses")).rejects.toMatchObject({ code: "not_connected" });
    expect(fetchMock()).not.toHaveBeenCalled();
  });

  it("the outbox does nothing while disconnected, even with items and sessions", async () => {
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    enqueueSession("s-1", { analyze: true });
    enqueueBootstrap();
    expect(await flushOutbox(T0)).toMatchObject({ sent: 0, failed: 0 });
    expect(await sendSessionNow("s-1", { analyze: true })).toMatchObject({ sent: 0 });
    syncCoachState(T0);
    expect(fetchMock()).not.toHaveBeenCalled();
  });

  it("a switched-off connection (coach.connected=0) also blocks everything", async () => {
    await connect();
    setMeta("coach.connected", "0");
    await expect(apiRequest("GET", "/v1/health")).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock()).not.toHaveBeenCalled();
  });

  it("the network is reached from src/api/client.ts only (fetch, XMLHttpRequest, WebSocket, EventSource)", () => {
    const root = path.resolve(__dirname, "../../..");
    const offenders: string[] = [];
    // Comments and string literals may talk about the network; only code counts.
    const code = (text: string) =>
      text
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1")
        .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "node_modules" || entry.name === "__tests__") continue;
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          if (/\b(fetch|XMLHttpRequest|WebSocket|EventSource)\b/.test(code(fs.readFileSync(full, "utf8")))) {
            offenders.push(path.relative(root, full));
          }
        }
      }
    };
    walk(path.join(root, "src"));
    walk(path.join(root, "app"));
    // importFile.web.ts reads the picked backup through its local blob: URI, not the network.
    expect(offenders.filter((f) => f !== "src/db/importFile.web.ts")).toEqual(["src/api/client.ts"]);
  });

  it("nothing in a disconnected run touches fetch, XMLHttpRequest or WebSocket", async () => {
    const xhr = jest.fn();
    const ws = jest.fn();
    const g = globalThis as unknown as Record<string, unknown>;
    const saved = { x: g.XMLHttpRequest, w: g.WebSocket };
    g.XMLHttpRequest = xhr;
    g.WebSocket = ws;
    try {
      seedSession("s-1", "2027-01-01T11:00:00.000Z");
      enqueueSession("s-1", { analyze: true });
      enqueueBootstrap();
      await flushOutbox(T0);
      await sendSessionNow("s-1", { analyze: true });
      syncCoachState(T0);
      const stop = startOutboxRunner();
      stop();
      expect(fetchMock()).not.toHaveBeenCalled();
      expect(xhr).not.toHaveBeenCalled();
      expect(ws).not.toHaveBeenCalled();
    } finally {
      g.XMLHttpRequest = saved.x;
      g.WebSocket = saved.w;
    }
  });
});

describe("client", () => {
  it("sends the Bearer token to the connected server", async () => {
    await connect();
    await apiRequest("GET", "/v1/me/settings");
    expect(calls[0]).toMatchObject({ url: "http://coach.test/v1/me/settings", method: "GET", auth: "Bearer tok-secret" });
  });

  it("types errors by error.code, not by status", async () => {
    await connect();
    responder = () => ({
      status: 422,
      body: { error: { code: "validation_failed", message: "Peso fora da faixa.", retryAfterSec: 0 } },
    });
    await expect(apiRequest("POST", "/v1/sessions", { body: {} })).rejects.toMatchObject({
      code: "validation_failed",
      status: 422,
      message: "Peso fora da faixa.",
    });
  });

  it("keeps the model-unavailable code on a 422 and never falls back to the status alone (D2)", async () => {
    await connect();
    responder = () => ({
      status: 422,
      body: { error: { code: "openrouter_model_unavailable", message: "Modelo indisponível. Escolha outro." } },
    });
    await expect(apiRequest("POST", "/v1/me/openrouter-key/test")).rejects.toMatchObject({
      code: "openrouter_model_unavailable",
      message: "Modelo indisponível. Escolha outro.",
    });
    responder = () => ({ status: 422, body: { error: { code: "algo_novo", message: "Outra coisa." } } });
    await expect(apiRequest("POST", "/v1/coach/explain-exercise")).rejects.toMatchObject({
      code: "validation_failed",
      message: "Outra coisa.",
    });
  });

  it("reads Retry-After on 429", async () => {
    await connect();
    responder = () => ({
      status: 429,
      body: { error: { code: "rate_limited", message: "Devagar." } },
      headers: { "Retry-After": "42" },
    });
    await expect(apiRequest("GET", "/v1/analyses")).rejects.toMatchObject({ code: "rate_limited", retryAfterSec: 42 });
  });

  it("maps a dead network to network and an abort to timeout", async () => {
    await connect();
    responder = () => new Error("Network request failed");
    await expect(apiRequest("GET", "/v1/health")).rejects.toMatchObject({ code: "network" });

    fetchMock().mockImplementationOnce(
      (_u: string, init: RequestInit) =>
        new Promise((_res, rej) => {
          init.signal?.addEventListener("abort", () => rej(new Error("aborted")));
        })
    );
    await expect(apiRequest("GET", "/v1/health", { timeoutMs: 5 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("401 disconnects, drops the token and asks for a new pairing", async () => {
    await connect();
    responder = () => ({ status: 401, body: { error: { code: "unauthorized", message: "Token inválido." } } });
    await expect(apiRequest("GET", "/v1/devices")).rejects.toMatchObject({ code: "unauthorized" });
    expect(getConnection()).toBeNull();
    expect(mockToken).toBeNull();
    expect(needsRepairing()).toBe(true);
    await expect(apiRequest("GET", "/v1/devices")).rejects.toMatchObject({ code: "not_connected" });
    expect(calls).toHaveLength(1);
  });

  it("pairing targets an explicit URL without a token", async () => {
    responder = () => ({ status: 201, body: { deviceToken: "t", deviceId: "d", userId: "u" } });
    await apiRequest("POST", "/v1/pair", { baseUrl: "http://other.test", auth: false, body: { code: "123" } });
    expect(calls[0]).toMatchObject({ url: "http://other.test/v1/pair", auth: undefined });
  });

  it("a deliberate disconnect clears the repair banner", async () => {
    await connect();
    await clearConnection();
    expect(needsRepairing()).toBe(false);
    expect(getConnection()).toBeNull();
  });
});

describe("payloads", () => {
  it("session: always sends exercises, camelCase check-in, no device samples", () => {
    seedSession("s-1", "2027-01-01T11:00:00.000Z", true);
    const body = buildSessionRequest("s-1", true);
    expect(body).not.toBeNull();
    expect(body?.analyze).toBe(true);
    expect(body?.exercises.map((e) => e.uuid)).toEqual(["ex-1"]);
    expect(body?.checkin).toEqual({
      sessionRpe: 8,
      sleep: 3,
      readiness: null,
      soreness: null,
      stress: null,
      painRegion: null,
      painText: null,
      notes: "ok",
    });
    expect(body?.routineRef).toBeNull();
    expect(Object.keys(body?.session ?? {})).not.toEqual(expect.arrayContaining(["checkin"]));
    expect(body?.session).not.toHaveProperty("fitImport");
    expect(body?.session).not.toHaveProperty("healthConnect");
  });

  it("session without a check-in sends null; unknown session gives null", () => {
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    expect(buildSessionRequest("s-1", false)?.checkin).toBeNull();
    expect(buildSessionRequest("nope", false)).toBeNull();
  });

  it("bootstrap is v9-shaped (the server rejects 10) and leaves check-ins out", () => {
    seedSession("s-1", "2027-01-01T11:00:00.000Z", true);
    const b = buildBootstrapBody();
    expect(b.exportFormatVersion).toBe(9);
    expect(b.sessions).toHaveLength(1);
    expect(b.sessions[0]).not.toHaveProperty("checkin");
    expect(b.routineSplits).toEqual([]);
  });
});

describe("outbox", () => {
  const ok = (call: FetchCall) => {
    if (call.url.endsWith("/v1/sessions")) {
      return { status: 202, body: { sessionUuid: "x", analysis: { id: "an-1", status: "queued", stale: false } } };
    }
    return { status: 200, body: {} };
  };

  it("sends bootstrap before catalog/routine before sessions", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    responder = ok;
    enqueueSession("s-1", { analyze: true }, T0);
    mockDb.runSync(
      `INSERT INTO api_outbox (kind, entity_key, payload_json, next_attempt_at, created_at) VALUES ('catalog','all','{}',?,?)`,
      [T0.toISOString(), T0.toISOString()]
    );
    mockDb.runSync(
      `INSERT INTO api_outbox (kind, entity_key, payload_json, next_attempt_at, created_at) VALUES ('routine','all','{}',?,?)`,
      [T0.toISOString(), T0.toISOString()]
    );
    enqueueBootstrap(T0);
    const res = await flushOutbox(T0);
    expect(res.sent).toBe(4);
    expect(calls.map((c) => `${c.method} ${c.url.replace("http://coach.test", "")}`)).toEqual([
      "POST /v1/sync/bootstrap",
      "PUT /v1/catalog",
      "PUT /v1/routine",
      "POST /v1/sessions",
    ]);
    expect(listPendingOutbox()).toHaveLength(0);
  });

  it("a session waits while a catalog delivery is failing", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    mockDb.runSync(
      `INSERT INTO api_outbox (kind, entity_key, payload_json, next_attempt_at, created_at) VALUES ('catalog','all','{}',?,?)`,
      [T0.toISOString(), T0.toISOString()]
    );
    enqueueSession("s-1", { analyze: true }, T0);
    responder = (c) => (c.url.endsWith("/v1/catalog") ? { status: 500, body: { error: { code: "internal", message: "x" } } } : ok(c));
    await flushOutbox(T0);
    expect(calls.map((c) => c.url)).toEqual(["http://coach.test/v1/catalog"]);
  });

  it("coalesces by (kind, entity_key); analyze stays on once asked", () => {
    enqueueSession("s-1", { analyze: true }, T0);
    enqueueSession("s-1", { analyze: false }, later(1000));
    enqueueSession("s-2", { analyze: false }, later(1000));
    const pending = listPendingOutbox();
    expect(pending).toHaveLength(2);
    expect(JSON.parse(getOutboxItem("session", "s-1")?.payload_json ?? "{}")).toEqual({ analyze: true });
    expect(JSON.parse(getOutboxItem("session", "s-2")?.payload_json ?? "{}")).toEqual({ analyze: false });
  });

  it("offline: backs off 30 s / 2 min / 10 min / 1 h and keeps the item", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    enqueueSession("s-1", { analyze: true }, T0);
    responder = () => new Error("Network request failed");

    let now = T0;
    for (const [i, wait] of BACKOFF_MS.entries()) {
      const res = await flushOutbox(now);
      expect(res.failed).toBe(1);
      const item = getOutboxItem("session", "s-1");
      expect(item?.status).toBe("pending");
      expect(item?.attempts).toBe(i + 1);
      expect(new Date(item?.next_attempt_at ?? "").getTime() - now.getTime()).toBe(wait);
      // Before the timer: nothing is tried.
      const n = calls.length;
      await flushOutbox(new Date(now.getTime() + wait - 1));
      expect(calls).toHaveLength(n);
      now = new Date(now.getTime() + wait);
    }
    // Capped at 1 h afterwards.
    expect(backoffMs(9)).toBe(60 * 60_000);
    // Back online: delivered and gone.
    responder = ok;
    expect((await flushOutbox(now)).sent).toBe(1);
    expect(getOutboxItem("session", "s-1")).toBeNull();
  });

  it("429 waits at least Retry-After", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    enqueueSession("s-1", { analyze: true }, T0);
    responder = () => ({ status: 429, body: { error: { code: "rate_limited", message: "x", retryAfterSec: 900 } } });
    await flushOutbox(T0);
    expect(new Date(getOutboxItem("session", "s-1")?.next_attempt_at ?? "").getTime() - T0.getTime()).toBe(900_000);
  });

  it("4xx validation kills the item with its message; it is not retried; editing revives it", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    enqueueSession("s-1", { analyze: true }, T0);
    responder = () => ({ status: 422, body: { error: { code: "validation_failed", message: "Carga fora da faixa." } } });
    const res = await flushOutbox(T0);
    expect(res.dead).toBe(1);
    const dead = listDeadOutbox();
    expect(dead).toHaveLength(1);
    expect(dead[0].last_error).toBe("Carga fora da faixa.");
    const n = calls.length;
    await flushOutbox(later(3 * 3600_000));
    expect(calls).toHaveLength(n);

    enqueueSession("s-1", { analyze: false }, later(3 * 3600_000));
    expect(listDeadOutbox()).toHaveLength(0);
    expect(getOutboxItem("session", "s-1")?.status).toBe("pending");
  });

  it("a dead item does not block the ones after it", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    enqueueSession("s-1", { analyze: true }, T0);
    mockDb.runSync(
      `INSERT INTO api_outbox (kind, entity_key, payload_json, next_attempt_at, created_at) VALUES ('catalog','all','{}',?,?)`,
      [T0.toISOString(), T0.toISOString()]
    );
    responder = (c) =>
      c.url.endsWith("/v1/catalog")
        ? { status: 422, body: { error: { code: "validation_failed", message: "catálogo inválido" } } }
        : ok(c);
    const res = await flushOutbox(T0);
    expect(res).toMatchObject({ dead: 1, sent: 1 });
  });

  it("401 disconnects, stops the pass and keeps the queue for the next pairing", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    seedSession("s-2", "2027-01-01T11:30:00.000Z");
    enqueueSession("s-1", { analyze: true }, T0);
    enqueueSession("s-2", { analyze: true }, T0);
    responder = () => ({ status: 401, body: { error: { code: "unauthorized", message: "x" } } });
    await flushOutbox(T0);
    expect(calls).toHaveLength(1);
    expect(getConnection()).toBeNull();
    expect(needsRepairing()).toBe(true);
    expect(listPendingOutbox()).toHaveLength(2);
    // Nothing is sent until paired again.
    await flushOutbox(later(60_000));
    expect(calls).toHaveLength(1);
  });

  it("a session deleted before sending just drops out", async () => {
    await connect();
    enqueueSession("ghost", { analyze: true }, T0);
    expect((await flushOutbox(T0)).sent).toBe(1);
    expect(calls).toHaveLength(0);
  });

  it("remembers the hand-over so a sent session is never queued again", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T12:00:00.000Z");
    responder = ok;
    // Found as unsent (ended after connecting), sent, then left alone.
    await flushOutbox(T0);
    expect(calls.filter((c) => c.url.endsWith("/v1/sessions"))).toHaveLength(1);
    expect(getOutboxItem("session", "s-1")).toBeNull();
    await flushOutbox(later(1000));
    expect(calls.filter((c) => c.url.endsWith("/v1/sessions"))).toHaveLength(1);
    const cached = mockDb.getFirstSync<{ id: string; status: string }>(
      "SELECT id, status FROM coach_analyses_cache WHERE session_uuid = 's-1'",
      []
    );
    expect(cached).toEqual({ id: "an-1", status: "queued" });
  });

  it("sessions finished before connecting are not re-sent (the bootstrap carries them)", async () => {
    seedSession("old", "2026-12-01T11:00:00.000Z");
    await connect();
    responder = ok;
    await flushOutbox(T0);
    expect(calls).toHaveLength(0); // no baseline yet, nothing unsent
    expect(calls.some((c) => c.url.endsWith("/v1/sessions"))).toBe(false);
  });

  it("sendSessionNow sends immediately, outside the backoff timer", async () => {
    await connect();
    seedSession("s-1", "2027-01-01T11:00:00.000Z");
    responder = ok;
    const res = await sendSessionNow("s-1", { analyze: true });
    expect(res.sent).toBeGreaterThanOrEqual(1);
    const post = calls.find((c) => c.url.endsWith("/v1/sessions"));
    expect((post?.body as { analyze: boolean }).analyze).toBe(true);
  });

  it("catalog / routine are queued only when they changed since the last delivery", async () => {
    await connect();
    responder = ok;
    enqueueBootstrap(T0);
    await flushOutbox(T0); // the bootstrap sets the baseline
    expect(calls.map((c) => c.url)).toEqual(["http://coach.test/v1/sync/bootstrap"]);
    calls.length = 0;
    await flushOutbox(later(1000));
    expect(calls).toHaveLength(0);
    mockDb.runSync("UPDATE exercises SET name = 'Outro nome' WHERE uuid = 'ex-1'", []);
    seedSession("s-1", "2027-01-01T11:00:00.000Z"); // adds ex-1/ex-2
    calls.length = 0;
    await flushOutbox(later(2000));
    expect(calls.some((c) => c.url.endsWith("/v1/catalog"))).toBe(true);
    expect(getMeta("coach.catalog_hash")).toBeTruthy();
  });

  it("does not queue catalog/routine while a bootstrap is waiting", async () => {
    await connect();
    enqueueBootstrap(T0);
    syncCoachState(T0);
    expect(listPendingOutbox().map((i) => i.kind)).toEqual(["bootstrap"]);
  });

  it("a retry is scheduled even when the failed send came from a screen, not the runner (D1)", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(T0);
    try {
      await connect();
      const stop = startOutboxRunner(); // nothing owed yet: no timer
      await jest.advanceTimersByTimeAsync(0);
      seedSession("s-1", "2027-01-01T12:30:00.000Z");
      responder = () => new Error("offline");
      await sendSessionNow("s-1", { analyze: true }); // end of workout, gym without signal
      const posts = () => calls.filter((c) => c.url.endsWith("/v1/sessions")).length;
      expect(posts()).toBe(1);
      expect(getOutboxItem("session", "s-1")?.attempts).toBe(1);
      responder = ok;
      await jest.advanceTimersByTimeAsync(29_000);
      expect(posts()).toBe(1);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(posts()).toBe(2);
      expect(getOutboxItem("session", "s-1")).toBeNull();
      stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it("the timer waits for the lowest kind owed, not for a blocked one (no busy loop)", async () => {
    await connect();
    enqueueBootstrap(T0);
    enqueueSession("s-1", { analyze: false }, T0); // due now, but waits behind the bootstrap
    mockDb.runSync("UPDATE api_outbox SET next_attempt_at = ? WHERE kind = 'bootstrap'", [later(60_000).toISOString()]);
    expect(nextOutboxAttemptAt()).toBe(later(60_000).toISOString());
  });

  it("a dead bootstrap does not freeze the rest: new sessions still reach the server (S1)", async () => {
    await connect();
    enqueueBootstrap(T0);
    responder = (c) => (c.url.endsWith("/v1/sync/bootstrap") ? { status: 413, body: { error: { code: "payload_too_large", message: "Histórico grande demais." } } } : ok(c));
    await flushOutbox(T0);
    expect(listDeadOutbox().map((i) => i.kind)).toEqual(["bootstrap"]);
    seedSession("s-1", "2027-01-01T12:30:00.000Z");
    await flushOutbox(later(1000));
    expect(calls.some((c) => c.url.endsWith("/v1/sessions"))).toBe(true);
    // Without a baseline the older history is NOT pushed one session at a time.
    seedSession("old", "2026-11-01T10:00:00.000Z");
    syncCoachState(later(2000));
    expect(getOutboxItem("session", "old")).toBeNull();
  });

  it("the bootstrap marks the sessions it carried, so editing one re-sends it and nothing is queued twice (S2)", async () => {
    seedSession("old", "2026-12-01T11:00:00.000Z");
    await connect();
    responder = ok;
    enqueueBootstrap(T0);
    await flushOutbox(T0);
    expect(getCoachCache("session", "old")?.status).toBe("sent");
    calls.length = 0;
    await flushOutbox(later(1000));
    expect(calls).toHaveLength(0);
  });

  it("a session logged after connecting with an older date is sent as data only (S2)", async () => {
    await connect();
    responder = ok;
    enqueueBootstrap(T0);
    await flushOutbox(T0); // baseline
    seedSession("backdated", "2026-11-01T10:00:00.000Z");
    calls.length = 0;
    await flushOutbox(later(1000));
    const post = calls.find((c) => c.url.endsWith("/v1/sessions"));
    expect(post).toBeDefined();
    expect((post?.body as { analyze: boolean }).analyze).toBe(false);
  });

  it("a session with no sets is never queued on its own (S3)", async () => {
    await connect();
    seedSession("empty", "2027-01-01T12:30:00.000Z");
    mockDb.runSync("DELETE FROM sets", []);
    syncCoachState(later(1000));
    expect(getOutboxItem("session", "empty")).toBeNull();
  });
});
