import { useQueryClient } from '@tanstack/react-query';
import { fireEvent, renderHook, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

import type { Api } from '@/api/Api';
import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { uid } from '@/api/mock/scenarios/base';
import { createQueryClient } from '@/api/queryClient';
import {
  queryKeys, useApiMutation, useCabin, useCompany, useMe, useMyVehicles, useNotifications, usePauseKinds, usePlanned,
  useRequests, useSchengen, useTrip,
} from '@/api/queries';
import type { Trip, TripStatus } from '@/api/types';
import { setLocale } from '@/i18n/t';
import { providersWrapper, renderWithProviders } from '@/test/renderWithProviders';

const api = () => new MockApi({ scenario: 'on_the_road', latencyMs: 0 });

describe('query hooks read through the Api from context', () => {
  it.each([
    ['useMe', useMe, 'me', queryKeys.me],
    ['useCabin', useCabin, 'cabin', queryKeys.cabin],
    ['usePlanned', usePlanned, 'plannedTrips', queryKeys.planned],
    ['useSchengen', useSchengen, 'schengen', queryKeys.schengen],
    ['useCompany', useCompany, 'company', queryKeys.company],
    ['useMyVehicles', useMyVehicles, 'myVehicles', queryKeys.vehicles],
    ['useRequests', useRequests, 'companyRequests', queryKeys.requests],
    ['useNotifications', useNotifications, 'notifications', queryKeys.notifications],
  ] as const)('%s calls api.%s under its key', async (_name, useHook, method, key) => {
    const mockApi = api();
    const spy = jest.spyOn(mockApi, method as keyof Api);
    const expected = await (mockApi[method as keyof Api] as () => Promise<unknown>).call(mockApi);
    spy.mockClear();
    const { result } = await renderHook(() => ({ query: useHook(), client: useQueryClient() }), { wrapper: providersWrapper(mockApi) });

    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.current.query.data).toEqual(expected);
    expect(result.current.client.getQueryData(key)).toEqual(expected);
  });

  it('usePauseKinds reads the trip\'s kinds under the cabin\'s key, [cabin, pauseKinds, ulid]', async () => {
    const mockApi = api();
    const trip = (await mockApi.cabin()).active as Trip;
    const spy = jest.spyOn(mockApi, 'pauseKinds');
    const { result } = await renderHook(() => ({ query: usePauseKinds(trip.ulid), client: useQueryClient() }), { wrapper: providersWrapper(mockApi) });

    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(spy).toHaveBeenCalledWith(trip.ulid);
    expect(queryKeys.pauseKinds(trip.ulid)).toEqual(['cabin', 'pauseKinds', trip.ulid]);
    expect(result.current.client.getQueryData(['cabin', 'pauseKinds', trip.ulid])).toEqual(result.current.query.data);
  });

  it('usePauseKinds is refetched whenever the cabin is (a kind changed on the server is seen with it)', async () => {
    const mockApi = api();
    const trip = (await mockApi.cabin()).active as Trip;
    const spy = jest.spyOn(mockApi, 'pauseKinds');
    const { result } = await renderHook(() => ({ cabin: useCabin(), kinds: usePauseKinds(trip.ulid), client: useQueryClient() }), {
      wrapper: providersWrapper(mockApi, createQueryClient({ queries: { retry: false } })),
    });
    await waitFor(() => expect(result.current.kinds.isSuccess).toBe(true));
    expect(spy).toHaveBeenCalledTimes(1);

    await result.current.client.invalidateQueries({ queryKey: queryKeys.cabin });

    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
  });

  it('usePauseKinds is stale as soon as the cabin is (not kept for the whole app run)', async () => {
    const mockApi = api();
    const trip = (await mockApi.cabin()).active as Trip;
    const client = createQueryClient({ queries: { retry: false } });
    const { result } = await renderHook(() => ({ cabin: useCabin(), kinds: usePauseKinds(trip.ulid) }), { wrapper: providersWrapper(mockApi, client) });
    await waitFor(() => expect(result.current.kinds.isSuccess).toBe(true));

    const staleTime = (queryKey: readonly unknown[]) => client.getQueryCache().find({ queryKey, exact: true })?.observers[0]?.options.staleTime;
    expect(staleTime(queryKeys.pauseKinds(trip.ulid))).toBe(30_000);
    expect(staleTime(queryKeys.pauseKinds(trip.ulid))).toBe(staleTime(queryKeys.cabin));
  });

  it('usePauseKinds waits for a trip', async () => {
    const mockApi = api();
    const spy = jest.spyOn(mockApi, 'pauseKinds');
    const { result } = await renderHook(() => usePauseKinds(null), { wrapper: providersWrapper(mockApi) });

    expect(result.current.fetchStatus).toBe('idle');
    expect(spy).not.toHaveBeenCalled();
  });

  it('useTrip reads one trip under [trip, ulid]', async () => {
    const mockApi = api();
    const trip = (await mockApi.cabin()).active as Trip;
    const spy = jest.spyOn(mockApi, 'trip');
    const { result } = await renderHook(() => ({ query: useTrip(trip.ulid), client: useQueryClient() }), { wrapper: providersWrapper(mockApi) });

    await waitFor(() => expect(result.current.query.data?.name).toBe('Beograd → München'));
    expect(spy).toHaveBeenCalledWith(trip.ulid);
    expect(result.current.client.getQueryData(['trip', trip.ulid])).toEqual(result.current.query.data);
  });

  it('useTrip waits for an ulid', async () => {
    const mockApi = api();
    const spy = jest.spyOn(mockApi, 'trip');
    const { result } = await renderHook(() => useTrip(''), { wrapper: providersWrapper(mockApi) });

    expect(result.current.fetchStatus).toBe('idle');
    expect(spy).not.toHaveBeenCalled();
  });

  it('surfaces an ApiError', async () => {
    const mockApi = api();
    jest.spyOn(mockApi, 'cabin').mockRejectedValue(new ApiError('network'));
    const { result } = await renderHook(() => useCabin(), { wrapper: providersWrapper(mockApi) });

    await waitFor(() => expect(result.current.error).toEqual(new ApiError('network')));
  });
});

/** A screen with one button running a mutation, like the real screens will. */
function AcceptButton({ ulid, success, onSuccess }: { ulid: string; success?: Parameters<typeof useApiMutation<string, void>>[1]['success']; onSuccess?: () => void }) {
  const accept = useApiMutation((tripUlid: string, injected) => injected.acceptTrip(tripUlid), {
    invalidate: [queryKeys.planned, queryKeys.cabin],
    success,
    onSuccess,
  });
  return (
    <Pressable accessibilityRole="button" onPress={() => accept.mutate(ulid)}>
      <Text>{accept.isPending ? 'pending' : 'Accept'}</Text>
    </Pressable>
  );
}

describe('useApiMutation', () => {
  const NOVI_SAD_BEC = uid('NSBC', 1);

  it('calls the injected api, shows the translated success toast and refetches the invalidated queries', async () => {
    setLocale('sr');
    const onSuccess = jest.fn();
    const { api: mockApi, queryClient } = await renderWithProviders(<AcceptButton ulid={NOVI_SAD_BEC} success="Trip accepted." onSuccess={onSuccess} />);
    const accept = jest.spyOn(mockApi, 'acceptTrip');
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await fireEvent.press(screen.getByRole('button'));

    expect(await screen.findByText('Tura prihvaćena.')).toBeOnTheScreen();
    expect(accept).toHaveBeenCalledWith(NOVI_SAD_BEC);
    expect(onSuccess).toHaveBeenCalledWith(undefined, NOVI_SAD_BEC);
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['planned'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['cabin'] });
  });

  it('builds the success text from the result when given a function', async () => {
    function Advance() {
      const advance = useApiMutation((statusUlid: string, injected) => injected.advanceStatus(uid('BGMU', 1), statusUlid), {
        invalidate: [queryKeys.cabin],
        success: (status: TripStatus) => `Status: ${status.name}`,
      });
      return <Pressable accessibilityRole="button" onPress={() => advance.mutate(uid('BGMUS', 4))} />;
    }
    await renderWithProviders(<Advance />);

    await fireEvent.press(screen.getByRole('button'));

    expect(await screen.findByText('Status: Prošao granicu')).toBeOnTheScreen();
  });

  it('shows no toast on success without a success text', async () => {
    const { api: mockApi } = await renderWithProviders(<AcceptButton ulid={NOVI_SAD_BEC} />);
    const accept = jest.spyOn(mockApi, 'acceptTrip');

    await fireEvent.press(screen.getByRole('button'));

    await waitFor(() => expect(accept).toHaveReturned());
    await waitFor(() => expect(screen.getByText('Accept')).toBeOnTheScreen());
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('shows an ApiError as a translated error toast and still refetches', async () => {
    setLocale('sr');
    const { api: mockApi, queryClient } = await renderWithProviders(<AcceptButton ulid={NOVI_SAD_BEC} success="Trip accepted." />);
    jest.spyOn(mockApi, 'acceptTrip').mockRejectedValue(new ApiError('trip.not_planned'));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await fireEvent.press(screen.getByRole('button'));

    expect(await screen.findByText('Tura više nije planirana.')).toBeOnTheScreen();
    expect(screen.queryByText('Tura prihvaćena.')).toBeNull();
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['planned'] }));
  });

  it('shows no error toast when the screen shows the error itself (toastError: false)', async () => {
    function InlineAccept() {
      const accept = useApiMutation((tripUlid: string, injected) => injected.acceptTrip(tripUlid), { invalidate: [], toastError: false });
      return (
        <Pressable accessibilityRole="button" onPress={() => accept.mutate(NOVI_SAD_BEC)}>
          <Text>{accept.isError ? 'failed' : 'Accept'}</Text>
        </Pressable>
      );
    }
    const { api: mockApi } = await renderWithProviders(<InlineAccept />);
    jest.spyOn(mockApi, 'acceptTrip').mockRejectedValue(new ApiError('trip.not_planned'));

    await fireEvent.press(screen.getByRole('button'));

    expect(await screen.findByText('failed')).toBeOnTheScreen();
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('runs calls of one scope one after another, in order (a later toggle never overtakes an earlier one)', async () => {
    const sent: string[] = [];
    let releaseFirst = () => {};
    const first = new Promise<void>((resolve) => (releaseFirst = resolve));
    function Toggles() {
      const save = useApiMutation(
        async (value: string) => {
          if (value === 'first') {
            await first;
          }
          sent.push(value);
        },
        { invalidate: [], scope: 'toggles' },
      );
      return (
        <>
          <Pressable testID="first" onPress={() => save.mutate('first')} />
          <Pressable testID="second" onPress={() => save.mutate('second')} />
        </>
      );
    }
    await renderWithProviders(<Toggles />);

    await fireEvent.press(screen.getByTestId('first'));
    await fireEvent.press(screen.getByTestId('second'));
    expect(sent).toEqual([]);
    releaseFirst();

    await waitFor(() => expect(sent).toEqual(['first', 'second']));
  });

  it('fills error params into the text', async () => {
    const { api: mockApi } = await renderWithProviders(<AcceptButton ulid={NOVI_SAD_BEC} />);
    jest.spyOn(mockApi, 'acceptTrip').mockRejectedValue(new ApiError('trip.not_behind_truck', { plate: 'BG 9876-CD' }));

    await fireEvent.press(screen.getByRole('button'));

    expect(await screen.findByText('This trip is on truck BG 9876-CD, which you are not driving right now. Ask your carrier.')).toBeOnTheScreen();
  });

  it('shows a generic error toast for anything that is not an ApiError', async () => {
    const { api: mockApi } = await renderWithProviders(<AcceptButton ulid={NOVI_SAD_BEC} />);
    jest.spyOn(mockApi, 'acceptTrip').mockRejectedValue(new TypeError('boom'));

    await fireEvent.press(screen.getByRole('button'));

    expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
  });
});
