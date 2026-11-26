import { QueryClientProvider } from '@tanstack/react-query';
import { renderRouter } from 'expo-router/testing-library';

import type { Api } from '@/api/Api';
import { ApiProvider } from '@/api/ApiContext';
import { MockApi, type MockApiOptions } from '@/api/mock/MockApi';
import { ToastHost } from '@/ui/toast';

import TabsLayout from '@/app/(tabs)/_layout';
import MoreStack from '@/app/(tabs)/more/_layout';
import CompanyScreen from '@/app/(tabs)/more/company';
import MoreScreen from '@/app/(tabs)/more/index';
import NotificationsScreen from '@/app/(tabs)/more/notifications';
import RequestsScreen from '@/app/(tabs)/more/requests';
import SettingsScreen from '@/app/(tabs)/more/settings';
import VehiclesScreen from '@/app/(tabs)/more/vehicles';
import PauseStack from '@/app/(tabs)/pause/_layout';
import PauseScreen from '@/app/(tabs)/pause/index';
import PlannedStack from '@/app/(tabs)/planned/_layout';
import PlannedTripScreen from '@/app/(tabs)/planned/[ulid]';
import PlannedScreen from '@/app/(tabs)/planned/index';
import TripStack from '@/app/(tabs)/trip/_layout';
import TripScreen from '@/app/(tabs)/trip/index';
import { RootNavigator } from '@/app/_layout';
import Index from '@/app/index';
import LoginScreen from '@/app/login';

import { createTestQueryClient } from './renderWithProviders';

/**
 * The real app below the providers: the root navigator (login ↔ tabs), the four tabs and every More screen, in an
 * in-memory router. `api` can be given (e.g. the app's own `mock`); otherwise a MockApi without latency is made.
 */
export async function renderMoreRoutes<A extends Api = MockApi>(scenario: MockApiOptions['scenario'], initialUrl = '/more', api: A = new MockApi({ scenario, latencyMs: 0 }) as unknown as A) {
  const queryClient = createTestQueryClient();
  const result = await renderRouter(
    {
      _layout: () => (
        <ApiProvider api={api}>
          <QueryClientProvider client={queryClient}>
            <RootNavigator />
            <ToastHost />
          </QueryClientProvider>
        </ApiProvider>
      ),
      index: Index,
      login: LoginScreen,
      crossings: () => null,
      'add-crossing': () => null,
      '(tabs)/_layout': TabsLayout,
      '(tabs)/trip/_layout': TripStack,
      '(tabs)/trip/index': TripScreen,
      '(tabs)/planned/_layout': PlannedStack,
      '(tabs)/planned/index': PlannedScreen,
      '(tabs)/planned/[ulid]': PlannedTripScreen,
      '(tabs)/pause/_layout': PauseStack,
      '(tabs)/pause/index': PauseScreen,
      '(tabs)/more/_layout': MoreStack,
      '(tabs)/more/index': MoreScreen,
      '(tabs)/more/company': CompanyScreen,
      '(tabs)/more/vehicles': VehiclesScreen,
      '(tabs)/more/requests': RequestsScreen,
      '(tabs)/more/notifications': NotificationsScreen,
      '(tabs)/more/settings': SettingsScreen,
    },
    { initialUrl },
  );
  return Object.assign(result, { api, queryClient });
}
