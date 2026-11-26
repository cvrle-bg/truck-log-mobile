import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { useNow } from '@/features/pause/useNow';

describe('useNow', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-11-26T10:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  it('catches up at once when the app comes back to the foreground, not only on the next 30 s tick', async () => {
    let onChange: (state: AppStateStatus) => void = () => {};
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onChange = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
    const { result } = await renderHook(() => useNow());
    const start = result.current;

    jest.setSystemTime(start + 10 * 60_000);
    await act(() => onChange('background'));
    expect(result.current).toBe(start);

    await act(() => onChange('active'));
    expect(result.current).toBe(start + 10 * 60_000);
  });
});
