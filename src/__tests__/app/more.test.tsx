import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { getLocales } from 'expo-localization';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { Alert, Linking, type AlertButton } from 'react-native';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { loadLanguageChoice } from '@/i18n/languagePreference';
import { setLocale } from '@/i18n/t';
import { headerTitles } from '@/test/renderWithProviders';
import { pullToRefresh } from '@/test/pullToRefresh';
import { renderMoreRoutes } from '@/test/renderMoreRoutes';


const scenarioHolder = globalThis as unknown as { __scenarioMock: MockApi | null };
jest.mock('@/api', () => {
  const actual = jest.requireActual('@/api');
  return Object.defineProperty({ ...actual }, 'mock', { enumerable: true, get: () => (globalThis as unknown as { __scenarioMock: unknown }).__scenarioMock });
});

const REQUEST_1 = '01KRQST01'.padEnd(26, '0');
const REQUEST_2 = '01KRQST02'.padEnd(26, '0');
const NTFC_TRIP_ASSIGNED = '01KNTFC01'.padEnd(26, '0');
const NTFC_STATUS_CHECK = '01KNTFC02'.padEnd(26, '0');
const NTFC_VEHICLE = '01KNTFC03'.padEnd(26, '0');
const NTFC_REQUEST = '01KNTFC04'.padEnd(26, '0');
const NTFC_CANCELLED = '01KNTFC05'.padEnd(26, '0');
const NOVI_SAD = '01KNSBC01'.padEnd(26, '0');
const SLOW = { timeout: 4000 };

/** Opens a More screen from the list and waits for it. */
async function openFromMore(rowTestId: string, path: string, getPathname: () => string) {
  await fireEvent.press(await screen.findByTestId(rowTestId));
  await waitFor(() => expect(getPathname()).toBe(path));
}

/** Presses a button of the last `Alert.alert` call, the way a tap in the system dialog would. */
async function pressAlertButton(alert: jest.SpyInstance, label: string) {
  const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
  const button = buttons.find((candidate) => candidate.text === label);
  await act(async () => {
    button?.onPress?.();
  });
}

beforeEach(async () => {
  scenarioHolder.__scenarioMock = null;
  await AsyncStorage.clear();
});

describe('More list', () => {
  it('on_the_road: every row, the request count and the unread count', async () => {
    await renderMoreRoutes('on_the_road');

    await waitFor(() => expect(headerTitles()).toContain('More'));
    expect(await screen.findByText('Company')).toBeOnTheScreen();
    for (const title of ['Vehicles', 'My requests', 'Notifications', 'Settings', 'Log out']) {
      expect(screen.getByText(title)).toBeOnTheScreen();
    }
    await waitFor(() => expect(within(screen.getByTestId('more-requests')).getByText('1')).toBeOnTheScreen());
    expect(within(screen.getByTestId('more-notifications')).getByText('2')).toBeOnTheScreen();
  });

  it('no_company: two requests', async () => {
    await renderMoreRoutes('no_company');

    await waitFor(() => expect(within(screen.getByTestId('more-requests')).getByText('2')).toBeOnTheScreen());
  });

  it('shows no counts when there is nothing waiting', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'companyRequests').mockResolvedValue([]);
    jest.spyOn(api, 'notifications').mockResolvedValue([]);
    await renderMoreRoutes('on_the_road', '/more', api);

    await screen.findByText('Company');
    await waitFor(() => expect(api.companyRequests).toHaveBeenCalled());
    expect(within(screen.getByTestId('more-requests')).queryByText('0')).toBeNull();
    expect(within(screen.getByTestId('more-notifications')).queryByText('0')).toBeNull();
  });

  it.each([
    ['more-company', '/more/company'],
    ['more-vehicles', '/more/vehicles'],
    ['more-requests', '/more/requests'],
    ['more-notifications', '/more/notifications'],
    ['more-settings', '/more/settings'],
  ])('%s opens %s', async (rowTestId, path) => {
    const { getPathname } = await renderMoreRoutes('on_the_road');

    await openFromMore(rowTestId, path, getPathname);
  });

  it('is written in Serbian', async () => {
    setLocale('sr');
    await renderMoreRoutes('on_the_road');

    expect(await screen.findByText('Firma')).toBeOnTheScreen();
    expect(screen.getByText('Moji zahtevi')).toBeOnTheScreen();
    expect(screen.getByText('Odjavi se')).toBeOnTheScreen();
  });
});

describe('Log out', () => {
  it('calls the api once, clears the cache and lands on login', async () => {
    const { api, queryClient, getPathname } = await renderMoreRoutes('on_the_road');
    const logout = jest.spyOn(api, 'logout');
    await screen.findByText('Company');
    await waitFor(() => expect(queryClient.getQueryData(['cabin'])).toBeDefined());

    await fireEvent.press(screen.getByTestId('more-logout'));

    await waitFor(() => expect(getPathname()).toBe('/login'));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(['cabin'])).toBeUndefined();
    expect(queryClient.getQueryData(['me'])).toBeNull();
    expect(await screen.findByTestId('login-email')).toBeOnTheScreen();
  });

  it('signs out on the phone even when the call fails (the phone forgets the driver either way)', async () => {
    const { api, queryClient, getPathname } = await renderMoreRoutes('on_the_road');
    jest.spyOn(api, 'logout').mockRejectedValueOnce(new ApiError('network'));
    await screen.findByText('Company');

    await fireEvent.press(screen.getByTestId('more-logout'));

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    await waitFor(() => expect(getPathname()).toBe('/login'));
    expect(queryClient.getQueryData(['me'])).toBeNull();
  });

  it('a double tap logs out once', async () => {
    const { api } = await renderMoreRoutes('on_the_road');
    let release = () => {};
    const logout = jest.spyOn(api, 'logout').mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    await screen.findByText('Company');

    await fireEvent.press(screen.getByTestId('more-logout'));
    await fireEvent.press(screen.getByTestId('more-logout'));
    release();

    await screen.findByTestId('login-email');
    expect(logout).toHaveBeenCalledTimes(1);
  });
});

describe('Company', () => {
  it.each(['on_the_road', 'no_trip', 'pause_running', 'schengen_tight'] as const)('%s: name, phone and address', async (scenario) => {
    const { getPathname } = await renderMoreRoutes(scenario);
    await openFromMore('more-company', '/more/company', getPathname);

    expect(await screen.findByText('Petrović Transport d.o.o.')).toBeOnTheScreen();
    expect(screen.getByText('+381 11 123 4567')).toBeOnTheScreen();
    expect(screen.getByText('Bulevar Oslobođenja 120, Beograd, Srbija')).toBeOnTheScreen();
  });

  it('tapping the phone opens the dialer with the number', async () => {
    const { getPathname } = await renderMoreRoutes('on_the_road');
    await openFromMore('more-company', '/more/company', getPathname);

    await fireEvent.press(await screen.findByTestId('company-phone'));

    expect(Linking.openURL).toHaveBeenCalledWith('tel:+381111234567');
  });

  it('a phone that cannot dial shows the error instead of failing silently', async () => {
    const { getPathname } = await renderMoreRoutes('on_the_road');
    await openFromMore('more-company', '/more/company', getPathname);
    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no dialer'));

    await fireEvent.press(await screen.findByTestId('company-phone'));

    expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
  });

  it('no_company: says there is none', async () => {
    const { getPathname } = await renderMoreRoutes('no_company');
    await openFromMore('more-company', '/more/company', getPathname);

    expect(await screen.findByText('You are not in a company.')).toBeOnTheScreen();
    expect(screen.queryByTestId('company-phone')).toBeNull();
  });

  it('shows the translated error with a retry', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'company').mockRejectedValueOnce(new ApiError('network'));
    const { getPathname } = await renderMoreRoutes('on_the_road', '/more', api);
    await openFromMore('more-company', '/more/company', getPathname);

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByText('Petrović Transport d.o.o.')).toBeOnTheScreen();
  });
});

describe('Vehicles', () => {
  it('on_the_road: truck and trailer with names and plates', async () => {
    const { getPathname } = await renderMoreRoutes('on_the_road');
    await openFromMore('more-vehicles', '/more/vehicles', getPathname);

    const truck = await screen.findByTestId('vehicle-truck');
    expect(within(truck).getByText('MAN TGX 18.510')).toBeOnTheScreen();
    expect(within(truck).getByText('BG 1234-AB')).toBeOnTheScreen();
    const trailer = screen.getByTestId('vehicle-trailer');
    expect(within(trailer).getByText('Schmitz Cargobull')).toBeOnTheScreen();
    expect(within(trailer).getByText('BG 567-PR')).toBeOnTheScreen();
  });

  it('no_company: nothing assigned', async () => {
    const { getPathname } = await renderMoreRoutes('no_company');
    await openFromMore('more-vehicles', '/more/vehicles', getPathname);

    expect(await within(await screen.findByTestId('vehicle-truck')).findByText('None')).toBeOnTheScreen();
    expect(within(screen.getByTestId('vehicle-trailer')).getByText('None')).toBeOnTheScreen();
  });

  it('shows the translated error', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'myVehicles').mockRejectedValueOnce(new ApiError('unknown'));
    const { getPathname } = await renderMoreRoutes('on_the_road', '/more', api);
    await openFromMore('more-vehicles', '/more/vehicles', getPathname);

    expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
  });
});

describe('Requests', () => {
  async function openRequests(scenario: Parameters<typeof renderMoreRoutes>[0], api?: MockApi) {
    const view = await renderMoreRoutes(scenario, '/more', api);
    await openFromMore('more-requests', '/more/requests', view.getPathname);
    return view;
  }

  it('on_the_road: lists the request and offers Leave company', async () => {
    await openRequests('on_the_road');

    const request = await screen.findByTestId(`request-${REQUEST_1}`);
    expect(within(request).getByText('Jovanović Logistika d.o.o.')).toBeOnTheScreen();
    expect(within(request).getByText('Novi Sad, Srbija')).toBeOnTheScreen();
    expect(await screen.findByTestId('leave-company')).toBeOnTheScreen();
    expect(screen.getByText('You currently drive for Petrović Transport d.o.o..')).toBeOnTheScreen();
  });

  it('no_company: two requests, no Leave company', async () => {
    await openRequests('no_company');

    expect(await screen.findByTestId(`request-${REQUEST_1}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`request-${REQUEST_2}`)).toBeOnTheScreen();
    expect(screen.queryByTestId('leave-company')).toBeNull();
  });

  it('says when nothing is waiting', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'companyRequests').mockResolvedValue([]);
    await openRequests('on_the_road', api);

    expect(await screen.findByText('No incoming requests.')).toBeOnTheScreen();
  });

  it('Accept asks first; Cancel does not call the api, confirming calls it once', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { api } = await openRequests('no_company');
    const accept = jest.spyOn(api, 'acceptRequest');

    await fireEvent.press(await screen.findByTestId(`accept-${REQUEST_1}`));
    expect(alert).toHaveBeenCalledWith('Join Jovanović Logistika d.o.o. as a driver?', undefined, expect.any(Array));
    await pressAlertButton(alert, 'Cancel');
    expect(accept).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId(`accept-${REQUEST_1}`));
    await pressAlertButton(alert, 'Accept');

    await waitFor(() => expect(accept).toHaveBeenCalledTimes(1));
    expect(accept).toHaveBeenCalledWith(REQUEST_1);
    expect(await screen.findByText('Request accepted.')).toBeOnTheScreen();
  });

  it('no_company: accepting fills Company', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { api, queryClient } = await openRequests('no_company');

    await fireEvent.press(await screen.findByTestId(`accept-${REQUEST_1}`));
    await pressAlertButton(alert, 'Accept');

    await waitFor(() => expect(screen.queryByTestId(`request-${REQUEST_1}`)).toBeNull());
    expect(await api.company()).toMatchObject({ name: 'Jovanović Logistika d.o.o.' });
    expect(await screen.findByTestId('leave-company')).toBeOnTheScreen();
    await act(async () => {
      router.navigate('/more/company');
    });
    expect(await screen.findByText('Futoška 45, Novi Sad, Srbija')).toBeOnTheScreen();
    expect(queryClient.getQueryData(['company'])).toMatchObject({ name: 'Jovanović Logistika d.o.o.' });
  });

  it('Decline asks first; Cancel does not call the api, confirming calls it once', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { api } = await openRequests('no_company');
    const decline = jest.spyOn(api, 'declineRequest');

    await fireEvent.press(await screen.findByTestId(`decline-${REQUEST_1}`));
    expect(alert).toHaveBeenCalledWith('Decline request', 'Decline this request? The company would have to send a new one.', expect.any(Array));
    await pressAlertButton(alert, 'Cancel');
    expect(decline).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId(`decline-${REQUEST_1}`));
    await pressAlertButton(alert, 'Decline');

    await waitFor(() => expect(decline).toHaveBeenCalledTimes(1));
    expect(decline).toHaveBeenCalledWith(REQUEST_1);
    await waitFor(() => expect(screen.queryByTestId(`request-${REQUEST_1}`)).toBeNull());
    expect(screen.getByTestId(`request-${REQUEST_2}`)).toBeOnTheScreen();
  });

  it('shows the server error when accepting is refused (already in a company)', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { api } = await openRequests('on_the_road');
    jest.spyOn(api, 'acceptRequest').mockRejectedValueOnce(new ApiError('request.leave_company_first'));

    await fireEvent.press(await screen.findByTestId(`accept-${REQUEST_1}`));
    await pressAlertButton(alert, 'Accept');

    expect(await screen.findByText('Leave your current company before accepting.')).toBeOnTheScreen();
  });

  it('shows the server error when the request is gone', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { api } = await openRequests('no_company');
    jest.spyOn(api, 'declineRequest').mockRejectedValueOnce(new ApiError('request.unavailable'));

    await fireEvent.press(await screen.findByTestId(`decline-${REQUEST_1}`));
    await pressAlertButton(alert, 'Decline');

    expect(await screen.findByText('This request is no longer available.')).toBeOnTheScreen();
  });

  describe('Leave company', () => {
    it('on the road: the alert says the trip stays with the driver', async () => {
      const alert = jest.spyOn(Alert, 'alert');
      await openRequests('on_the_road');

      await fireEvent.press(await screen.findByTestId('leave-company'));

      const [title, message] = alert.mock.calls[0];
      expect(title).toBe('Leave company');
      expect(message).toContain('Leave Petrović Transport d.o.o.? You will be unassigned from your vehicle.');
      expect(message).toContain('You have a trip on the road (TR-2026-0142). Tell the company before you leave: the trip stays with you until they hand it to another driver.');
    });

    it('no trip on the road: the alert has no trip warning', async () => {
      const alert = jest.spyOn(Alert, 'alert');
      await openRequests('no_trip');

      await fireEvent.press(await screen.findByTestId('leave-company'));

      const [, message] = alert.mock.calls[0];
      expect(message).toBe('Leave Petrović Transport d.o.o.? You will be unassigned from your vehicle.');
    });

    it('confirming calls leaveCompany once; cancelling does not', async () => {
      const alert = jest.spyOn(Alert, 'alert');
      const { api } = await openRequests('no_trip');
      const leave = jest.spyOn(api, 'leaveCompany');

      await fireEvent.press(await screen.findByTestId('leave-company'));
      await pressAlertButton(alert, 'Cancel');
      expect(leave).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByTestId('leave-company'));
      await pressAlertButton(alert, 'Leave company');

      await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
      expect(await screen.findByText('You have left the company.')).toBeOnTheScreen();
      await waitFor(() => expect(screen.queryByTestId('leave-company')).toBeNull());
    });

    it('renders the server error text when leaving is refused', async () => {
      const alert = jest.spyOn(Alert, 'alert');
      const { api } = await openRequests('no_trip');
      jest.spyOn(api, 'leaveCompany').mockRejectedValueOnce(new ApiError('unknown'));

      await fireEvent.press(await screen.findByTestId('leave-company'));
      await pressAlertButton(alert, 'Leave company');

      expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
    });
  });

  it('is written in Serbian', async () => {
    setLocale('sr');
    await openRequests('no_company');

    expect(await screen.findAllByText('Prihvati')).toHaveLength(2);
    expect(screen.getAllByText('Odbij')).toHaveLength(2);
  });
});

describe('Notifications', () => {
  async function openNotifications(scenario: Parameters<typeof renderMoreRoutes>[0] = 'on_the_road', api?: MockApi) {
    const view = await renderMoreRoutes(scenario, '/more', api);
    await openFromMore('more-notifications', '/more/notifications', view.getPathname);
    return view;
  }

  it('lists the newest first and marks the unread ones', async () => {
    await openNotifications();

    await screen.findByTestId(`notification-${NTFC_TRIP_ASSIGNED}`);
    const order = screen.getAllByTestId(/^notification-/).map((row) => row.props.testID);
    expect(order).toEqual([NTFC_TRIP_ASSIGNED, NTFC_STATUS_CHECK, NTFC_VEHICLE, NTFC_REQUEST, NTFC_CANCELLED].map((ulid) => `notification-${ulid}`));
    expect(screen.getByTestId(`unread-${NTFC_TRIP_ASSIGNED}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`unread-${NTFC_STATUS_CHECK}`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`unread-${NTFC_VEHICLE}`)).toBeNull();
    expect(screen.queryByTestId(`unread-${NTFC_REQUEST}`)).toBeNull();
    expect(screen.getByText('Nova tura')).toBeOnTheScreen();
  });

  it('sorts by time even when the server sends them in another order', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const real = await api.notifications();
    jest.spyOn(api, 'notifications').mockResolvedValue([...real].reverse());
    await openNotifications('on_the_road', api);

    await screen.findByTestId(`notification-${NTFC_TRIP_ASSIGNED}`);
    expect(screen.getAllByTestId(/^notification-/)[0].props.testID).toBe(`notification-${NTFC_TRIP_ASSIGNED}`);
  });

  it('pulling down refetches the list', async () => {
    const { api } = await openNotifications();
    await screen.findByTestId(`notification-${NTFC_TRIP_ASSIGNED}`);
    const list = jest.spyOn(api, 'notifications');

    await pullToRefresh();

    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it('no_company: the two request notifications, unread', async () => {
    await openNotifications('no_company');

    expect(await screen.findAllByText('Zahtev prevoznika')).toHaveLength(2);
    expect(screen.getAllByTestId(/^unread-/)).toHaveLength(2);
  });

  it('tapping an unread planned-trip notification marks it read and opens the trip', async () => {
    const { api, getPathname } = await openNotifications();
    const markRead = jest.spyOn(api, 'markNotificationRead');

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_TRIP_ASSIGNED}`));

    await waitFor(() => expect(getPathname()).toBe(`/planned/${NOVI_SAD}`));
    expect(markRead).toHaveBeenCalledTimes(1);
    expect(markRead).toHaveBeenCalledWith(NTFC_TRIP_ASSIGNED);
  });

  it('a status check opens the Trip tab', async () => {
    const { getPathname } = await openNotifications();

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_STATUS_CHECK}`));

    await waitFor(() => expect(getPathname()).toBe('/trip'));
  });

  it('an already read vehicle notification opens Vehicles without marking it again', async () => {
    const { api, getPathname } = await openNotifications();
    const markRead = jest.spyOn(api, 'markNotificationRead');

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_VEHICLE}`));

    await waitFor(() => expect(getPathname()).toBe('/more/vehicles'));
    expect(markRead).not.toHaveBeenCalled();
  });

  it('a request notification opens My requests', async () => {
    const { getPathname } = await openNotifications();

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_REQUEST}`));

    await waitFor(() => expect(getPathname()).toBe('/more/requests'));
  });

  it('a read notification without a target does nothing', async () => {
    const { api, getPathname } = await openNotifications();
    const markRead = jest.spyOn(api, 'markNotificationRead');

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_CANCELLED}`));

    expect(markRead).not.toHaveBeenCalled();
    expect(getPathname()).toBe('/more/notifications');
  });

  it('the unread mark goes away after the tap', async () => {
    await openNotifications();

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_STATUS_CHECK}`));

    await act(async () => {
      router.navigate('/more/notifications');
    });
    await waitFor(() => expect(screen.queryByTestId(`unread-${NTFC_STATUS_CHECK}`)).toBeNull());
  });

  it('an unknown or missing target only marks it read and never crashes', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const real = await api.notifications();
    jest.spyOn(api, 'notifications').mockResolvedValue([
      { ...real[0], target: { screen: 'invoices' } as never },
      { ...real[1], target: null },
    ]);
    const { getPathname } = await openNotifications('on_the_road', api);
    const markRead = jest.spyOn(api, 'markNotificationRead');

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_TRIP_ASSIGNED}`));
    await fireEvent.press(screen.getByTestId(`notification-${NTFC_STATUS_CHECK}`));

    await waitFor(() => expect(markRead).toHaveBeenCalledTimes(2));
    expect(getPathname()).toBe('/more/notifications');
  });

  it('says when there are none', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'notifications').mockResolvedValue([]);
    await openNotifications('on_the_road', api);

    expect(await screen.findByText('No notifications.')).toBeOnTheScreen();
  });

  it('shows the translated error with a retry', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'notifications').mockRejectedValueOnce(new ApiError('network')).mockRejectedValueOnce(new ApiError('network'));
    await openNotifications('on_the_road', api);

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByText('Nova tura')).toBeOnTheScreen();
  });

  it('shows the server error when marking read fails', async () => {
    const { api } = await openNotifications();
    jest.spyOn(api, 'markNotificationRead').mockRejectedValueOnce(new ApiError('network'));

    await fireEvent.press(await screen.findByTestId(`notification-${NTFC_STATUS_CHECK}`));

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
  });
});

describe('Settings', () => {
  async function openSettings(scenario: Parameters<typeof renderMoreRoutes>[0] = 'on_the_road', api?: MockApi) {
    const view = await renderMoreRoutes(scenario, '/more', api);
    await openFromMore('more-settings', '/more/settings', view.getPathname);
    return view;
  }

  it('shows the driver and says security lives on the web', async () => {
    await openSettings();

    expect(within(await screen.findByTestId('settings-name')).getByText('Marko Petrović')).toBeOnTheScreen();
    expect(screen.getByText('marko.petrovic@petrovic-transport.rs')).toBeOnTheScreen();
    expect(screen.getByText('Security settings are on the web')).toBeOnTheScreen();
  });

  it('switching the language changes the visible text at once and is remembered', async () => {
    await openSettings();
    await screen.findByText('Security settings are on the web');
    expect(within(screen.getByTestId('language-system')).getByText('✓')).toBeOnTheScreen();
    // Choosing marks the row on the spot: no submenu, so no chevron.
    expect(within(screen.getByTestId('language-system')).queryByText('›')).toBeNull();

    await fireEvent.press(screen.getByTestId('language-sr'));

    expect(await screen.findByText('Podešavanja bezbednosti su na vebu')).toBeOnTheScreen();
    expect(screen.queryByText('Security settings are on the web')).toBeNull();
    expect(headerTitles()).toContain('Podešavanja');
    expect(within(screen.getByTestId('language-sr')).getByText('✓')).toBeOnTheScreen();
    expect(await AsyncStorage.getItem('language-choice')).toBe('sr');

    await fireEvent.press(screen.getByTestId('language-en'));

    expect(await screen.findByText('Security settings are on the web')).toBeOnTheScreen();
    expect(await AsyncStorage.getItem('language-choice')).toBe('en');
  });

  it('System follows the phone', async () => {
    jest.mocked(getLocales).mockReturnValue([
      { languageTag: 'sr-RS', languageCode: 'sr', regionCode: 'RS', textDirection: 'ltr' } as unknown as ReturnType<typeof getLocales>[number],
    ]);
    await AsyncStorage.setItem('language-choice', 'en');
    await openSettings();
    await waitFor(() => expect(within(screen.getByTestId('language-en')).getByText('✓')).toBeOnTheScreen());

    await fireEvent.press(screen.getByTestId('language-system'));

    expect(await screen.findByText('Podešavanja bezbednosti su na vebu')).toBeOnTheScreen();
    expect(await AsyncStorage.getItem('language-choice')).toBe('system');
  });

  it('shows the saved language choice as checked', async () => {
    await AsyncStorage.setItem('language-choice', 'sr');
    await openSettings();

    await waitFor(() => expect(within(screen.getByTestId('language-sr')).getByText('✓')).toBeOnTheScreen());
  });

  it('opens with the choice the app already read at launch, with no checkmark jump', async () => {
    await AsyncStorage.setItem('language-choice', 'sr');
    await loadLanguageChoice();
    const read = jest.mocked(AsyncStorage.getItem);
    read.mockClear();

    await openSettings();

    expect(within(screen.getByTestId('language-sr')).getByText('✓')).toBeOnTheScreen();
    expect(within(screen.getByTestId('language-system')).queryByText('✓')).toBeNull();
    expect(read).not.toHaveBeenCalledWith('language-choice');
  });

  it('the three switches show the server values', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'notificationPrefs').mockResolvedValue({ trips: true, status_checks: false, company: true });
    await openSettings('on_the_road', api);

    await waitFor(() => expect(screen.getByTestId('pref-status_checks').props.value).toBe(false));
    expect(screen.getByTestId('pref-trips').props.value).toBe(true);
    expect(screen.getByTestId('pref-company').props.value).toBe(true);
  });

  it.each([
    ['trips', { trips: false, status_checks: true, company: true }],
    ['status_checks', { trips: true, status_checks: false, company: true }],
    ['company', { trips: true, status_checks: true, company: false }],
  ] as const)('switching %s off sends the three values to the server', async (key, expected) => {
    const { api } = await openSettings();
    const setPrefs = jest.spyOn(api, 'setNotificationPrefs');
    await waitFor(() => expect(screen.getByTestId(`pref-${key}`).props.value).toBe(true));

    await fireEvent(screen.getByTestId(`pref-${key}`), 'valueChange', false);

    await waitFor(() => expect(setPrefs).toHaveBeenCalledTimes(1));
    expect(setPrefs).toHaveBeenCalledWith(expected);
    await waitFor(() => expect(screen.getByTestId(`pref-${key}`).props.value).toBe(false));
  });

  it('puts the switch back and shows the error when the server refuses', async () => {
    const { api } = await openSettings();
    jest.spyOn(api, 'setNotificationPrefs').mockRejectedValueOnce(new ApiError('network'));
    await waitFor(() => expect(screen.getByTestId('pref-trips').props.value).toBe(true));

    await fireEvent(screen.getByTestId('pref-trips'), 'valueChange', false);

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByTestId('pref-trips').props.value).toBe(true));
  });

  describe('test scenarios', () => {
    it('are hidden when there is no mock (http mode)', async () => {
      await openSettings();

      await screen.findByText('Security settings are on the web');
      expect(screen.queryByTestId('scenario-on_the_road')).toBeNull();
      expect(screen.queryByText('Schengen tight')).toBeNull();
    });

    it('lists the five with the current one checked', async () => {
      const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
      scenarioHolder.__scenarioMock = api;
      await AsyncStorage.setItem('mock-scenario', 'schengen_tight');
      await openSettings('on_the_road', api);

      for (const [id, label] of [['on_the_road', 'On the road'], ['no_trip', 'No trip'], ['pause_running', 'Pause running'], ['schengen_tight', 'Schengen tight'], ['no_company', 'No company']]) {
        expect(within(await screen.findByTestId(`scenario-${id}`)).getByText(label)).toBeOnTheScreen();
      }
      await waitFor(() => expect(within(screen.getByTestId('scenario-schengen_tight')).getByText('✓')).toBeOnTheScreen());
      expect(within(screen.getByTestId('scenario-on_the_road')).queryByText('✓')).toBeNull();
    });

    it('the labels are translated', async () => {
      setLocale('sr');
      const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
      scenarioHolder.__scenarioMock = api;
      await openSettings('on_the_road', api);

      expect(within(await screen.findByTestId('scenario-no_company')).getByText('Bez firme')).toBeOnTheScreen();
      expect(within(screen.getByTestId('scenario-schengen_tight')).getByText('Šengen pri kraju')).toBeOnTheScreen();
    });

    it('choosing one resets the mock, saves it and every tab shows the new state', async () => {
      const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
      scenarioHolder.__scenarioMock = api;
      const reset = jest.spyOn(api, 'reset');
      const { getPathname } = await renderMoreRoutes('on_the_road', '/trip', api);
      expect((await screen.findAllByText('Beograd → München')).length).toBeGreaterThan(0);
      await act(async () => {
        router.navigate('/more/settings');
      });
      await waitFor(() => expect(getPathname()).toBe('/more/settings'));

      await fireEvent.press(await screen.findByTestId('scenario-no_company'));

      expect(reset).toHaveBeenCalledTimes(1);
      expect(reset).toHaveBeenCalledWith('no_company');
      expect(await AsyncStorage.getItem('mock-scenario')).toBe('no_company');
      await waitFor(() => expect(within(screen.getByTestId('scenario-no_company')).getByText('✓')).toBeOnTheScreen());
      await act(async () => {
        router.navigate('/trip');
      });
      expect(await screen.findByText('No trips to drive.')).toBeOnTheScreen();
      await waitFor(() => expect(screen.queryByText('Beograd → München')).toBeNull());
    });

    it('no_company shows its requests and company in More after choosing it', async () => {
      const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
      scenarioHolder.__scenarioMock = api;
      const { getPathname } = await openSettings('on_the_road', api);

      await fireEvent.press(await screen.findByTestId('scenario-no_company'));
      await act(async () => {
        router.navigate('/more');
      });
      await waitFor(() => expect(getPathname()).toBe('/more'));

      await waitFor(() => expect(within(screen.getByTestId('more-requests')).getByText('2')).toBeOnTheScreen(), SLOW);
    });
  });
});

describe('pause reminder when the driver or the scenario changes', () => {
  const cancel = () => jest.mocked(Notifications.cancelScheduledNotificationAsync);
  const schedule = () => jest.mocked(Notifications.scheduleNotificationAsync);

  it('logging out with a running pause cancels its reminder', async () => {
    await renderMoreRoutes('pause_running');
    await waitFor(() => expect(schedule()).toHaveBeenCalledTimes(1), SLOW);
    cancel().mockClear();

    await fireEvent.press(await screen.findByTestId('more-logout'));

    await screen.findByTestId('login-email');
    expect(cancel()).toHaveBeenCalledWith('pause-reminder');
    expect(schedule()).toHaveBeenCalledTimes(1);
  });

  it('switching from a running pause to a scenario without one cancels the reminder for good', async () => {
    const api = new MockApi({ scenario: 'pause_running', latencyMs: 0 });
    scenarioHolder.__scenarioMock = api;
    const { getPathname } = await renderMoreRoutes('pause_running', '/more', api);
    await waitFor(() => expect(schedule()).toHaveBeenCalledTimes(1), SLOW);
    await openFromMore('more-settings', '/more/settings', getPathname);
    cancel().mockClear();

    await fireEvent.press(await screen.findByTestId('scenario-no_trip'));

    await waitFor(() => expect(cancel()).toHaveBeenCalledWith('pause-reminder'));
    await waitFor(() => expect(cancel().mock.calls.length).toBeGreaterThanOrEqual(2), SLOW);
    expect(schedule()).toHaveBeenCalledTimes(1);
  });

  it('switching into pause_running schedules its reminder, without asking for the permission', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    scenarioHolder.__scenarioMock = api;
    const { getPathname } = await renderMoreRoutes('on_the_road', '/more', api);
    await openFromMore('more-settings', '/more/settings', getPathname);
    expect(schedule()).not.toHaveBeenCalled();

    await fireEvent.press(await screen.findByTestId('scenario-pause_running'));

    await waitFor(() => expect(schedule()).toHaveBeenCalledTimes(1), SLOW);
    expect(schedule().mock.calls[0][0].identifier).toBe('pause-reminder');
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});
