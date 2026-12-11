import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { loadLanguageChoice, rememberedLanguageChoice, resolveLocale } from '@/i18n/languagePreference';
import { translatorFor, type T } from '@/i18n/t';
import { log } from '@/log/logger';

const MOVEMENT_ID = 'movement-alert';
const FENCE_ID = 'fence-reminder';
/** Android channels: the loud movement alert, and the quiet one for the first alert and the fence reminder. */
const MOVEMENT_CHANNEL = 'movement';
const QUIET_CHANNEL = 'tracking-quiet';

/**
 * The translator for texts made while the app may be closed: a background task starts no screen, so the language the
 * driver picked is read here (the saved choice, or the phone's language for „System”).
 */
export async function trackingT(): Promise<T> {
  const choice = rememberedLanguageChoice() ?? (await loadLanguageChoice());
  return translatorFor(resolveLocale(choice));
}

/**
 * The notification permission as the system has it now, for the log: an alert scheduled without it is never seen, and
 * nothing else would tell (owner 11.12.: a first drive test got no alert). Never throws.
 */
export async function notificationPermissionAttributes(): Promise<Record<string, string | number | boolean>> {
  try {
    const p = await Notifications.getPermissionsAsync();
    return {
      notifications: p.status,
      ...(p.ios ? { ios_alert: p.ios.allowsAlert === true, ios_sound: p.ios.allowsSound === true, ios_lock_screen: p.ios.allowsDisplayOnLockScreen === true, ios_alert_style: p.ios.alertStyle } : {}),
      ...(p.android ? { android_importance: p.android.importance } : {}),
    };
  } catch {
    return { notifications: 'unknown' };
  }
}

async function show(identifier: string, loud: boolean, title: string, body: string, t: T): Promise<void> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(
        loud ? MOVEMENT_CHANNEL : QUIET_CHANNEL,
        loud
          ? { name: t('Movement during a pause'), importance: Notifications.AndroidImportance.HIGH, sound: 'default' }
          : { name: t('Tracking reminders'), importance: Notifications.AndroidImportance.DEFAULT, sound: null, enableVibrate: false },
      );
    }
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: loud ? { title, body, sound: 'default', interruptionLevel: 'timeSensitive' } : { title, body, sound: false },
      // Immediate: `null` on iOS; on Android the immediate trigger that names the channel.
      trigger: Platform.OS === 'android' ? { channelId: loud ? MOVEMENT_CHANNEL : QUIET_CHANNEL } : null,
    });
    log.info({ source: 'os', area: 'tracking.alert', message: `${identifier} handed to the system`, attributes: { loud, ...(await notificationPermissionAttributes()) } });
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.alert', message: `${identifier} could not be shown`, cause: e });
  }
}

/** „The truck is moving during the pause”: the first one quiet, the repeats loud. Never throws. */
export async function movementAlert(loud: boolean): Promise<void> {
  const t = await trackingT();
  await show(MOVEMENT_ID, loud, t('The truck is moving during the pause'), t('End the pause if you are driving.'), t);
}

/** „Still at the stop?”, once per standing status, quiet. Never throws. */
export async function fenceReminder(): Promise<void> {
  const t = await trackingT();
  await show(FENCE_ID, false, t('Still at the stop?'), t('You have moved away. Mark the next status if it is done.'), t);
}
