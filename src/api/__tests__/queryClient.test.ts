import { focusManager, QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { ApiError, errorText } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { useApiMutation } from '@/api/queries';
import { t } from '@/i18n/t';
import { addSink, log } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { providersWrapper } from '@/test/renderWithProviders';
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

describe('cache failures', () => {
  let events: LogEvent[];
  let removeSink: () => void;
  beforeEach(() => {
    events = [];
    removeSink = addSink({ write: (event) => void events.push(event) });
  });
  afterEach(() => removeSink());

  async function failingQuery(error: unknown) {
    const queryClient = createQueryClient({ queries: { retry: false, gcTime: 0 } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const { unmount } = await renderHook(() => useQuery({ queryKey: ['cabin'], queryFn: () => Promise.reject(error) }), { wrapper });
    await waitFor(() => expect(queryClient.getQueryState(['cabin'])?.status).toBe('error'));
    await unmount();
    queryClient.clear();
  }

  it('a background query failure is logged once', async () => {
    await failingQuery(new TypeError('boom'));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'error', source: 'ui', area: 'cabin.load', error: { type: 'TypeError' } });
  });

  it('an error HttpApi already logged is not logged again by the cache or errorText', async () => {
    const failure = new ApiError('network');
    log.error({ source: 'api', area: 'api.request', message: 'failed', cause: failure });
    await failingQuery(failure);
    errorText(failure, t);
    expect(events).toHaveLength(1);
    expect(events[0].source).toBe('api');
  });

  it('a failed useApiMutation is logged once under its own area', async () => {
    const queryClient = createQueryClient({ queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } });
    const wrapper = providersWrapper(new MockApi({ scenario: 'on_the_road', latencyMs: 0 }), queryClient);
    const { result, unmount } = await renderHook(
      () => useApiMutation(() => Promise.reject(new TypeError('nope')), { invalidate: [], area: 'trip.complete' }),
      { wrapper },
    );
    await act(async () => {
      await result.current.mutateAsync().catch(() => undefined);
    });
    await unmount();
    queryClient.clear();
    expect(events.filter((e) => e.severity !== 'info')).toMatchObject([{ severity: 'error', source: 'ui', area: 'trip.complete' }]);
    expect(events.filter((e) => e.severity === 'info')).toMatchObject([{ source: 'ui', area: 'trip.complete', message: 'driver action started' }]);
  });

  it('a failed mutation is logged under area mutation', async () => {
    const queryClient = createQueryClient({ queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const { result, unmount } = await renderHook(() => useMutation({ mutationFn: () => Promise.reject(new TypeError('nope')) }), { wrapper });
    await act(async () => {
      await result.current.mutateAsync().catch(() => undefined);
    });
    await unmount();
    queryClient.clear();
    expect(events).toMatchObject([{ severity: 'error', source: 'ui', area: 'mutation' }]);
  });
});
