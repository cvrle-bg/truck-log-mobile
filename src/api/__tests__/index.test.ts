import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, loadSavedScenario, mock, saveScenario } from '../index';
import { MockApi } from '../mock/MockApi';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

describe('api entry', () => {
  beforeEach(() => AsyncStorage.clear());

  it('defaults to the mock api in mock mode', () => {
    expect(mock).toBeInstanceOf(MockApi);
    expect(api).toBe(mock);
  });

  it('loads on_the_road when nothing is saved', async () => {
    expect(await loadSavedScenario()).toBe('on_the_road');
  });

  it('saves and loads a scenario', async () => {
    await saveScenario('pause_running');
    expect(await AsyncStorage.getItem('mock-scenario')).toBe('pause_running');
    expect(await loadSavedScenario()).toBe('pause_running');
  });

  it('ignores an unknown saved value', async () => {
    await AsyncStorage.setItem('mock-scenario', 'bogus');
    expect(await loadSavedScenario()).toBe('on_the_road');
  });
});

describe('scenario storage logging', () => {
  let events: LogEvent[] = [];
  let removeSink: () => void;
  beforeEach(() => {
    events = [];
    removeSink = addSink({ write: (event) => void events.push(event) });
  });
  afterEach(() => {
    removeSink();
    jest.restoreAllMocks();
  });

  it('loadSavedScenario logs settings.scenario and still returns the default', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));

    expect(await loadSavedScenario()).toBe('on_the_road');
    expect(events).toMatchObject([{ severity: 'error', source: 'os', area: 'settings.scenario', error: { message: 'disk' } }]);
  });

  it('saveScenario logs settings.scenario and does not throw', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    await expect(saveScenario('pause_running')).resolves.toBeUndefined();
    expect(events).toMatchObject([{ severity: 'error', area: 'settings.scenario' }]);
  });
});
