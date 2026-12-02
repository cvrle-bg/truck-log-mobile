import AsyncStorage from '@react-native-async-storage/async-storage';
import { deviceName } from '@/device/deviceName';
import { deviceTimezone } from '@/device/timezone';
import { getLocale } from '@/i18n/t';
import type { Api } from './Api';
import { CF_SERVICE_TOKEN, API_MODE, API_URL } from './config';
import { HttpApi } from './http/HttpApi';
import { secureTokenStore } from './http/tokenStore';
import { MockApi } from './mock/MockApi';
import { SCENARIO_IDS, type ScenarioId } from './mock/scenarios';

const SCENARIO_KEY = 'mock-scenario';
const DEFAULT_SCENARIO: ScenarioId = 'on_the_road';

export const mock: MockApi | null = API_MODE === 'mock' ? new MockApi({ scenario: DEFAULT_SCENARIO }) : null;

export const api: Api =
  mock ??
  new HttpApi({
    baseUrl: API_URL,
    tokens: secureTokenStore,
    locale: getLocale,
    timezone: deviceTimezone,
    deviceName,
    serviceToken: CF_SERVICE_TOKEN,
  });

export async function loadSavedScenario(): Promise<ScenarioId> {
  try {
    const saved = await AsyncStorage.getItem(SCENARIO_KEY);
    return SCENARIO_IDS.find((id) => id === saved) ?? DEFAULT_SCENARIO;
  } catch {
    return DEFAULT_SCENARIO;
  }
}

export async function saveScenario(id: ScenarioId): Promise<void> {
  try {
    await AsyncStorage.setItem(SCENARIO_KEY, id);
  } catch {
    // the scenario simply is not remembered
  }
}
