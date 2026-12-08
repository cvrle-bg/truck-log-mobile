import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';

import { log } from '@/log/logger';

/** This install's id: made once, kept on the phone (a reinstall makes a new one). Not a secret, never the token. */
const INSTALL_ID_KEY = 'install-id';
const INSTALL_ID = /^[a-z0-9]{6}$/;
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** The server's limit for `device_name`. */
const MAX_NAME_LENGTH = 100;
const SEPARATOR = ' · ';

/** Six letters or digits: enough to tell one driver's phones apart. `Math.random` only when `crypto` is missing. */
function newInstallId(): string {
  const bytes = new Uint8Array(6);
  const crypto = globalThis.crypto;
  if (typeof crypto?.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
}

async function loadInstallId(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(INSTALL_ID_KEY);
    if (saved !== null && INSTALL_ID.test(saved)) {
      return saved;
    }
    const id = newInstallId();
    await AsyncStorage.setItem(INSTALL_ID_KEY, id);
    return id;
  } catch (e) {
    // This run still has its own id; the next run tries the storage again.
    log.error({ source: 'os', area: 'device.install_id', message: 'install id could not be kept', cause: e });
    return newInstallId();
  }
}

/** Read once per app run. */
let installId: Promise<string> | null = null;

/** Test hook: a fresh app run (the id is read from storage again). */
export function resetInstallIdMemory(): void {
  installId = null;
}

/**
 * How the token is named on the server's list of the driver's devices: the phone model and this install's id, e.g.
 * „iPhone 15 · k3x9q2”, at most 100 characters. The server keeps one token per name, so two phones of the same model
 * no longer sign each other out.
 */
export async function deviceName(): Promise<string> {
  const id = await (installId ??= loadInstallId());
  const suffix = `${SEPARATOR}${id}`;
  const model = Device.modelName ?? 'Toura mobile';
  return `${model.slice(0, MAX_NAME_LENGTH - suffix.length)}${suffix}`;
}
