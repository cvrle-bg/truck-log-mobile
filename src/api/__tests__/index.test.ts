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
