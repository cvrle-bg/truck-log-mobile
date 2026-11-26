import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import AddCrossingRoute from '@/app/add-crossing';
import CrossingsScreen from '@/app/crossings';
import { ApiProvider } from '@/api/ApiContext';
import { MockApi, type MockApiOptions } from '@/api/mock/MockApi';
import { SchengenBadge } from '@/ui/SchengenBadge';
import { ToastHost } from '@/ui/toast';

import { createTestQueryClient } from './renderWithProviders';

/**
 * The real EU crossings modal and its add sheet in an in-memory router; the index route shows the Schengen badge
 * that opens the modal. `prepare` runs on the MockApi before anything renders (to spy on a call or change its answer).
 */
export async function renderCrossingRoutes(scenario: MockApiOptions['scenario'], initialUrl = '/crossings', prepare?: (api: MockApi) => void) {
  const api = new MockApi({ scenario, latencyMs: 0 });
  prepare?.(api);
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
      index: SchengenBadge,
      crossings: CrossingsScreen,
      'add-crossing': AddCrossingRoute,
    },
    { initialUrl },
  );
  return Object.assign(result, { api, queryClient });
}
