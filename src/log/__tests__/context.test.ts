import Constants from 'expo-constants';
import * as Device from 'expo-device';

import { deviceContext } from '@/log/context';

jest.mock('expo-device', () => ({ osName: 'iOS', osVersion: '27.1', modelName: 'iPhone 17 Pro' }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));

describe('deviceContext', () => {
  it('reads version and device from expo modules', () => {
    expect(deviceContext()).toEqual({ version: '1.0.0', device: { os: 'iOS', os_version: '27.1', model: 'iPhone 17 Pro' } });
  });

  it('falls back to unknown for missing values', () => {
    const device = Device as { osName: string | null; osVersion: string | null; modelName: string | null };
    const constants = Constants as { expoConfig: unknown };
    const saved = { ...device, expoConfig: constants.expoConfig };
    device.osName = null;
    device.osVersion = null;
    device.modelName = null;
    constants.expoConfig = null;
    try {
      expect(deviceContext()).toEqual({ version: 'unknown', device: { os: 'unknown', os_version: 'unknown', model: 'unknown' } });
    } finally {
      Object.assign(device, { osName: saved.osName, osVersion: saved.osVersion, modelName: saved.modelName });
      constants.expoConfig = saved.expoConfig;
    }
  });
});
