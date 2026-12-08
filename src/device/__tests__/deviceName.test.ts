import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';

import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import { deviceName, resetInstallIdMemory } from '../deviceName';

/** `<model> · <install id>`: the id is six lower-case letters or digits. */
const NAME = /^(.+) · ([a-z0-9]{6})$/;

beforeEach(async () => {
  await AsyncStorage.clear();
  resetInstallIdMemory();
});

describe('deviceName', () => {
  it('names the token after the phone model and this install, so two phones of one model keep their own token', async () => {
    jest.replaceProperty(Device, 'modelName', 'iPhone 15');

    const name = await deviceName();

    expect(name).toMatch(NAME);
    expect(name.match(NAME)?.[1]).toBe('iPhone 15');
  });

  it('falls back to „Toura mobile” when the model is unknown', async () => {
    jest.replaceProperty(Device, 'modelName', null);

    expect((await deviceName()).match(NAME)?.[1]).toBe('Toura mobile');
  });

  it('the install id is made once and survives an app restart', async () => {
    jest.replaceProperty(Device, 'modelName', 'Pixel 8');
    const first = await deviceName();
    expect(await deviceName()).toBe(first);

    resetInstallIdMemory();

    expect(await deviceName()).toBe(first);
    expect(await AsyncStorage.getItem('install-id')).toBe(first.match(NAME)?.[2]);
  });

  it('another install (storage gone) gets another id', async () => {
    jest.replaceProperty(Device, 'modelName', 'Pixel 8');
    const first = await deviceName();

    await AsyncStorage.clear();
    resetInstallIdMemory();

    expect(await deviceName()).not.toBe(first);
  });

  it('is at most 100 characters (the server limit), the id always kept whole', async () => {
    jest.replaceProperty(Device, 'modelName', 'M'.repeat(150));

    const name = await deviceName();

    expect(name).toHaveLength(100);
    expect(name).toMatch(NAME);
  });

  it('a storage failure still gives a name with an id for this run, and is logged', async () => {
    jest.replaceProperty(Device, 'modelName', 'Pixel 8');
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('storage broken'));
    const events: LogEvent[] = [];
    const remove = addSink({ write: (event) => void events.push(event) });

    const name = await deviceName();
    remove();

    expect(name).toMatch(NAME);
    expect(await deviceName()).toBe(name);
    expect(events.filter((e) => e.area === 'device.install_id')).toMatchObject([{ severity: 'error' }]);
  });
});
