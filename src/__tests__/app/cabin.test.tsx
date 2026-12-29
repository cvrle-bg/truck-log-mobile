import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { Linking } from 'react-native';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { headerTitles } from '@/test/renderWithProviders';
import { renderTripRoutes } from '@/test/renderTripRoutes';
import { markStatuses } from '@/test/markStatuses';
import { pullToRefresh } from '@/test/pullToRefresh';
import { resetLocationPermissionMemory } from '@/device/location';
import { outboxItems } from '@/features/tracking/outbox';
import { keepStatusReport } from '@/test/keepStatusReport';
import { loadFencePoint } from '@/features/tracking/store';
import { setLocale } from '@/i18n/t';
import { palette } from '@/ui/theme';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

const denied = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' };
const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };

beforeEach(async () => {
  await AsyncStorage.clear();
  resetLocationPermissionMemory();
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(granted as never);
});

async function renderCabin(scenario: Parameters<typeof renderTripRoutes>[0] = 'on_the_road', prepare?: Parameters<typeof renderTripRoutes>[2]) {
  const view = await renderTripRoutes(scenario, '/trip', prepare);
  await waitFor(() => expect(screen.queryByTestId('cabin-loading')).toBeNull());
  return view;
}

describe('cabin: on the road', () => {
  it('a trip without an order number shows our number alone, also from a server that does not send the field', async () => {
    await renderCabin('on_the_road', async (api) => {
      const cabin = api.cabin.bind(api);
      jest.spyOn(api, 'cabin').mockImplementation(async () => {
        const data = await cabin();
        if (!data.active) return data;
        const { client_reference: _, ...active } = data.active;
        return { ...data, active };
      });
    });

    expect(screen.getByText('TR-2026-0142')).toBeOnTheScreen();
    expect(screen.queryByTestId('trip-client-reference')).not.toBeOnTheScreen();
  });

  it('shows the trip, plates, ticked statuses with time and place, the next one as a button and the rest dimmed', async () => {
    await renderCabin();

    expect(headerTitles()).toContain('Toura');
    expect(screen.getByText('Beograd → München')).toBeOnTheScreen();
    expect(screen.getByTestId('trip-client-reference')).toHaveTextContent('6046059');
    expect(screen.getByText('TR-2026-0142')).toBeOnTheScreen();
    expect(screen.getByText('Vehicle: BG 1234-AB · Trailer: BG 567-PR')).toBeOnTheScreen();
    expect(screen.getAllByTestId(/^status-reached-/)).toHaveLength(3);
    expect(screen.getByText('Utovar')).toBeOnTheScreen();
    expect(screen.getByText(/ · Beograd$/)).toBeOnTheScreen();
    expect(screen.getByText('Next status')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Prošao granicu' })).toBeOnTheScreen();
    expect(screen.getAllByTestId(/^status-later-/)).toHaveLength(2);
  });

  it('a reached status has a green check; a later status has no icon', async () => {
    await renderCabin();

    const reached = screen.getAllByTestId(/^status-reached-/);
    for (const row of reached) {
      expect(within(row).getByTestId('symbol-view').props.tintColor).toEqual(palette('ios', 'light').success);
    }
    for (const row of screen.getAllByTestId(/^status-later-/)) {
      expect(within(row).queryByTestId('symbol-view')).toBeNull();
    }
    expect(screen.getByText('Utovar')).toHaveStyle({ color: palette('ios', 'light').text });
  });

  it('dates a status reached on an earlier day (and year), so a multi-day trip reads unambiguously', async () => {
    const cabin = MockApi.prototype.cabin;
    jest.spyOn(MockApi.prototype, 'cabin').mockImplementation(async function (this: MockApi) {
      const data = await cabin.call(this);
      data.active!.statuses[0].reached_at = '2024-03-05T08:15:00Z';
      return data;
    });
    await renderCabin();

    expect(screen.getByText('5 Mar 2024, 09:15 · Beograd')).toBeOnTheScreen();
  });

  it('with every status marked: Complete trip and the hint to attach the CMR; no Planned row (the Planned tab has them)', async () => {
    await renderCabin('on_the_road', markStatuses);

    expect(screen.getByTestId('complete-trip')).toBeOnTheScreen();
    expect(screen.getByText('You attach the signed CMR when completing.')).toBeOnTheScreen();
    expect(screen.queryByText('Waiting for an answer: 1')).toBeNull();
  });

  it('opens the trip details screen', async () => {
    const { getPathname } = await renderCabin();

    await fireEvent.press(screen.getByTestId('trip-details'));
    await waitFor(() => expect(getPathname()).toBe('/trip/details'));
  });

  it('goes to the complete screen from Complete trip', async () => {
    const { getPathname } = await renderCabin('on_the_road', markStatuses);

    await fireEvent.press(screen.getByTestId('complete-trip'));

    await waitFor(() => expect(getPathname()).toBe('/trip/complete'));
  });

  it('offers no completing while a status is unmarked: a grey line says the trip completes after the last status', async () => {
    await renderCabin();

    expect(screen.getByTestId('next-status')).toBeOnTheScreen();
    expect(screen.queryByTestId('complete-trip')).toBeNull();
    expect(screen.queryByText('You attach the signed CMR when completing.')).toBeNull();
    expect(screen.getByText('You complete the trip after the last status.')).toBeOnTheScreen();
  });

  it('shows Complete trip once the last status is marked', async () => {
    await renderCabin('on_the_road', (api) => markStatuses(api, 1));
    expect(screen.queryByTestId('complete-trip')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Isporučeno' }));

    expect(await screen.findByTestId('complete-trip')).toBeOnTheScreen();
    expect(screen.queryByText('You complete the trip after the last status.')).toBeNull();
  });

  it('shows the CMR-uploaded row with the file name, and pressing it opens the CMR screen (never the browser)', async () => {
    const { api, queryClient, getPathname } = await renderCabin();
    const cabin = await api.cabin();
    queryClient.setQueryData(['cabin'], {
      ...cabin,
      active: { ...cabin.active!, cmr: { ulid: 'D1', type: 'cmr', file_name: 'cmr-0142.pdf', mime: 'application/pdf', uploaded_at: '2026-11-26T08:00:00Z' } },
    });
    expect(await screen.findByText('CMR uploaded.')).toBeOnTheScreen();
    expect(screen.getByText('cmr-0142.pdf')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('cmr-uploaded'));

    await waitFor(() => expect(getPathname()).toBe('/trip/cmr'));
    expect(Linking.openURL).not.toHaveBeenCalled();
  });
});

describe('cabin: completing follows the server flag', () => {
  async function renderWithFlags(flags: { can_complete: boolean; next_status_ulid?: string | null }) {
    const view = await renderCabin();
    const cabin = await view.api.cabin();
    view.queryClient.setQueryData(['cabin'], { ...cabin, active: { ...cabin.active!, ...flags } });
    return view;
  }

  it('can_complete true: the Complete trip button', async () => {
    await renderWithFlags({ can_complete: true });

    expect(await screen.findByTestId('complete-trip')).toBeOnTheScreen();
  });

  it('can_complete false with a next status: the hint, no button', async () => {
    await renderWithFlags({ can_complete: false });

    expect(await screen.findByTestId('complete-after-statuses')).toBeOnTheScreen();
    expect(screen.queryByTestId('complete-trip')).toBeNull();
  });

  it('can_complete false with no next status and no pause: neither button nor hint', async () => {
    await renderWithFlags({ can_complete: false, next_status_ulid: null });

    await waitFor(() => expect(screen.queryByTestId('complete-after-statuses')).toBeNull());
    expect(screen.queryByTestId('complete-trip')).toBeNull();
  });
});

describe('cabin: next status', () => {
  it('a double tap while the call is running advances exactly once, with the next status ulid the server gave', async () => {
    const { api } = await renderCabin();
    const cabin = await api.cabin();
    const next = cabin.active!.next_status_ulid!;
    const advance = jest.spyOn(api, 'advanceStatus').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return cabin.active!.statuses.find((status) => status.ulid === next)!;
    });
    const button = screen.getByRole('button', { name: 'Prošao granicu' });

    await fireEvent.press(button);
    await fireEvent.press(button);

    await waitFor(() => expect(screen.getByText('Status updated to Prošao granicu')).toBeOnTheScreen());
    expect(advance).toHaveBeenCalledTimes(1);
    expect(advance).toHaveBeenCalledWith(cabin.active!.ulid, next);
  });

  it('marks the status at once and then sends the one position reading', async () => {
    const { api } = await renderCabin();
    const send = jest.spyOn(api, 'sendStatusLocation');
    const next = (await api.cabin()).active!.next_status_ulid!;

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.any(String), next, { lat: 44.8125, lng: 20.4012 }));
    expect(screen.getByText('Status updated to Prošao granicu')).toBeOnTheScreen();
  });

  it('a status that is not a standing one (in transit) keeps no point', async () => {
    const { api } = await renderCabin();
    const send = jest.spyOn(api, 'sendStatusLocation');

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(await loadFencePoint()).toBeNull();
  });

  it('keeps the sent position as the point of a standing status (unloading), for the tracking zone', async () => {
    const { api } = await renderCabin('on_the_road', (api) => markStatuses(api, 2));
    const send = jest.spyOn(api, 'sendStatusLocation');
    const next = (await api.cabin()).active!.next_status_ulid!;

    await fireEvent.press(screen.getByRole('button', { name: 'Istovar' }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith('tracking', expect.any(String)));
    expect(await loadFencePoint()).toEqual({ statusUlid: next, coords: { lat: 44.8125, lng: 20.4012 } });
  });

  it('keeps the point also when sending the position failed (the outbox sends it later)', async () => {
    const { api } = await renderCabin('on_the_road', (api) => markStatuses(api, 2));
    const send = jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));
    const next = (await api.cabin()).active!.next_status_ulid!;

    await fireEvent.press(screen.getByRole('button', { name: 'Istovar' }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith('tracking', expect.any(String)));
    expect(await loadFencePoint()).toEqual({ statusUlid: next, coords: { lat: 44.8125, lng: 20.4012 } });
    expect(await outboxItems()).toHaveLength(1);
  });

  it('refetches the cabin once the position is sent, so the status shows the place the server named', async () => {
    const { api, queryClient } = await renderCabin();
    const send = jest.spyOn(api, 'sendStatusLocation');
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(invalidate.mock.calls.filter(([filters]) => JSON.stringify(filters?.queryKey) === '["cabin"]').length).toBeGreaterThanOrEqual(2));
  });

  it('still advances when location permission is denied, and sends no position', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(denied as never);
    const { api } = await renderCabin();
    const advance = jest.spyOn(api, 'advanceStatus');
    const send = jest.spyOn(api, 'sendStatusLocation');

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Istovar' })).toBeOnTheScreen());
    expect(advance).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('a status movement report still waiting in the outbox goes out before the next status (TM-012)', async () => {
    const { api } = await renderCabin();
    const order = await keepStatusReport(api, 'advanceStatus');

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    await waitFor(() => expect(order).toEqual(['movement', 'advanceStatus']));
    expect(await outboxItems()).toEqual([]);
  });

  it('swallows a failing position upload: the status stays marked and no error is shown', async () => {
    const { api } = await renderCabin();
    const send = jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new ApiError('network'));

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Istovar' })).toBeOnTheScreen());
    expect(screen.queryByText('No connection. Try again.')).toBeNull();
  });

  it('logs a failing position upload as trip.status_location and shows nothing', async () => {
    const events: LogEvent[] = [];
    const removeSink = addSink({ write: (event) => void events.push(event) });
    const { api } = await renderCabin();
    const send = jest.spyOn(api, 'sendStatusLocation').mockRejectedValue(new TypeError('broken'));

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    await waitFor(() => expect(send).toHaveBeenCalled());
    await waitFor(() => expect(events.filter((e) => e.area === 'trip.status_location')).toMatchObject([{ severity: 'error', source: 'os', error: { type: 'TypeError', message: 'broken' } }]));
    removeSink();
  });

  it('shows "This status is already marked." and refreshes the cabin when the server says it was reached', async () => {
    const { api } = await renderCabin();
    // Another device marks the status first; this screen is stale.
    const stale = (await api.cabin()).active!;
    await api.advanceStatus(stale.ulid, stale.next_status_ulid!);

    await fireEvent.press(screen.getByRole('button', { name: 'Prošao granicu' }));

    expect(await screen.findByText('This status is already marked.')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Istovar' })).toBeOnTheScreen());
  });
});

describe('cabin: EU crossing', () => {
  it('offers "Entered the EU" outside the EU and records an entry', async () => {
    const { api } = await renderCabin();
    const record = jest.spyOn(api, 'recordBorderCrossing');

    await fireEvent.press(screen.getByRole('button', { name: 'Entered the EU' }));

    await waitFor(() => expect(record).toHaveBeenCalledWith('enter'));
    expect(await screen.findByRole('button', { name: 'Exited the EU' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Entered the EU' })).toBeNull();
    expect(screen.getByText('Entered the EU.')).toBeOnTheScreen();
  });

  it('two quick taps record one crossing', async () => {
    const { api } = await renderCabin();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const record = jest.spyOn(api, 'recordBorderCrossing').mockImplementationOnce(async (direction) => {
      await held;
      return MockApi.prototype.recordBorderCrossing.call(api, direction);
    });
    const button = screen.getByRole('button', { name: 'Entered the EU' });

    await fireEvent.press(button);
    await fireEvent.press(button);
    release();

    expect(await screen.findByRole('button', { name: 'Exited the EU' })).toBeOnTheScreen();
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('offers "Exited the EU" inside the EU and records an exit', async () => {
    const { api } = await renderCabin('schengen_tight');
    const record = jest.spyOn(api, 'recordBorderCrossing');

    await fireEvent.press(screen.getByRole('button', { name: 'Exited the EU' }));

    await waitFor(() => expect(record).toHaveBeenCalledWith('exit'));
    expect(await screen.findByRole('button', { name: 'Entered the EU' })).toBeOnTheScreen();
    expect(screen.getByText('Exited the EU.')).toBeOnTheScreen();
  });

  it('shows no EU button when the server allows neither', async () => {
    const { api, queryClient } = await renderCabin();
    queryClient.setQueryData(['cabin'], { ...(await api.cabin()), in_eu: false, can_enter_eu: false, can_exit_eu: false });

    await waitFor(() => expect(screen.queryByTestId('eu-crossing')).toBeNull());
  });

  it('inside the EU without can_exit_eu: no button; with it: "Exited the EU"', async () => {
    const { api, queryClient } = await renderCabin('schengen_tight');
    const cabin = await api.cabin();
    queryClient.setQueryData(['cabin'], { ...cabin, can_exit_eu: false });
    await waitFor(() => expect(screen.queryByTestId('eu-crossing')).toBeNull());

    queryClient.setQueryData(['cabin'], { ...cabin, can_exit_eu: true });
    expect(await screen.findByRole('button', { name: 'Exited the EU' })).toBeOnTheScreen();
  });
});

describe('cabin: no navigation, and the call', () => {
  it('has no navigation (removed 28.11.): the stops and their addresses are in the trip details', async () => {
    await renderCabin();

    expect(screen.queryByText('NAVIGATE')).toBeNull();
    expect(screen.queryByText('Beograd — Auto Delovi Srbija d.o.o.')).toBeNull();
    expect(screen.queryAllByTestId(/^navigate-/)).toHaveLength(0);
  });

  it('calls the dispatcher through tel:', async () => {
    await renderCabin();

    await fireEvent.press(screen.getByRole('button', { name: 'Call dispatcher' }));

    expect(Linking.openURL).toHaveBeenCalledWith('tel:+381111234567');
  });

  it('turns a failing dialer into an error toast', async () => {
    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no dialer'));
    await renderCabin();

    await fireEvent.press(screen.getByRole('button', { name: 'Call dispatcher' }));

    expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
  });
});

describe('cabin: pull to refresh', () => {
  it('pulling down refetches: a trip the owner completed on the web is gone (decided 28.11.)', async () => {
    const { api } = await renderCabin();
    // The owner closes the trip on the web: the server changes, the app does not know yet.
    await markStatuses(api);
    await api.completeTrip((await api.cabin()).active!.ulid, null);
    expect(screen.getByText('Beograd → München')).toBeOnTheScreen();

    await pullToRefresh();

    expect(await screen.findByText('No trips to drive.')).toBeOnTheScreen();
  });
});

describe('cabin: other scenarios', () => {
  it('no_trip: says there is no trip and offers the call; the planned trips are on their own tab', async () => {
    await renderCabin('no_trip');

    expect(screen.getByText('No trips to drive.')).toBeOnTheScreen();
    expect(screen.queryByText('Waiting for an answer: 1')).toBeNull();
    expect(screen.getByRole('button', { name: 'Call dispatcher' })).toBeOnTheScreen();
    expect(screen.queryByTestId('next-status')).toBeNull();
    expect(screen.queryByTestId('complete-trip')).toBeNull();
    expect(screen.queryByTestId('eu-crossing')).toBeNull();
  });

  it('no_company: only the empty message — no Planned link, no call', async () => {
    await renderCabin('no_company');

    expect(await screen.findByText('No trips to drive.')).toBeOnTheScreen();
    expect(screen.queryByTestId('planned-link')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Call dispatcher' })).toBeNull();
  });

  it('pause_running: the pause holds the trip (no next status, no completing, no EU button) until „End pause”', async () => {
    await renderCabin('pause_running');

    expect(await screen.findByTestId('pause-running')).toBeOnTheScreen();
    expect(screen.queryByTestId('next-status')).toBeNull();
    expect(screen.queryByTestId('complete-trip')).toBeNull();
    expect(screen.queryByText('You complete the trip after the last status.')).toBeNull();
    expect(screen.queryByTestId('eu-crossing')).toBeNull();
    expect(screen.getByText('Prošao granicu')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('end-pause'));

    expect(await screen.findByRole('button', { name: 'Prošao granicu' })).toBeOnTheScreen();
    // Its statuses are not all marked: the grey line stands where Complete trip would.
    expect(screen.getByText('You complete the trip after the last status.')).toBeOnTheScreen();
    expect(screen.queryByTestId('pause-running')).toBeNull();
  });

  it('schengen_tight: five statuses are reached, the next is „Istovar”', async () => {
    await renderCabin('schengen_tight');

    expect(screen.getAllByTestId(/^status-reached-/)).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Istovar' })).toBeOnTheScreen();
  });

  it('shows the translated error and a retry when the cabin cannot load', async () => {
    const { api, queryClient } = await renderTripRoutes('on_the_road', '/trip');
    jest.spyOn(api, 'cabin').mockRejectedValue(new ApiError('network'));
    queryClient.clear();
    await queryClient.invalidateQueries({ queryKey: ['cabin'] });

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
  });

  it('a trip without a truck shows Vozilo: Nema and the status timeline, no crash', async () => {
    setLocale('sr');
    await renderCabin('on_the_road', async (api) => {
      const cabin = api.cabin.bind(api);
      jest.spyOn(api, 'cabin').mockImplementation(async () => {
        const data = await cabin();
        return { ...data, active: { ...data.active!, vehicle: null, trailer: null } };
      });
    });

    expect(screen.getByText('Vozilo: Nema')).toBeOnTheScreen();
    expect(screen.getAllByTestId(/^status-reached-/)).toHaveLength(3);
  });

  it('is in Serbian when the locale is sr', async () => {
    setLocale('sr');
    await renderCabin();

    expect(screen.getByText('Vozilo: BG 1234-AB · Prikolica: BG 567-PR')).toBeOnTheScreen();
    expect(screen.getByText('Sledeći status')).toBeOnTheScreen();
    expect(screen.getByText('Turu završavate posle poslednjeg statusa.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Pozovi dispečera' })).toBeOnTheScreen();
    expect(screen.getByText('Detalji ture')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Ušao u EU' })).toBeOnTheScreen();
  });

  it('is in Serbian with every status marked: Završi turu and the CMR hint', async () => {
    setLocale('sr');
    await renderCabin('on_the_road', markStatuses);

    expect(screen.getByRole('button', { name: 'Završi turu' })).toBeOnTheScreen();
    expect(screen.getByText('Potpisani CMR prilažeš pri završetku.')).toBeOnTheScreen();
  });
});
