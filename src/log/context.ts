import Constants from 'expo-constants';
import * as Device from 'expo-device';

import type { LogContext } from '@/log/types';

/** App version and device facts for the log context (expo-constants has no native build number on this SDK). */
export function deviceContext(): Pick<LogContext, 'version' | 'device'> {
  return {
    version: Constants.expoConfig?.version ?? 'unknown',
    device: {
      os: Device.osName ?? 'unknown',
      os_version: Device.osVersion ?? 'unknown',
      model: Device.modelName ?? 'unknown',
    },
  };
}
