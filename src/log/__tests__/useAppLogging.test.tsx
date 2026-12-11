import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useSegments } from 'expo-router';
import { AppState, type AppStateStatus } from 'react-native';

import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { routeTemplate, useAppLogging } from '@/log/useAppLogging';

jest.mock('expo-router', () => ({ useSegments: jest.fn(() => ['(tabs)', 'trip', '[ulid]']) }));

let events: LogEvent[];
let remove: () => void;

beforeEach(() => {
  events = [];
  remove = addSink({ write: (event) => void events.push(event) });
});

afterEach(() => remove());

describe('routeTemplate', () => {
  it('is the file path of the screen, with its dynamic parts as placeholders', () => {
    expect(routeTemplate(['(tabs)', 'trip', '[ulid]'])).toBe('/(tabs)/trip/[ulid]');
    expect(routeTemplate([])).toBe('/');
  });
});

describe('useAppLogging', () => {
  it('logs each screen shown once, by its template', async () => {
    const { rerender } = await renderHook(() => useAppLogging());
    await rerender({});
    jest.mocked(useSegments).mockReturnValue(['login'] as never);
    await rerender({});

    expect(events.filter((e) => e.area === 'app.navigate').map((e) => e.attributes?.route)).toEqual(['/(tabs)/trip/[ulid]', '/login']);
  });

  it('logs the moves to the background and back to the front, with the permissions on return', async () => {
    let listener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listener = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as never;
    });
    await renderHook(() => useAppLogging());

    await act(async () => listener?.('background'));
    await act(async () => listener?.('active'));

    await waitFor(() => expect(events.filter((e) => e.area === 'app.state')).toHaveLength(2));
    const [away, back] = events.filter((e) => e.area === 'app.state');
    expect(away).toMatchObject({ severity: 'info', message: 'app in the background', attributes: { state: 'background' } });
    expect(back).toMatchObject({ message: 'app in the front', attributes: { state: 'active', location: 'granted', location_always: true, notifications: 'granted' } });
  });
});
