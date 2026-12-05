import * as SecureStore from 'expo-secure-store';

import { secureTokenStore } from '../http/tokenStore';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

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

  describe('issued-at', () => {
    const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

    afterEach(async () => {
      await secureTokenStore.clear();
    });

    it('set writes the token and the time under two keys; clear deletes both', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      await secureTokenStore.set('tok');
      expect(SecureStore.setItemAsync).toHaveBeenCalledWith('api-token', 'tok', options);
      expect(SecureStore.setItemAsync).toHaveBeenCalledWith('api-token-issued-at', '1700000000000', options);
      expect(await secureTokenStore.issuedAt()).toBe(1_700_000_000_000);

      await secureTokenStore.clear();
      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('api-token', options);
      expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('api-token-issued-at', options);
      expect(await secureTokenStore.issuedAt()).toBeNull();
    });

    it('issuedAt is null for a missing or non-numeric value', async () => {
      expect(await secureTokenStore.issuedAt()).toBeNull();
      await SecureStore.setItemAsync('api-token-issued-at', 'yesterday', options);
      expect(await secureTokenStore.issuedAt()).toBeNull();
    });

    it('a failing issued-at write is logged without values and does not reject set', async () => {
      const events: LogEvent[] = [];
      const remove = addSink({ write: (e) => void events.push(e) });
      try {
        jest.mocked(SecureStore.setItemAsync).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('write failed'));
        await expect(secureTokenStore.set('tok-SECRET')).resolves.toBeUndefined();
      } finally {
        remove();
      }
      const errors = events.filter((e) => e.severity === 'error');
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ source: 'os', area: 'auth.token_store' });
      expect(JSON.stringify(errors)).not.toContain('tok-SECRET');
      expect(SecureStore.setItemAsync).toHaveBeenCalledWith('api-token', 'tok-SECRET', options);
    });
  });
});
