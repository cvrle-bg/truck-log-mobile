import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { ApiProvider } from '@/api/ApiContext';
import { MockApi, type MockApiOptions } from '@/api/mock/MockApi';
import { ToastHost } from '@/ui/toast';

import CmrScreen from '@/app/(tabs)/trip/cmr';
import CompleteTripScreen from '@/app/(tabs)/trip/complete';
import TripDetailsScreen from '@/app/(tabs)/trip/details';
import CabinScreen from '@/app/(tabs)/trip/index';

import { createTestQueryClient } from './renderWithProviders';

/**
 * The three real Trip-tab screens in one in-memory stack (`/trip`, `/trip/details`, `/trip/complete`), so a press
 * that navigates really lands on the next screen; any other path is a stub. Starts at `initialUrl` (default `/trip`).
 * `prepare` runs on the mock before the first render, e.g. `markStatuses`.
 */
export async function renderTripRoutes(scenario: MockApiOptions['scenario'], initialUrl = '/trip', prepare?: (api: MockApi) => Promise<void>) {
  const api = new MockApi({ scenario, latencyMs: 0 });
  await prepare?.(api);
  const queryClient = createTestQueryClient();
  const result = await renderRouter(
    {
      _layout: () => (
        <ApiProvider api={api}>
          <QueryClientProvider client={queryClient}>
            <Stack />
            <ToastHost />
          </QueryClientProvider>
        </ApiProvider>
      ),
      'trip/index': CabinScreen,
      'trip/details': TripDetailsScreen,
      'trip/complete': CompleteTripScreen,
      'trip/cmr': CmrScreen,
      '[...unmatched]': () => <Text>stub screen</Text>,
    },
    { initialUrl },
  );
  return Object.assign(result, { api, queryClient });
}
