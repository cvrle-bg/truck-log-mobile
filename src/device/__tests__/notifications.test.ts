import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { cancelPauseReminder, ensureNotificationPermission, hasNotificationPermission, notificationBehavior, schedulePauseReminder } from '../notifications';

const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
const denied = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' };
const undetermined = { status: 'undetermined', granted: false, canAskAgain: true, expires: 'never' };

const inTenMinutes = () => new Date(Date.now() + 10 * 60_000);

describe('ensureNotificationPermission', () => {
  it('is true without asking when already granted', async () => {
    await expect(ensureNotificationPermission()).resolves.toBe(true);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('is false without asking when denied for good', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(denied as never);

    await expect(ensureNotificationPermission()).resolves.toBe(false);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asks when undetermined, and follows the answer', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(undetermined as never).mockResolvedValueOnce(undetermined as never);
    jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(granted as never);
    await expect(ensureNotificationPermission()).resolves.toBe(true);

    jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(denied as never);
    await expect(ensureNotificationPermission()).resolves.toBe(false);
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(2);
  });

  it('never throws: a failing system call means no permission', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockRejectedValueOnce(new Error('boom'));

    await expect(ensureNotificationPermission()).resolves.toBe(false);
  });
});

describe('hasNotificationPermission', () => {
  it('follows the current permission and never asks', async () => {
    await expect(hasNotificationPermission()).resolves.toBe(true);
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(undetermined as never);
    await expect(hasNotificationPermission()).resolves.toBe(false);
    jest.mocked(Notifications.getPermissionsAsync).mockRejectedValueOnce(new Error('boom'));
    await expect(hasNotificationPermission()).resolves.toBe(false);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('schedulePauseReminder', () => {
  it('schedules one date notification under the fixed id', async () => {
    const at = inTenMinutes();

    await schedulePauseReminder(at, 'Pause ends soon', 'Pauza: 10 minutes left.', 'Pauza');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: 'pause-reminder',
      content: { title: 'Pause ends soon', body: 'Pauza: 10 minutes left.' },
      trigger: { type: 'date', date: at, channelId: 'pause-reminder' },
    });
  });

  it('replaces the earlier reminder: cancels the id first, then schedules', async () => {
    const order: string[] = [];
    jest.mocked(Notifications.cancelScheduledNotificationAsync).mockImplementationOnce(async () => void order.push('cancel'));
    jest.mocked(Notifications.scheduleNotificationAsync).mockImplementationOnce(async () => (order.push('schedule'), 'id'));

    await schedulePauseReminder(inTenMinutes(), 'a', 'b', 'Pauza');

    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder');
    expect(order).toEqual(['cancel', 'schedule']);
  });

  it('schedules nothing for a time that has passed, and clears the earlier reminder', async () => {
    await schedulePauseReminder(new Date(Date.now() - 1000), 'a', 'b', 'Pauza');

    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder');
  });

  it('creates the notification channel, under the translated name, on Android only', async () => {
    await schedulePauseReminder(inTenMinutes(), 'a', 'b', 'Pauza');
    expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();

    const original = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      await schedulePauseReminder(inTenMinutes(), 'a', 'b', 'Pauza');
    } finally {
      Object.defineProperty(Platform, 'OS', { value: original, configurable: true });
    }
    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('pause-reminder', expect.objectContaining({ name: 'Pauza' }));
  });

  it('never throws', async () => {
    jest.mocked(Notifications.scheduleNotificationAsync).mockRejectedValueOnce(new Error('boom'));

    await expect(schedulePauseReminder(inTenMinutes(), 'a', 'b', 'Pauza')).resolves.toBeUndefined();
  });
});

describe('notificationBehavior (a notification while the app is open)', () => {
  const notification = (identifier: string, sound: Notifications.NotificationContent['sound']) =>
    ({ date: 0, request: { identifier, content: { title: 't', subtitle: null, body: 'b', data: {}, sound }, trigger: null } }) as unknown as Notifications.Notification;
  const silent = { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };

  it('plays the sound of a loud movement alert, during a pause and at a standing status', async () => {
    await expect(notificationBehavior(notification('movement-alert', 'default'))).resolves.toEqual({ ...silent, shouldPlaySound: true });
    await expect(notificationBehavior(notification('status-movement-alert', 'default'))).resolves.toEqual({ ...silent, shouldPlaySound: true });
  });

  it('stays silent for a quiet movement alert and for everything else', async () => {
    await expect(notificationBehavior(notification('movement-alert', null))).resolves.toEqual(silent);
    await expect(notificationBehavior(notification('pause-reminder', 'default'))).resolves.toEqual(silent);
  });
});

describe('cancelPauseReminder', () => {
  it('cancels the reminder id', async () => {
    await cancelPauseReminder();

    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder');
  });

  it('never throws', async () => {
    jest.mocked(Notifications.cancelScheduledNotificationAsync).mockRejectedValueOnce(new Error('boom'));

    await expect(cancelPauseReminder()).resolves.toBeUndefined();
  });
});

let events: LogEvent[] = [];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => removeSink());

describe('notifications logging', () => {
  it('ensureNotificationPermission logs warn when refused', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce(denied as never);

    await expect(ensureNotificationPermission()).resolves.toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'warn', source: 'os', area: 'notifications.permission' });
    expect(events[0].error).toBeUndefined();
  });

  it('ensureNotificationPermission logs error when the system call throws', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockRejectedValueOnce(new Error('boom'));

    await expect(ensureNotificationPermission()).resolves.toBe(false);
    expect(events).toMatchObject([{ severity: 'error', area: 'notifications.permission', error: { message: 'boom' } }]);
  });

  it('hasNotificationPermission logs error when the system call throws', async () => {
    jest.mocked(Notifications.getPermissionsAsync).mockRejectedValueOnce(new Error('boom'));

    await expect(hasNotificationPermission()).resolves.toBe(false);
    expect(events).toMatchObject([{ severity: 'error', area: 'notifications.permission' }]);
  });

  it('schedulePauseReminder logs and does not throw', async () => {
    jest.mocked(Notifications.cancelScheduledNotificationAsync).mockRejectedValueOnce(new Error('nope'));

    await expect(schedulePauseReminder(inTenMinutes(), 'a', 'b', 'c')).resolves.toBeUndefined();
    expect(events).toMatchObject([{ severity: 'error', source: 'os', area: 'notifications.reminder' }]);
  });

  it('cancelPauseReminder logs and does not throw', async () => {
    jest.mocked(Notifications.cancelScheduledNotificationAsync).mockRejectedValueOnce(new Error('nope'));

    await expect(cancelPauseReminder()).resolves.toBeUndefined();
    expect(events).toMatchObject([{ severity: 'error', area: 'notifications.reminder' }]);
  });
});
