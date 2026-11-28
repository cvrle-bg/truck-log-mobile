import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { renderTripRoutes } from '@/test/renderTripRoutes';
import { headerTitles } from '@/test/renderWithProviders';
import { setLocale } from '@/i18n/t';

describe('trip details screen', () => {
  it('shows the goods, the customs and the instructions of the active trip', async () => {
    await renderTripRoutes('on_the_road', '/trip/details');

    expect(await screen.findByText('Auto delovi na paletama')).toBeOnTheScreen();
    expect(headerTitles()).toContain('Trip details');
    expect(screen.getByText('24 × EUR palete')).toBeOnTheScreen();
    expect(screen.getByText('18,400 kg')).toBeOnTheScreen();
    expect(screen.getByText('76 m³')).toBeOnTheScreen();
    expect(screen.getByText('Carinska ispostava Beograd – terminal Ostružnica')).toBeOnTheScreen();
    expect(screen.getByText('Zollamt München')).toBeOnTheScreen();
    expect(screen.getByText('Batrovci – Bajakovo')).toBeOnTheScreen();
    expect(screen.getByText('Javiti se na rampu 4. Obavezni prsluk i cipele.')).toBeOnTheScreen();
  });

  it('lists the stops in order: place and company, type and address, the appointment; nothing opens from them', async () => {
    const { api } = await renderTripRoutes('on_the_road', '/trip/details');
    const [pickup, dropoff] = (await api.cabin()).active!.stops;

    expect(await screen.findByText('STOPS')).toBeOnTheScreen();
    expect(within(screen.getByTestId(`stop-${pickup.ulid}`)).getByText('Beograd — Auto Delovi Srbija d.o.o.')).toBeOnTheScreen();
    expect(within(screen.getByTestId(`stop-${pickup.ulid}`)).getByText(/^Pickup · Autoput za Zagreb 22\sAppointment: /)).toBeOnTheScreen();
    expect(within(screen.getByTestId(`stop-${dropoff.ulid}`)).getByText('München — Bayerische Motoren Teile GmbH')).toBeOnTheScreen();
    expect(within(screen.getByTestId(`stop-${dropoff.ulid}`)).getByText(/^Dropoff · Lilienthalallee 40\sAppointment: /)).toBeOnTheScreen();
    // No maps for now (28.11.): a stop is information, not a button.
    expect(screen.queryByText('›')).toBeNull();
  });

  it('opens from the cabin\'s Trip details row', async () => {
    const { getPathname } = await renderTripRoutes('on_the_road', '/trip');

    await fireEvent.press(await screen.findByTestId('trip-details'));

    await waitFor(() => expect(getPathname()).toBe('/trip/details'));
    expect(await screen.findByText('Auto delovi na paletama')).toBeOnTheScreen();
  });

  it('writes numbers the Serbian way in Serbian', async () => {
    setLocale('sr');
    await renderTripRoutes('on_the_road', '/trip/details');

    expect(await screen.findByText('18.400 kg')).toBeOnTheScreen();
    expect(screen.getByText('TERET')).toBeOnTheScreen();
    expect(screen.getByText('CARINA')).toBeOnTheScreen();
    expect(screen.getByText('Izvozna carina')).toBeOnTheScreen();
  });

  it('says there is no trip when none is active', async () => {
    await renderTripRoutes('no_trip', '/trip/details');

    expect(await screen.findByText('No trips to drive.')).toBeOnTheScreen();
  });
});
