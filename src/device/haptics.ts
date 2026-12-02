import * as Haptics from 'expo-haptics';
import { log } from '@/log/logger';

export type HapticKind = 'success' | 'warning' | 'select';

/** A short system haptic. Fire-and-forget: devices without haptics simply stay silent. */
export function haptic(kind: HapticKind): void {
  const run =
    kind === 'select'
      ? Haptics.selectionAsync()
      : Haptics.notificationAsync(kind === 'success' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
  run.catch((e) => log.debug({ source: 'os', area: 'device.haptic', message: 'haptic failed', cause: e }));
}
