import * as SecureStore from 'expo-secure-store';

export interface TokenStore {
  get(): Promise<string | null>;
  /** When the stored token was saved (ms since epoch); null when unknown. */
  issuedAt(): Promise<number | null>;
  /** Stores the token and the time it was saved. */
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

const KEY = 'api-token';
const ISSUED_AT_KEY = 'api-token-issued-at';

/**
 * The token stays on this phone: never in an iCloud/Finder backup that could be restored onto another device.
 * „After first unlock” (not „when unlocked”) so a later background task (phase-2 geofence) can still read it.
 */
export const TOKEN_KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const secureTokenStore: TokenStore = {
  get: () => SecureStore.getItemAsync(KEY, TOKEN_KEYCHAIN_OPTIONS),
  issuedAt: async () => {
    const value = Number(await SecureStore.getItemAsync(ISSUED_AT_KEY, TOKEN_KEYCHAIN_OPTIONS));
    return Number.isFinite(value) && value > 0 ? value : null;
  },
  set: async (token) => {
    await SecureStore.setItemAsync(KEY, token, TOKEN_KEYCHAIN_OPTIONS);
    await SecureStore.setItemAsync(ISSUED_AT_KEY, String(Date.now()), TOKEN_KEYCHAIN_OPTIONS);
  },
  clear: async () => {
    await SecureStore.deleteItemAsync(KEY, TOKEN_KEYCHAIN_OPTIONS);
    await SecureStore.deleteItemAsync(ISSUED_AT_KEY, TOKEN_KEYCHAIN_OPTIONS);
  },
};
