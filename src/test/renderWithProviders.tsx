import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { renderRouter, screen, type RenderRouterResult } from 'expo-router/testing-library';
import type { ReactElement, ReactNode } from 'react';
import { Text } from 'react-native';

import type { Api } from '@/api/Api';
import { ApiProvider } from '@/api/ApiContext';
import { MockApi } from '@/api/mock/MockApi';
import { createQueryClient } from '@/api/queryClient';
import type { ScenarioId } from '@/api/mock/scenarios';
import { ToastHost } from '@/ui/toast';

export interface RenderWithProvidersOptions {
  /** MockApi scenario (default `on_the_road`); ignored when `api` is given. */
  scenario?: ScenarioId;
  /** Api to inject instead of a fresh MockApi. */
  api?: Api;
  /**
   * Route file the `ui` is mounted at (default `index`), e.g. `trip/[ulid]`, with `initialUrl` `/trip/01K…`
   * so `useLocalSearchParams` works.
   */
  route?: string;
  initialUrl?: string;
}

export type RenderWithProvidersResult<A extends Api> = RenderRouterResult & { api: A; queryClient: QueryClient };

/** The app's query client (with its session handling), without retries, caching or a stale time. */
export function createTestQueryClient(): QueryClient {
  return createQueryClient({ queries: { retry: false, gcTime: 0, staleTime: 0 }, mutations: { retry: false, gcTime: 0 } });
}

/**
 * Providers without a router, for `renderHook`:
 * `renderHook(() => useCabin(), { wrapper: providersWrapper(api, queryClient) })`.
 */
export function providersWrapper(api: Api, queryClient: QueryClient = createTestQueryClient()) {
  return function Providers({ children }: { children: ReactNode }) {
    return (
      <ApiProvider api={api}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </ApiProvider>
    );
  };
}

/**
 * Renders `ui` as a screen inside a real in-memory Expo Router (a native Stack), with a fresh QueryClient
 * (no retries, no cache), an `ApiProvider` holding a MockApi without latency, and the iOS toast banner.
 * Every other path resolves to a stub screen, so `getPathname()` shows where a press navigated to.
 *
 * ```ts
 * const { api, getPathname } = await renderWithProviders(<CabinScreen />, { scenario: 'no_trip' });
 * const spy = jest.spyOn(api, 'acceptTrip');
 * ```
 */
export async function renderWithProviders<A extends Api = MockApi>(
  ui: ReactElement,
  { scenario = 'on_the_road', api, route = 'index', initialUrl }: RenderWithProvidersOptions = {},
): Promise<RenderWithProvidersResult<A>> {
  const testApi = (api ?? new MockApi({ scenario, latencyMs: 0 })) as A;
  const queryClient = createTestQueryClient();

  function Layout() {
    return (
      <ApiProvider api={testApi}>
        <QueryClientProvider client={queryClient}>
          <Stack />
          <ToastHost />
        </QueryClientProvider>
      </ApiProvider>
    );
  }

  const routes: Record<string, () => ReactElement> = {
    _layout: Layout,
    [route]: () => ui,
    '[...unmatched]': () => <Text>stub screen</Text>,
  };
  const result = await renderRouter(routes, { initialUrl: initialUrl ?? (route === 'index' ? '/' : `/${route}`) });
  return Object.assign(result, { api: testApi, queryClient });
}

/** Titles of the native stack headers currently rendered (the header itself is native, so it is not text). */
export function headerTitles(): string[] {
  return screen.container
    .queryAll((node) => node.type === 'RNSScreenStackHeaderConfig')
    .map((node) => node.props.title as string);
}
