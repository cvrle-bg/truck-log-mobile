import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { setLocale } from '@/i18n/t';
import { headerTitles } from '@/test/renderWithProviders';
import { plannedBadge, renderPlannedRoutes } from '@/test/renderPlannedRoutes';

/** A promise held open until `release()`, so a second tap can arrive while the first call is still running. */
function gate(): { wait: Promise<void>; release: () => void } {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

const NOVI_SAD = '01KNSBC01'.padEnd(26, '0');
const SUBOTICA = '01KSUBP01'.padEnd(26, '0');
const NIS = '01KNISS01'.padEnd(26, '0');

describe('planned trips list', () => {
  it.each(['on_the_road', 'pause_running', 'schengen_tight'] as const)('%s: three planned trips, one waiting for an answer, and the way back to the drive', async (scenario) => {
    await renderPlannedRoutes(scenario);

    expect(await screen.findByText('Novi Sad → Beč')).toBeOnTheScreen();
    expect(headerTitles()).toContain('Planned trips');
    expect(screen.getByText('TR-2026-0151 · BG 1234-AB')).toBeOnTheScreen();
    expect(screen.getByText('Subotica → Budimpešta')).toBeOnTheScreen();
    expect(screen.getByText('Niš → Sofija')).toBeOnTheScreen();
    expect(screen.getByText('5931087 · TR-2026-0157 · BG 9876-CD')).toBeOnTheScreen();
    expect(screen.getAllByText('Accepted')).toHaveLength(2);
    expect(screen.getAllByText('Awaiting your answer')).toHaveLength(1);
    expect(within(screen.getByTestId('back-to-drive')).getByText('Beograd → München')).toBeOnTheScreen();
  });

  it('no_trip: two trips and no way back to the drive', async () => {
    await renderPlannedRoutes('no_trip');

    expect(await screen.findByText('Novi Sad → Beč')).toBeOnTheScreen();
    expect(screen.getByText('Subotica → Budimpešta')).toBeOnTheScreen();
    expect(screen.queryByText('Niš → Sofija')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('back-to-drive')).not.toBeOnTheScreen();
  });

  it('no_company: says there is nothing to drive', async () => {
    await renderPlannedRoutes('no_company');

    expect(await screen.findByTestId('planned-empty')).toHaveTextContent('No trips to drive.');
    expect(screen.queryByTestId('back-to-drive')).not.toBeOnTheScreen();
  });

  it('a trip without a truck renders, its subtitle ends with · Nema', async () => {
    setLocale('sr');
    await renderPlannedRoutes('on_the_road', '/planned', (api) => {
      const list = api.plannedTrips.bind(api);
      jest.spyOn(api, 'plannedTrips').mockImplementation(async () => (await list()).map((trip, i) => (i === 0 ? { ...trip, vehicle: null } : trip)));
    });

    expect(await screen.findByText('TR-2026-0151 · Nema')).toBeOnTheScreen();
  });

  it('Back to the drive switches to the Trip tab', async () => {
    const { getPathname } = await renderPlannedRoutes('on_the_road');

    await fireEvent.press(await screen.findByTestId('back-to-drive'));

    await waitFor(() => expect(getPathname()).toBe('/trip'));
  });

  it('opens a trip from its row', async () => {
    const { getPathname } = await renderPlannedRoutes('on_the_road');

    await fireEvent.press(await screen.findByTestId(`planned-${NOVI_SAD}`));

    await waitFor(() => expect(getPathname()).toBe(`/planned/${NOVI_SAD}`));
  });

  it('shows the translated error with a retry when the list cannot load', async () => {
    await renderPlannedRoutes('on_the_road', '/planned', (api) => {
      jest.spyOn(api, 'plannedTrips').mockRejectedValueOnce(new ApiError('network'));
    });

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByText('Novi Sad → Beč')).toBeOnTheScreen();
  });

  it('writes the list in Serbian', async () => {
    setLocale('sr');
    await renderPlannedRoutes('on_the_road');

    expect(await screen.findByText('Čeka vaš odgovor')).toBeOnTheScreen();
    expect(screen.getAllByText('Prihvaćeno')).toHaveLength(2);
    expect(screen.getByText('Nazad na vožnju')).toBeOnTheScreen();
  });
});

describe('planned trip detail', () => {
  it('shows the stops with appointments in the stop zones, and the cargo', async () => {
    await renderPlannedRoutes('on_the_road', `/planned/${NOVI_SAD}`);

    expect(await screen.findByText('Novi Sad — Hemofarm a.d.')).toBeOnTheScreen();
    expect(screen.getByText(/Pickup · Industrijska zona bb/)).toBeOnTheScreen();
    expect(screen.getByText('Beč — Wiener Logistik GmbH')).toBeOnTheScreen();
    expect(screen.getByText(/Dropoff · Donau-City-Straße 7/)).toBeOnTheScreen();
    expect(screen.getAllByText(/Appointment: \d{1,2} \w{3}, \d{2}:\d{2}/)).toHaveLength(2);
    expect(screen.getByText(/Appointment: .*, 14:00/)).toBeOnTheScreen();
    expect(screen.getByText(/Appointment: .*, 10:00/)).toBeOnTheScreen();
    expect(screen.getByText('Farmaceutski proizvodi')).toBeOnTheScreen();
    expect(screen.getByText('18 × Euro palete')).toBeOnTheScreen();
    expect(screen.getByText('9,600 kg')).toBeOnTheScreen();
    expect(screen.getByText('Horgoš – Röszke')).toBeOnTheScreen();
    expect(screen.getByText('Temperatura u prikolici 15–25 °C.')).toBeOnTheScreen();
    expect(screen.getByTestId('planned-plates')).toHaveTextContent('Vehicle: BG 1234-AB · Trailer: BG 567-PR');
  });

  it('a trip with an order number shows it and our number, and the order number in the title', async () => {
    await renderPlannedRoutes('on_the_road', `/planned/${NIS}`);

    expect(await screen.findByText('5931087')).toBeOnTheScreen();
    expect(screen.getByText('TR-2026-0157')).toBeOnTheScreen();
    expect(headerTitles()).toContain('5931087');
  });

  it('a trip without an order number shows our number alone, also in the title', async () => {
    await renderPlannedRoutes('no_trip', `/planned/${NOVI_SAD}`);

    expect(await screen.findByText('TR-2026-0151')).toBeOnTheScreen();
    expect(screen.queryByTestId('trip-client-reference')).not.toBeOnTheScreen();
    expect(headerTitles()).toContain('TR-2026-0151');
  });

  it('a trip without a truck shows the details with Vozilo: Nema', async () => {
    setLocale('sr');
    await renderPlannedRoutes('on_the_road', `/planned/${NOVI_SAD}`, (api) => {
      const trip = api.trip.bind(api);
      jest.spyOn(api, 'trip').mockImplementation(async (ulid) => ({ ...(await trip(ulid)), vehicle: null, trailer: null }));
    });

    expect(await screen.findByTestId('planned-plates')).toHaveTextContent('Vozilo: Nema');
  });

  it('offers Accept and Decline for a trip waiting for an answer, and no Start', async () => {
    await renderPlannedRoutes('on_the_road', `/planned/${NOVI_SAD}`);

    expect(await screen.findByTestId('accept-trip')).toBeOnTheScreen();
    expect(screen.getByTestId('decline-trip')).toBeOnTheScreen();
    expect(screen.queryByTestId('start-trip')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('planned-accepted')).not.toBeOnTheScreen();
  });

  it('shows Back to the drive while a trip is on the road', async () => {
    await renderPlannedRoutes('on_the_road', `/planned/${NOVI_SAD}`);

    expect(await screen.findByTestId('accept-trip')).toBeOnTheScreen();
    expect(within(screen.getByTestId('back-to-drive')).getByText('Beograd → München')).toBeOnTheScreen();
  });

  it('hides Back to the drive when no trip is on the road', async () => {
    await renderPlannedRoutes('no_trip', `/planned/${NOVI_SAD}`);

    expect(await screen.findByTestId('accept-trip')).toBeOnTheScreen();
    expect(screen.queryByTestId('back-to-drive')).not.toBeOnTheScreen();
  });

  it('Accept calls the server once even when tapped twice, thanks the driver and drops the badge', async () => {
    const { api } = await renderPlannedRoutes('no_trip', `/planned/${NOVI_SAD}`);
    const held = gate();
    const accept = jest.spyOn(api, 'acceptTrip').mockImplementationOnce(async (ulid) => {
      await held.wait;
      await MockApi.prototype.acceptTrip.call(api, ulid);
    });
    await waitFor(() => expect(plannedBadge()).toBe('1'));

    const button = await screen.findByTestId('accept-trip');
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(accept).toHaveBeenCalledTimes(1);
    held.release();

    expect(await screen.findByText('Trip accepted.')).toBeOnTheScreen();
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept).toHaveBeenCalledWith(NOVI_SAD);
    await waitFor(() => expect(plannedBadge()).toBeUndefined());
    expect(await screen.findByTestId('start-trip')).toBeOnTheScreen();
    expect(screen.queryByTestId('accept-trip')).not.toBeOnTheScreen();
  });

  it('shows the translated error when accepting fails', async () => {
    const { api } = await renderPlannedRoutes('no_trip', `/planned/${NOVI_SAD}`);
    jest.spyOn(api, 'acceptTrip').mockRejectedValueOnce(new ApiError('trip.not_planned'));

    await fireEvent.press(await screen.findByTestId('accept-trip'));

    expect(await screen.findByText('Trip is not planned anymore.')).toBeOnTheScreen();
    expect(screen.getByTestId('accept-trip')).toBeOnTheScreen();
  });

  it('shows Start for an accepted trip the server lets start, and starting jumps to the cabin', async () => {
    const { api, getPathname } = await renderPlannedRoutes('no_trip', `/planned/${SUBOTICA}`);
    const held = gate();
    const start = jest.spyOn(api, 'startTrip').mockImplementationOnce(async (ulid) => {
      await held.wait;
      await MockApi.prototype.startTrip.call(api, ulid);
    });
    expect(await screen.findByTestId('planned-accepted')).toBeOnTheScreen();
    expect(screen.queryByTestId('start-block')).not.toBeOnTheScreen();

    const button = await screen.findByTestId('start-trip');
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(start).toHaveBeenCalledTimes(1);
    held.release();

    await waitFor(() => expect(getPathname()).toBe('/trip'));
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(SUBOTICA);
    expect((await screen.findAllByText('Subotica → Budimpešta')).length).toBeGreaterThan(0);
    // A trip just started has every status ahead: the first is the next one, and completing waits for the last.
    expect(await screen.findByRole('button', { name: 'Utovar' })).toBeOnTheScreen();
    expect(screen.queryByTestId('complete-trip')).toBeNull();
    await waitFor(() => expect(plannedBadge()).toBe('1'));
  });

  it('Start says so, and refreshes every cached trip (their start blocks change)', async () => {
    const { getPathname, queryClient } = await renderPlannedRoutes('no_trip', `/planned/${SUBOTICA}`);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await fireEvent.press(await screen.findByTestId('start-trip'));

    await waitFor(() => expect(getPathname()).toBe('/trip'));
    expect(await screen.findByText('Trip started.')).toBeOnTheScreen();
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['trip'] }));
  });

  it('after Start the Planned list no longer holds the trip', async () => {
    const { getPathname } = await renderPlannedRoutes('no_trip', `/planned/${SUBOTICA}`);
    await fireEvent.press(await screen.findByTestId('start-trip'));
    await waitFor(() => expect(getPathname()).toBe('/trip'));

    // The driver goes back through the Planned tab: the cabin has no Planned row.
    await act(async () => {
      router.navigate('/planned');
    });

    await waitFor(() => expect(getPathname()).toBe('/planned'));
    expect(await screen.findByTestId(`planned-${NOVI_SAD}`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`planned-${SUBOTICA}`)).not.toBeOnTheScreen();
  });

  it('shows why a trip cannot start, in place of the button, while another trip is on the road (the web’s hint)', async () => {
    const { api } = await renderPlannedRoutes('on_the_road', `/planned/${SUBOTICA}`);
    const start = jest.spyOn(api, 'startTrip');

    expect(await screen.findByTestId('start-block')).toHaveTextContent('You can start it once the current trip is completed.');
    expect(screen.queryByTestId('start-trip')).not.toBeOnTheScreen();
    expect(start).not.toHaveBeenCalled();
  });

  it('shows the plate when the trip is on a truck the driver is not behind', async () => {
    await renderPlannedRoutes('on_the_road', `/planned/${NIS}`);

    expect(await screen.findByTestId('start-block')).toHaveTextContent('This trip is on truck BG 9876-CD, which you are not driving right now. Ask your carrier.');
    expect(screen.queryByTestId('start-trip')).not.toBeOnTheScreen();
  });

  it('writes the start block in Serbian', async () => {
    setLocale('sr');
    await renderPlannedRoutes('on_the_road', `/planned/${NIS}`);

    expect(await screen.findByTestId('start-block')).toHaveTextContent('Ova tura je na kamionu BG 9876-CD, za kojim trenutno niste. Javite se prevozniku.');
  });

  it('shows the generic text, not a crash, for a start block code this app does not know', async () => {
    await renderPlannedRoutes('on_the_road', `/planned/${SUBOTICA}`, (api) => {
      const trip = api.trip.bind(api);
      jest.spyOn(api, 'trip').mockImplementation(async (ulid) => ({
        ...(await trip(ulid)),
        start_block: { code: 'trip.vehicle_in_service' as never, params: { plate: 'BG 1234-AB' } },
      }));
    });

    expect(await screen.findByTestId('start-block')).toHaveTextContent('Something went wrong. Try again.');
    expect(screen.queryByTestId('start-trip')).not.toBeOnTheScreen();
  });

  it('a link with an id that is not a trip id shows the error and never calls the server', async () => {
    let trip: jest.SpyInstance | undefined;
    await renderPlannedRoutes('no_trip', '/planned/..%2Fcompany%2Fleave', (api) => {
      trip = jest.spyOn(api, 'trip');
    });

    expect(await screen.findByTestId('planned-trip-invalid')).toHaveTextContent('Something went wrong. Try again.');
    expect(trip).not.toHaveBeenCalled();
  });

  it('shows the translated error when starting fails and stays on the trip', async () => {
    const { api, getPathname } = await renderPlannedRoutes('no_trip', `/planned/${SUBOTICA}`);
    jest.spyOn(api, 'startTrip').mockRejectedValueOnce(new ApiError('trip.truck_busy'));

    await fireEvent.press(await screen.findByTestId('start-trip'));

    expect(await screen.findByText('This truck is on another trip right now.')).toBeOnTheScreen();
    expect(getPathname()).toBe(`/planned/${SUBOTICA}`);
    expect(screen.getByTestId('start-trip')).toBeOnTheScreen();
  });

  it('shows a translated error with a retry when the trip cannot load', async () => {
    await renderPlannedRoutes('no_trip', '/planned', (api) => {
      jest.spyOn(api, 'trip').mockRejectedValueOnce(new ApiError('network'));
    });

    await fireEvent.press(await screen.findByTestId(`planned-${NOVI_SAD}`));

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('accept-trip')).toBeOnTheScreen();
  });
});

describe('decline sheet', () => {
  async function openSheet(scenario: 'no_trip' | 'on_the_road' = 'no_trip') {
    const rendered = await renderPlannedRoutes(scenario, '/planned');
    await fireEvent.press(await screen.findByTestId(`planned-${NOVI_SAD}`));
    await fireEvent.press(await screen.findByTestId('decline-trip'));
    await screen.findByTestId('reject-reason');
    return rendered;
  }

  it('opens from Decline and names the trip', async () => {
    const { getPathname } = await openSheet();

    expect(getPathname()).toBe('/planned/reject');
    expect(screen.getByText('Decline this trip?')).toBeOnTheScreen();
    expect(await screen.findByText('TR-2026-0151 · Novi Sad → Beč')).toBeOnTheScreen();
  });

  it('names a trip with an order number by that number first', async () => {
    await renderPlannedRoutes('on_the_road', `/planned/reject?trip=${NIS}`);

    expect(await screen.findByText('5931087 · TR-2026-0157 · Niš → Sofija')).toBeOnTheScreen();
  });

  it('keeps Send disabled under 3 characters and enables it at 3', async () => {
    await openSheet();
    const send = screen.getByTestId('send-reject');
    expect(send).toBeDisabled();

    await fireEvent.changeText(screen.getByTestId('reject-reason'), 'ok ');
    expect(screen.getByTestId('send-reject')).toBeDisabled();

    await fireEvent.changeText(screen.getByTestId('reject-reason'), 'kvar');
    expect(screen.getByTestId('send-reject')).toBeEnabled();
    await fireEvent.changeText(screen.getByTestId('reject-reason'), 'abc');
    expect(screen.getByTestId('send-reject')).toBeEnabled();
  });

  it('sends the reason, tells the owner was told, returns to the list without the trip and drops the badge', async () => {
    const { api, getPathname } = await openSheet();
    const held = gate();
    const reject = jest.spyOn(api, 'rejectTrip').mockImplementationOnce(async (ulid, reason) => {
      await held.wait;
      await MockApi.prototype.rejectTrip.call(api, ulid, reason);
    });
    await waitFor(() => expect(plannedBadge()).toBe('1'));

    await fireEvent.changeText(screen.getByTestId('reject-reason'), '  Truck is in the service.  ');
    const send = screen.getByTestId('send-reject');
    await fireEvent.press(send);
    await fireEvent.press(send);
    expect(reject).toHaveBeenCalledTimes(1);
    held.release();

    expect(await screen.findByText('Trip declined. The owner has been told.')).toBeOnTheScreen();
    expect(reject).toHaveBeenCalledTimes(1);
    expect(reject).toHaveBeenCalledWith(NOVI_SAD, 'Truck is in the service.');
    await waitFor(() => expect(getPathname()).toBe('/planned'));
    expect(await screen.findByText('Subotica → Budimpešta')).toBeOnTheScreen();
    expect(screen.queryByText('Novi Sad → Beč')).not.toBeOnTheScreen();
    await waitFor(() => expect(plannedBadge()).toBeUndefined());
  });

  it('shows the server error in the sheet, translated, and keeps the sheet open', async () => {
    const { api, getPathname } = await openSheet();
    jest.spyOn(api, 'rejectTrip').mockRejectedValueOnce(new ApiError('validation.reason_length'));

    await fireEvent.changeText(screen.getByTestId('reject-reason'), 'abc');
    await fireEvent.press(screen.getByTestId('send-reject'));

    expect(await screen.findByTestId('reject-error')).toHaveTextContent('The reason must be between 3 and 500 characters.');
    expect(screen.getAllByText('The reason must be between 3 and 500 characters.')).toHaveLength(1);
    expect(getPathname()).toBe('/planned/reject');
    expect(screen.getByTestId('send-reject')).toBeEnabled();
  });

  it('shows the error in Serbian', async () => {
    setLocale('sr');
    const { api } = await openSheet();
    jest.spyOn(api, 'rejectTrip').mockRejectedValueOnce(new ApiError('trip.not_planned'));

    await fireEvent.changeText(screen.getByTestId('reject-reason'), 'abc');
    await fireEvent.press(screen.getByTestId('send-reject'));

    expect(await screen.findByTestId('reject-error')).toHaveTextContent('Tura više nije planirana.');
  });

  it('a link with a forged trip id never posts: Send stays off', async () => {
    let reject: jest.SpyInstance | undefined;
    await renderPlannedRoutes('no_trip', `/planned/reject?trip=${encodeURIComponent('../company/leave?x=')}`, (api) => {
      reject = jest.spyOn(api, 'rejectTrip');
    });

    await fireEvent.changeText(await screen.findByTestId('reject-reason'), 'Truck is in the service.');
    expect(screen.getByTestId('send-reject')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('send-reject'));
    expect(reject).not.toHaveBeenCalled();
  });

  it('Send stays off for a trip that was already accepted', async () => {
    await renderPlannedRoutes('no_trip', `/planned/reject?trip=${SUBOTICA}`);

    expect(await screen.findByText('TR-2026-0153 · Subotica → Budimpešta')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('reject-reason'), 'Truck is in the service.');
    expect(screen.getByTestId('send-reject')).toBeDisabled();
  });

  it('declining refreshes the trip itself too (a detail opened later does not offer Accept again)', async () => {
    const { queryClient } = await openSheet();
    await fireEvent.changeText(screen.getByTestId('reject-reason'), 'Truck is in the service.');
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await fireEvent.press(screen.getByTestId('send-reject'));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['trip', NOVI_SAD] }));
  });

  it('the X reads „Zatvori” in Serbian and there is no Cancel button', async () => {
    setLocale('sr');
    await openSheet();

    expect(screen.getByLabelText('Zatvori')).toBe(screen.getByTestId('close-reject'));
    expect(screen.queryByTestId('cancel-reject')).toBeNull();
    expect(screen.queryByText('Otkaži')).toBeNull();
  });

  it('the X closes the sheet without calling the server, and there is no Cancel button', async () => {
    const { api, getPathname } = await openSheet();
    const reject = jest.spyOn(api, 'rejectTrip');

    expect(screen.queryByTestId('cancel-reject')).toBeNull();
    expect(screen.queryByText('Cancel')).toBeNull();
    await fireEvent.press(screen.getByTestId('close-reject'));

    await waitFor(() => expect(getPathname()).toBe(`/planned/${NOVI_SAD}`));
    expect(reject).not.toHaveBeenCalled();
  });
});
