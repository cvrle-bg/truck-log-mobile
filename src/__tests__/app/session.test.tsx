import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { ErrorBoundary } from '@/app/_layout';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { renderMoreRoutes } from '@/test/renderMoreRoutes';

const SLOW = { timeout: 4000 };

/** Keys of every query still cached. */
const cachedKeys = (queryClient: Awaited<ReturnType<typeof renderMoreRoutes>>['queryClient']) =>
  queryClient.getQueryCache().getAll().map((query) => query.queryKey[0]);

describe('session ended on the server (token revoked, driver removed)', () => {
  it('a screen load answered with auth.expired: back to login, the cache emptied, the pause reminder cancelled', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    jest.spyOn(api, 'cabin').mockRejectedValue(new ApiError('auth.expired'));

    const { queryClient, getPathname } = await renderMoreRoutes('pause_running', '/trip', api);

    await waitFor(() => expect(getPathname()).toBe('/login'), SLOW);
    expect(await screen.findByTestId('login-email')).toBeOnTheScreen();
    expect(queryClient.getQueryData(['me'])).toBeNull();
    expect(cachedKeys(queryClient).filter((key) => key !== 'me')).toEqual([]);
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder');
  });

  it('an action answered with auth.expired says the session ended and goes to login', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const { getPathname } = await renderMoreRoutes('on_the_road', '/trip', api);
    jest.spyOn(api, 'advanceStatus').mockRejectedValueOnce(new ApiError('auth.expired'));

    await fireEvent.press(await screen.findByTestId('next-status', {}, SLOW));

    expect(await screen.findByText('Your session has ended. Log in again.')).toBeOnTheScreen();
    await waitFor(() => expect(getPathname()).toBe('/login'), SLOW);
  });

  it('a domain error does not sign anybody out', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const { getPathname } = await renderMoreRoutes('on_the_road', '/trip', api);
    jest.spyOn(api, 'advanceStatus').mockRejectedValueOnce(new ApiError('trip.not_active'));

    await fireEvent.press(await screen.findByTestId('next-status', {}, SLOW));

    expect(await screen.findByText('Trip is not active.')).toBeOnTheScreen();
    expect(getPathname()).toBe('/trip');
  });
});

describe('profile cannot be loaded at start', () => {
  it('no signal: a retry, not the login screen; retrying opens the tabs', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'me').mockRejectedValueOnce(new ApiError('network'));

    const { getPathname } = await renderMoreRoutes('on_the_road', '/trip', api);

    expect(await screen.findByTestId('me-error', {}, SLOW)).toHaveTextContent('No connection. Try again.', { exact: false });
    expect(screen.queryByTestId('login-email')).not.toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Try again'));

    await waitFor(() => expect(getPathname()).toBe('/trip'), SLOW);
    expect((await screen.findAllByText('Beograd → München', {}, SLOW)).length).toBeGreaterThan(0);
  });
});

describe('ErrorBoundary', () => {
  it('a crashed screen shows the generic error and retries', async () => {
    const retry = jest.fn(() => Promise.resolve());
    await render(<ErrorBoundary error={new Error('boom')} retry={retry} />);

    expect(screen.getByTestId('error-boundary')).toHaveTextContent('Something went wrong. Try again.', { exact: false });
    expect(screen.queryByText('boom')).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('error boundary logs fatal app.render with the stack, once across renders', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (event) => void events.push(event) });
    const failure = new Error('boom');
    const retry = jest.fn(() => Promise.resolve());
    const { rerender } = await render(<ErrorBoundary error={failure} retry={retry} />);
    await rerender(<ErrorBoundary error={failure} retry={retry} />);
    remove();

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'fatal', source: 'ui', area: 'app.render', error: { type: 'Error', message: 'boom' } });
    expect(events[0].error?.stack).toContain('boom');
  });
});
