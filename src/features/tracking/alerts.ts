import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { MOVEMENT_ALERT_ID, STATUS_MOVEMENT_ALERT_ID } from '@/device/notifications';
import { loadLanguageChoice, rememberedLanguageChoice, resolveLocale } from '@/i18n/languagePreference';
import { translatorFor, type T } from '@/i18n/t';
import { log } from '@/log/logger';

import type { Watch } from './rules';

/** The Android channel of both alerts (each its own notification id, so one never replaces the other): loud. */
const MOVEMENT_CHANNEL = 'movement';
/** The quiet channel of the old status reminder (gone with TM-009): removed from phones that still list it, once a run. */
const OLD_QUIET_CHANNEL = 'tracking-quiet';
let oldQuietChannelRemoved = false;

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

/** A loud alert (owner 12.12.: the first one too, a quiet one went unnoticed). Never throws. */
async function show(identifier: string, title: string, body: string, t: T): Promise<void> {
  try {
    if (Platform.OS === 'android') {
      if (!oldQuietChannelRemoved) {
        // A channel that is not there is no failure: the call does nothing.
        await Notifications.deleteNotificationChannelAsync(OLD_QUIET_CHANNEL);
        oldQuietChannelRemoved = true;
      }
      await Notifications.setNotificationChannelAsync(MOVEMENT_CHANNEL, { name: t('Truck movement'), importance: Notifications.AndroidImportance.HIGH, sound: 'default' });
    }
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title, body, sound: 'default', interruptionLevel: 'timeSensitive' },
      // Immediate: `null` on iOS; on Android the immediate trigger that names the channel.
      trigger: Platform.OS === 'android' ? { channelId: MOVEMENT_CHANNEL } : null,
    });
    log.info({ source: 'os', area: 'tracking.alert', message: `${identifier} handed to the system`, attributes: { loud: true, ...(await notificationPermissionAttributes()) } });
  } catch (e) {
    log.error({ source: 'os', area: 'tracking.alert', message: `${identifier} could not be shown`, cause: e });
  }
}

/**
 * The alert for what is watched: „The truck is moving during the pause” (end the pause), or „The truck is moving, but
 * the status has not changed” (mark the next status), each its own notification. Never throws.
 */
export async function movementAlert(watch: Watch['kind']): Promise<void> {
  const t = await trackingT();
  if (watch === 'pause') {
    await show(MOVEMENT_ALERT_ID, t('The truck is moving during the pause'), t('End the pause if you are driving.'), t);
  } else {
    await show(STATUS_MOVEMENT_ALERT_ID, t('The truck is moving, but the status has not changed'), t('Mark the next status if you are driving.'), t);
  }
}
