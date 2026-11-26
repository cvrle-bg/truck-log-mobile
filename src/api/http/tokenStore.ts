import * as SecureStore from 'expo-secure-store';

export interface TokenStore {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

const KEY = 'api-token';

/**
 * The token stays on this phone: never in an iCloud/Finder backup that could be restored onto another device.
 * „After first unlock” (not „when unlocked”) so a later background task (phase-2 geofence) can still read it.
 */
export const TOKEN_KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const secureTokenStore: TokenStore = {
  get: () => SecureStore.getItemAsync(KEY, TOKEN_KEYCHAIN_OPTIONS),
  set: (token) => SecureStore.setItemAsync(KEY, token, TOKEN_KEYCHAIN_OPTIONS),
  clear: () => SecureStore.deleteItemAsync(KEY, TOKEN_KEYCHAIN_OPTIONS),
};
