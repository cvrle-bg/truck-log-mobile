import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { fenceReminder, movementAlert } from '../alerts';

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('tracking alerts on iOS', () => {
  it('create no channel and fire at once (trigger null)', async () => {
    await movementAlert(true);

    expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
    expect(jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0].trigger).toBeNull();
  });
});

describe('tracking alerts on Android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('a loud movement alert: the „movement” channel (high, with sound) and an immediate trigger on it', async () => {
    await movementAlert(true);

    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('movement', {
      name: 'Movement during a pause', importance: Notifications.AndroidImportance.HIGH, sound: 'default',
    });
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: 'movement-alert',
      content: { title: 'The truck is moving during the pause', body: 'End the pause if you are driving.', sound: 'default', interruptionLevel: 'timeSensitive' },
      trigger: { channelId: 'movement' },
    });
  });

  it('a quiet movement alert and the fence reminder: the quiet channel (default, no sound)', async () => {
    await movementAlert(false);
    await fenceReminder();

    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('tracking-quiet', {
      name: 'Tracking reminders', importance: Notifications.AndroidImportance.DEFAULT, sound: null, enableVibrate: false,
    });
    const requests = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request);
    expect(requests.map((request) => [request.identifier, request.trigger, request.content.sound])).toEqual([
      ['movement-alert', { channelId: 'tracking-quiet' }, false],
      ['fence-reminder', { channelId: 'tracking-quiet' }, false],
    ]);
  });

  it('channel names follow the saved language, also with no screen open', async () => {
    await AsyncStorage.setItem('language-choice', 'sr');

    await movementAlert(true);

    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('movement', expect.objectContaining({ name: 'Kretanje tokom pauze' }));
    expect(jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0].content.title).toBe('Kamion se kreće tokom pauze');
  });
});
