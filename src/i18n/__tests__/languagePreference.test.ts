import AsyncStorage from '@react-native-async-storage/async-storage';

import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import { loadLanguageChoice, resetLanguageChoiceMemory, saveLanguageChoice } from '../languagePreference';

let events: LogEvent[] = [];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  resetLanguageChoiceMemory();
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => {
  removeSink();
  jest.restoreAllMocks();
});

describe('language choice logging', () => {
  it('loadLanguageChoice logs settings.language and falls back to system', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));

    expect(await loadLanguageChoice()).toBe('system');
    expect(events).toMatchObject([{ severity: 'error', source: 'os', area: 'settings.language', error: { message: 'disk' } }]);
  });

  it('saveLanguageChoice logs settings.language and does not throw', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    await expect(saveLanguageChoice('sr')).resolves.toBeUndefined();
    expect(events).toMatchObject([{ severity: 'error', area: 'settings.language' }]);
  });
});
