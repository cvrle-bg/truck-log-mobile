import { QueryClientProvider } from '@tanstack/react-query';
import { Slot } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';

import { ApiProvider } from '@/api/ApiContext';
import { MockApi, type MockApiOptions } from '@/api/mock/MockApi';
import { ToastHost } from '@/ui/toast';

import TabsLayout from '@/app/(tabs)/_layout';
import MoreStack from '@/app/(tabs)/more/_layout';
import MoreScreen from '@/app/(tabs)/more/index';
import PauseStack from '@/app/(tabs)/pause/_layout';
import PauseScreen from '@/app/(tabs)/pause/index';
import PlannedStack from '@/app/(tabs)/planned/_layout';
import PlannedTripScreen from '@/app/(tabs)/planned/[ulid]';
import PlannedScreen from '@/app/(tabs)/planned/index';
import RejectTripSheet from '@/app/(tabs)/planned/reject';
import TripStack from '@/app/(tabs)/trip/_layout';
import TripScreen from '@/app/(tabs)/trip/index';

import { createTestQueryClient } from './renderWithProviders';

/**
 * The real tab layout with the Trip and Planned stacks (list, detail, reject sheet) in an in-memory router,
 * so a press that navigates lands on the real next screen and the tab badge is the real one.
 * `prepare` runs on the MockApi before anything renders (to spy on or break a call the first screen makes).
 */
export async function renderPlannedRoutes(scenario: MockApiOptions['scenario'], initialUrl = '/planned', prepare?: (api: MockApi) => void) {
  const api = new MockApi({ scenario, latencyMs: 0 });
  prepare?.(api);
  const queryClient = createTestQueryClient();
  const result = await renderRouter(
    {
      _layout: () => (
        <ApiProvider api={api}>
          <QueryClientProvider client={queryClient}>
            <Slot />
            <ToastHost />
          </QueryClientProvider>
        </ApiProvider>
      ),
      '(tabs)/_layout': TabsLayout,
      '(tabs)/trip/_layout': TripStack,
      '(tabs)/trip/index': TripScreen,
      '(tabs)/planned/_layout': PlannedStack,
      '(tabs)/planned/index': PlannedScreen,
      '(tabs)/planned/[ulid]': PlannedTripScreen,
      '(tabs)/planned/reject': RejectTripSheet,
      '(tabs)/pause/_layout': PauseStack,
      '(tabs)/pause/index': PauseScreen,
      '(tabs)/more/_layout': MoreStack,
      '(tabs)/more/index': MoreScreen,
      crossings: () => null,
    },
    { initialUrl },
  );
  return Object.assign(result, { api, queryClient });
}

/** The badge text on the native Planned tab (`undefined` when hidden). */
export function plannedBadge(): string | undefined {
  return screen.container
    .queryAll((node) => node.type === 'RNSTabsScreenIOS')
    .find((node) => node.props.screenKey === 'planned')?.props.badgeValue;
}
