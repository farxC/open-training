import { deleteMeta, getMeta, setMeta } from "../db/queries";
import { clearToken, getToken, setToken } from "./token";

// Connection state: URL, device id and the connected flag are device-local
// `user_meta` (never exported); the token is in the keystore (token.ts).
// `coach.connected` is the single switch: while it is not "1" the app makes no
// request at all (client.ts enforces it).

const URL_KEY = "api.url";
const DEVICE_KEY = "api.device_id";
const CONNECTED_KEY = "coach.connected";
const CONNECTED_AT_KEY = "coach.connected_at";
const AUTH_ERROR_KEY = "coach.auth_error";

const listeners = new Set<() => void>();

/** Screens re-read the Coach state when it changes (connect, disconnect, a flush ended). */
export function subscribeCoach(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyCoachChange(): void {
  listeners.forEach((l) => l());
}

export interface Connection {
  url: string;
  deviceId: string | null;
  connectedAt: string | null;
}

export function isCoachConnected(): boolean {
  return getMeta(CONNECTED_KEY) === "1" && !!getMeta(URL_KEY);
}

export function getConnection(): Connection | null {
  if (!isCoachConnected()) return null;
  return {
    url: getMeta(URL_KEY) as string,
    deviceId: getMeta(DEVICE_KEY),
    connectedAt: getMeta(CONNECTED_AT_KEY),
  };
}

/** The last known URL, even when disconnected (pre-fills the connect form). */
export function getSavedUrl(): string | null {
  return getMeta(URL_KEY);
}

/** True when the server rejected the token and the user must pair again. */
export function needsRepairing(): boolean {
  return getMeta(AUTH_ERROR_KEY) === "1";
}

export async function saveConnection(url: string, deviceId: string, token: string, nowIso: string): Promise<void> {
  await setToken(token);
  setMeta(URL_KEY, url);
  setMeta(DEVICE_KEY, deviceId);
  setMeta(CONNECTED_AT_KEY, nowIso);
  setMeta(CONNECTED_KEY, "1");
  deleteMeta(AUTH_ERROR_KEY);
  notifyCoachChange();
}

/**
 * Drops the credentials and turns the switch off. `authError` keeps a banner
 * asking for a new pairing (401); a deliberate disconnect clears it.
 */
export async function clearConnection(opts: { authError?: boolean } = {}): Promise<void> {
  await clearToken();
  setMeta(CONNECTED_KEY, "0");
  deleteMeta(DEVICE_KEY);
  if (opts.authError) setMeta(AUTH_ERROR_KEY, "1");
  else deleteMeta(AUTH_ERROR_KEY);
  notifyCoachChange();
}

export { getToken };
