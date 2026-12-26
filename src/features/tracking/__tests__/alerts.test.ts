import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { movementAlert } from '../alerts';

beforeEach(async () => {
  await AsyncStorage.clear();
});

const scheduled = () => jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request);

describe('tracking alerts on iOS', () => {
  it('create no channel and fire at once (trigger null)', async () => {
    await movementAlert('pause');

    expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
    expect(Notifications.deleteNotificationChannelAsync).not.toHaveBeenCalled();
    expect(scheduled()[0].trigger).toBeNull();
  });
});

describe('tracking alerts on Android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('a pause alert: loud, on the „movement” channel (high, with sound), with an immediate trigger on it', async () => {
    await movementAlert('pause');

    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('movement', {
      name: 'Truck movement', importance: Notifications.AndroidImportance.HIGH, sound: 'default',
    });
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: 'movement-alert',
      content: { title: 'The truck is moving during the pause', body: 'End the pause if you are driving.', sound: 'default', interruptionLevel: 'timeSensitive' },
      trigger: { channelId: 'movement' },
    });
  });

  it('the quiet channel of the old status reminder is removed from the phone, once a run', async () => {
    // A fresh run: the module (and its memory that the channel is gone) loads anew.
    let freshAlert: typeof movementAlert = movementAlert;
    jest.isolateModules(() => {
      freshAlert = (jest.requireActual('../alerts') as typeof import('../alerts')).movementAlert;
    });

    await freshAlert('status');
    await freshAlert('pause');

    expect(Notifications.deleteNotificationChannelAsync).toHaveBeenCalledTimes(1);
    expect(Notifications.deleteNotificationChannelAsync).toHaveBeenCalledWith('tracking-quiet');
  });

  it('a status alert: just as loud, with its own text and its own notification (never the pause one)', async () => {
    await movementAlert('status');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: 'status-movement-alert',
      content: { title: 'The truck is moving, but the status has not changed', body: 'Mark the next status if you are driving.', sound: 'default', interruptionLevel: 'timeSensitive' },
      trigger: { channelId: 'movement' },
    });
  });

  it('a pause alert and a status alert are two notifications: one never replaces the other', async () => {
    await movementAlert('pause');
    await movementAlert('status');

    expect(scheduled().map((request) => request.identifier)).toEqual(['movement-alert', 'status-movement-alert']);
  });

  it('texts and the channel name follow the saved language, also with no screen open', async () => {
    await AsyncStorage.setItem('language-choice', 'sr');

    await movementAlert('pause');
    await movementAlert('status');

    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('movement', expect.objectContaining({ name: 'Kretanje kamiona' }));
    expect(scheduled().map((request) => [request.content.title, request.content.body])).toEqual([
      ['Kamion se kreće tokom pauze', 'Završite pauzu ako vozite.'],
      ['Kamion se kreće, a status nije promenjen', 'Označite sledeći status ako vozite.'],
    ]);
  });
});
