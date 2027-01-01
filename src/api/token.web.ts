// Web has no secure keystore: the device token sits in localStorage, scoped to
// the origin. It is still kept out of SQLite and therefore out of exports.

const KEY = "coach.deviceToken";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export async function getToken(): Promise<string | null> {
  return storage()?.getItem(KEY) ?? null;
}

export async function setToken(token: string): Promise<void> {
  const s = storage();
  if (!s) throw new Error("Armazenamento do navegador indisponível.");
  s.setItem(KEY, token);
}

export async function clearToken(): Promise<void> {
  storage()?.removeItem(KEY);
}
