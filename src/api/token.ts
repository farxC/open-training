import * as SecureStore from "expo-secure-store";

// The device token is a credential for the user's own Coach API: it lives in the
// platform keystore (Keychain / Keystore), never in SQLite, so it cannot end up
// in an export or a database copy. The web build uses token.web.ts.

const KEY = "coach.deviceToken";

export async function getToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(KEY);
  } catch {
    return null;
  }
}

export async function setToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, token);
}

export async function clearToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Nothing stored, or the keystore is unavailable: either way there is no token to keep.
  }
}
