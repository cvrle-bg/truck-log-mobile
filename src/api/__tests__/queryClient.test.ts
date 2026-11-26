import { focusManager, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { ApiError } from '@/api/errors';
import { createQueryClient, onAppStateChange, shouldRetry, useRefetchOnAppFocus } from '@/api/queryClient';

describe('focusManager wiring', () => {
  afterEach(() => focusManager.setFocused(undefined));

  it('marks the app focused when it becomes active, unfocused in the background', () => {
    onAppStateChange('background');
    expect(focusManager.isFocused()).toBe(false);

    onAppStateChange('active');
    expect(focusManager.isFocused()).toBe(true);

    onAppStateChange('inactive');
    expect(focusManager.isFocused()).toBe(false);
  });

  it('subscribes to AppState while mounted', async () => {
    const remove = jest.fn();
    const addEventListener = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });

    const { unmount } = await renderHook(() => useRefetchOnAppFocus());
    expect(addEventListener).toHaveBeenCalledWith('change', onAppStateChange);

    await unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('refetches a stale query when the app comes back', async () => {
    const queryClient = createQueryClient();
    const queryFn = jest.fn().mockResolvedValue({ awaiting_answer: 1 });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const { unmount } = await renderHook(() => useQuery({ queryKey: ['cabin'], queryFn, staleTime: 0 }), { wrapper });
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));

    await act(() => onAppStateChange('background'));
    await act(() => onAppStateChange('active'));

    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
    await unmount();
    queryClient.clear();
  });
});

describe('shouldRetry', () => {
  it('retries a lost connection or an unexpected failure, at most twice', () => {
    expect(shouldRetry(0, new ApiError('network'))).toBe(true);
    expect(shouldRetry(1, new TypeError('fetch failed'))).toBe(true);
    expect(shouldRetry(2, new ApiError('network'))).toBe(false);
  });

  it('never retries a domain error', () => {
    expect(shouldRetry(0, new ApiError('trip.not_planned'))).toBe(false);
    expect(shouldRetry(0, new ApiError('auth.invalid'))).toBe(false);
  });
});
