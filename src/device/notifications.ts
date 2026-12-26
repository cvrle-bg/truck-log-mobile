import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { log } from '@/log/logger';

const PAUSE_REMINDER_ID = 'pause-reminder';
const PAUSE_REMINDER_CHANNEL = 'pause-reminder';

/** The loud movement alerts (shown by tracking/alerts.ts): the truck drives during a pause, or at a standing status. */
export const MOVEMENT_ALERT_ID = 'movement-alert';
export const STATUS_MOVEMENT_ALERT_ID = 'status-movement-alert';
const MOVEMENT_ALERT_IDS = [MOVEMENT_ALERT_ID, STATUS_MOVEMENT_ALERT_ID];

/**
 * A notification that fires while the app is open still shows as a banner, silently — except a loud movement alert,
 * which keeps its sound.
 */
export async function notificationBehavior(notification: Notifications.Notification): Promise<Notifications.NotificationBehavior> {
  const { identifier, content } = notification.request;
  const loudMovement = MOVEMENT_ALERT_IDS.includes(identifier) && content.sound != null;
  return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: loudMovement, shouldSetBadge: false };
}

Notifications.setNotificationHandler({ handleNotification: notificationBehavior });

function logPermissionRefused(): void {
  log.warn({ source: 'os', area: 'notifications.permission', message: 'notification permission refused' });
}

function logPermissionError(cause: unknown): void {
  log.error({ source: 'os', area: 'notifications.permission', message: 'notification permission could not be read', cause });
}

/**
 * Whether the app may show notifications, without ever asking (for work the driver did not start: resyncing
 * the reminder when the app opens). `false` when not granted or the system cannot say; never throws.
 */
export async function hasNotificationPermission(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch (e) {
    logPermissionError(e);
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
      logPermissionRefused();
      return false;
    }
    const granted = (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) {
      logPermissionRefused();
    }
    return granted;
  } catch (e) {
    logPermissionError(e);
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
  } catch (e) {
    // No reminder is not worth an error for the driver: the pause itself is what matters.
    log.error({ source: 'os', area: 'notifications.reminder', message: 'pause reminder could not be scheduled', cause: e });
  }
}

/** Removes the pause reminder, if there is one. Never throws. */
export async function cancelPauseReminder(): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(PAUSE_REMINDER_ID);
  } catch (e) {
    // Nothing scheduled, or the system cannot say.
    log.error({ source: 'os', area: 'notifications.reminder', message: 'pause reminder could not be cancelled', cause: e });
  }
}
