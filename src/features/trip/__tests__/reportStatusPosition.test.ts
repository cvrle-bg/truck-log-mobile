import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { resetLocationPermissionMemory } from '@/device/location';
import { outboxItems } from '@/features/tracking/outbox';
import { loadFencePoint, loadPendingFence } from '@/features/tracking/store';

import { reportStatusPosition } from '../reportStatusPosition';

const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' } as never;
const denied = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' } as never;
const reading = (lat: number, lng: number, accuracy: number | null, ageMs = 0) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: Date.now() - ageMs }) as never;

let api: MockApi;

beforeEach(async () => {
  await AsyncStorage.clear();
  resetLocationPermissionMemory();
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(granted);
  api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
});

describe('reportStatusPosition', () => {
  it('a fresh precise quick position: sent, and kept as the zone centre without another reading', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.8125, 20.4012, 20));
    const send = jest.spyOn(api, 'sendStatusLocation');
    const onSent = jest.fn();

    await reportStatusPosition(api, 'T1', 'S1', true, onSent);

    expect(send).toHaveBeenCalledWith('T1', 'S1', { lat: 44.8125, lng: 20.4012 });
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(await loadFencePoint()).toEqual({ statusUlid: 'S1', coords: { lat: 44.8125, lng: 20.4012 } });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('the send failed: the position waits in the outbox, the zone centre is kept anyway, onSent is not called', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.8125, 20.4012, 20));
    jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    const onSent = jest.fn();

    await reportStatusPosition(api, 'T1', 'S1', true, onSent);

    expect(onSent).not.toHaveBeenCalled();
    expect(await outboxItems()).toHaveLength(1);
    expect(await loadFencePoint()).toEqual({ statusUlid: 'S1', coords: { lat: 44.8125, lng: 20.4012 } });
  });

  it('a vague quick position is sent as it is; the zone centre is a fresh precise reading', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 600));
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(reading(44.8125, 20.4012, 12));
    const send = jest.spyOn(api, 'sendStatusLocation');

    await reportStatusPosition(api, 'T1', 'S1', true, jest.fn());

    expect(send).toHaveBeenCalledWith('T1', 'S1', { lat: 44.9, lng: 20.5 });
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: Location.Accuracy.High });
    expect(await loadFencePoint()).toEqual({ statusUlid: 'S1', coords: { lat: 44.8125, lng: 20.4012 } });
    expect(await loadPendingFence()).toBeNull();
  });

  it('a quick position older than 60 s: the zone centre is a fresh reading', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 20, 2 * 60_000));
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(reading(44.8125, 20.4012, 12));

    await reportStatusPosition(api, 'T1', 'S1', true, jest.fn());

    expect(await loadFencePoint()).toEqual({ statusUlid: 'S1', coords: { lat: 44.8125, lng: 20.4012 } });
  });

  it('still vague after the fresh reading: no zone for now, the status waits for a centre', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 600));
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 300));
    const send = jest.spyOn(api, 'sendStatusLocation');

    await reportStatusPosition(api, 'T1', 'S1', true, jest.fn());

    expect(send).toHaveBeenCalledWith('T1', 'S1', { lat: 44.9, lng: 20.5 });
    expect(await loadFencePoint()).toBeNull();
    expect(await loadPendingFence()).toBe('S1');
  });

  it('a status that is not a standing one (in transit): sent as read, but no zone work: no precise reading, no point, no wait', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 600));
    const send = jest.spyOn(api, 'sendStatusLocation');

    await reportStatusPosition(api, 'T1', 'S1', false, jest.fn());

    expect(send).toHaveBeenCalledWith('T1', 'S1', { lat: 44.9, lng: 20.5 });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(await loadFencePoint()).toBeNull();
    expect(await loadPendingFence()).toBeNull();
  });

  it('no position at all (permission denied): nothing sent, the status waits for a centre', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(denied);
    const send = jest.spyOn(api, 'sendStatusLocation');

    await reportStatusPosition(api, 'T1', 'S1', true, jest.fn());

    expect(send).not.toHaveBeenCalled();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(await loadPendingFence()).toBe('S1');
  });
});
