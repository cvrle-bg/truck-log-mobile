import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { resetLocationPermissionMemory } from '@/device/location';
import { loadPausePoint } from '@/features/tracking/store';

import { reportPauseStart } from '../reportPausePosition';

const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' } as never;
const reading = (lat: number, lng: number, accuracy: number | null, ageMs = 0) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: Date.now() - ageMs }) as never;

let api: MockApi;

beforeEach(async () => {
  await AsyncStorage.clear();
  resetLocationPermissionMemory();
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(granted);
  api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
});

describe('reportPauseStart', () => {
  it('a fresh precise position: sent, and kept as the pause centre (also when the send failed)', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.8125, 20.4012, 20));
    const send = jest.spyOn(api, 'sendPauseLocation').mockRejectedValue(new ApiError('network'));

    await reportPauseStart(api, 'T1', 'P1');

    expect(send).toHaveBeenCalledWith('T1', 'P1', 'start', { lat: 44.8125, lng: 20.4012 });
    expect(await loadPausePoint()).toEqual({ pauseUlid: 'P1', coords: { lat: 44.8125, lng: 20.4012 } });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('a vague start position is sent as it is; the pause centre is a fresh precise reading', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 600));
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(reading(44.8125, 20.4012, 12));
    const send = jest.spyOn(api, 'sendPauseLocation');

    await reportPauseStart(api, 'T1', 'P1');

    expect(send).toHaveBeenCalledWith('T1', 'P1', 'start', { lat: 44.9, lng: 20.5 });
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: Location.Accuracy.High });
    expect(await loadPausePoint()).toEqual({ pauseUlid: 'P1', coords: { lat: 44.8125, lng: 20.4012 } });
  });

  it('still vague after the fresh reading: the pause has no centre (location updates watch it from the start)', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 600));
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce(reading(44.9, 20.5, 300));

    await reportPauseStart(api, 'T1', 'P1');

    expect(await loadPausePoint()).toBeNull();
  });

  it('no position: nothing sent, no centre and no fresh reading', async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockRejectedValueOnce(new Error('location off'));
    const send = jest.spyOn(api, 'sendPauseLocation');

    await reportPauseStart(api, 'T1', 'P1');

    expect(send).not.toHaveBeenCalled();
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(await loadPausePoint()).toBeNull();
  });
});
