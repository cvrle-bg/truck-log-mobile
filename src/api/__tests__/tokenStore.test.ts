import * as SecureStore from 'expo-secure-store';

import { secureTokenStore } from '../http/tokenStore';

describe('secureTokenStore', () => {
  it('keeps the token on this device only (never in a backup), readable after the first unlock', async () => {
    const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

    await secureTokenStore.set('tok');
    expect(await secureTokenStore.get()).toBe('tok');
    await secureTokenStore.clear();

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('api-token', 'tok', options);
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith('api-token', options);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('api-token', options);
    expect(await secureTokenStore.get()).toBeNull();
  });
});
