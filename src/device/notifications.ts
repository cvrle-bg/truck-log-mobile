import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const PAUSE_REMINDER_ID = 'pause-reminder';
const PAUSE_REMINDER_CHANNEL = 'pause-reminder';

// A reminder that fires while the app is open still shows as a banner.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/**
 * Whether the app may show notifications, without ever asking (for work the driver did not start: resyncing
 * the reminder when the app opens). `false` when not granted or the system cannot say; never throws.
 */
export async function hasNotificationPermission(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/**
 * Whether the app may show notifications; asks once when the system has not been asked yet — only call it right
 * after the driver's own action (Start pause). `false` when denied, blocked for good or when the system cannot
 * say — it never throws, a reminder is only a bonus.
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) {
      return true;
    }
    if (!current.canAskAgain) {
      return false;
    }
    return (await Notifications.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/**
 * One local notification at `at`, under the fixed id `'pause-reminder'`: a new one replaces any earlier one.
 * A time that is already past schedules nothing (and clears the earlier one). `channelName` is the Android
 * channel's name in the system settings (translated). Never throws.
 */
export async function schedulePauseReminder(at: Date, title: string, body: string, channelName: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(PAUSE_REMINDER_ID);
    if (at.getTime() <= Date.now()) {
      return;
    }
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(PAUSE_REMINDER_CHANNEL, {
        name: channelName,
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    await Notifications.scheduleNotificationAsync({
      identifier: PAUSE_REMINDER_ID,
      content: { title, body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: PAUSE_REMINDER_CHANNEL },
    });
  } catch {
    // No reminder is not worth an error: the pause itself is what matters.
  }
}

/** Removes the pause reminder, if there is one. Never throws. */
export async function cancelPauseReminder(): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(PAUSE_REMINDER_ID);
  } catch {
    // Nothing scheduled, or the system cannot say.
  }
}
