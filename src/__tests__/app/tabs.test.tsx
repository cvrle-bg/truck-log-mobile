import { QueryClientProvider } from '@tanstack/react-query';
import { Slot } from 'expo-router';
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';

import { ApiProvider } from '@/api/ApiContext';
import { MockApi } from '@/api/mock/MockApi';
import type { ScenarioId } from '@/api/mock/scenarios';
import { setLocale } from '@/i18n/t';
import { markStatuses } from '@/test/markStatuses';
import { createTestQueryClient } from '@/test/renderWithProviders';

import TabsLayout from '@/app/(tabs)/_layout';
import MoreStack from '@/app/(tabs)/more/_layout';
import MoreScreen from '@/app/(tabs)/more/index';
import PauseStack from '@/app/(tabs)/pause/_layout';
import PauseScreen from '@/app/(tabs)/pause/index';
import PlannedStack from '@/app/(tabs)/planned/_layout';
import PlannedScreen from '@/app/(tabs)/planned/index';
import TripStack from '@/app/(tabs)/trip/_layout';
import TripScreen from '@/app/(tabs)/trip/index';

/** The real tab layout and its four stacks, in an in-memory router. */
async function renderTabs(scenario: ScenarioId) {
  const api = new MockApi({ scenario, latencyMs: 0 });
  const queryClient = createTestQueryClient();
  const result = await renderRouter(
    {
      _layout: () => (
        <ApiProvider api={api}>
          <QueryClientProvider client={queryClient}>
            <Slot />
          </QueryClientProvider>
        </ApiProvider>
      ),
      '(tabs)/_layout': TabsLayout,
      '(tabs)/trip/_layout': TripStack,
      '(tabs)/trip/index': TripScreen,
      '(tabs)/planned/_layout': PlannedStack,
      '(tabs)/planned/index': PlannedScreen,
      '(tabs)/pause/_layout': PauseStack,
      '(tabs)/pause/index': PauseScreen,
      '(tabs)/more/_layout': MoreStack,
      '(tabs)/more/index': MoreScreen,
      crossings: () => null,
    },
    { initialUrl: '/trip' },
  );
  return { ...result, api, queryClient };
}

/** Props the native tab bar gets for each tab (iOS host component in jest). */
function nativeTabs(): { key: string; title: string; badge: string | undefined; sf: string }[] {
  return screen.container
    .queryAll((node) => node.type === 'RNSTabsScreenIOS')
    .map((node) => ({ key: node.props.screenKey, title: node.props.title, badge: node.props.badgeValue, sf: node.props.iconResourceName }));
}

/** Title and large-title flag of every native stack header on screen. */
function headerConfigs(): { title: string; largeTitle: boolean | undefined }[] {
  return screen.container
    .queryAll((node) => node.type === 'RNSScreenStackHeaderConfig')
    .map((node) => ({ title: node.props.title, largeTitle: node.props.largeTitle }));
}

/** The native tab bar reports a tap on `tab` (iOS host in jest); `isRepeated` when that tab is already open. */
async function tapTab(tab: string, isRepeated: boolean): Promise<void> {
  const [host] = screen.container.queryAll((node) => node.type === 'RNSTabsHostIOS');
  await act(async () => {
    host.props.onTabSelected({ nativeEvent: { selectedScreenKey: tab, provenance: 0, actionOrigin: 'user', isRepeated } });
  });
}

describe('tab layout', () => {
  it('shows four native tabs with their system icons', async () => {
    await renderTabs('on_the_road');

    await waitFor(() => expect(nativeTabs()).toEqual([
      { key: 'trip', title: 'Toura', badge: undefined, sf: 'truck.box' },
      { key: 'planned', title: 'Planned trips', badge: '1', sf: 'calendar' },
      { key: 'pause', title: 'Pause', badge: undefined, sf: 'pause.circle' },
      { key: 'more', title: 'More', badge: undefined, sf: 'ellipsis.circle' },
    ]));
  });

  it.each([
    ['on_the_road', '1'],
    ['no_trip', '1'],
    ['pause_running', '1'],
    ['schengen_tight', '1'],
    ['no_company', undefined],
  ] as const)('%s: „Toura” tab, Planned badge %s', async (scenario, badge) => {
    const { queryClient } = await renderTabs(scenario);

    await waitFor(() => expect(queryClient.getQueryState(['cabin'])?.status).toBe('success'));
    await waitFor(() => expect(nativeTabs().slice(0, 2).map((tab) => [tab.title, tab.badge])).toEqual([['Toura', undefined], ['Planned trips', badge]]));
  });

  it('refreshes the badge when the cabin is refetched', async () => {
    const { api, queryClient } = await renderTabs('no_trip');
    await waitFor(() => expect(nativeTabs()[1].badge).toBe('1'));

    const [planned] = await api.plannedTrips();
    await api.acceptTrip(planned.ulid);
    await queryClient.invalidateQueries({ queryKey: ['cabin'] });

    await waitFor(() => expect(nativeTabs()[1].badge).toBeUndefined());
  });

  it('translates tab labels, but not the app name', async () => {
    setLocale('sr');
    await renderTabs('on_the_road');

    await waitFor(() => expect(nativeTabs().map((tab) => tab.title)).toEqual(['Toura', 'Planirane ture', 'Pauza', 'Više']));
  });

  it('a second tap on the open tab refreshes; switching tabs does not (decided 28.11.)', async () => {
    const { api } = await renderTabs('on_the_road');
    expect((await screen.findAllByText('Beograd → München')).length).toBeGreaterThan(0);
    // The owner closes the trip on the web.
    await markStatuses(api);
    await api.completeTrip((await api.cabin()).active!.ulid, null);

    await tapTab('planned', false);
    await tapTab('trip', false);
    expect(screen.queryByText('No trips to drive.')).toBeNull();

    await tapTab('trip', true);

    expect(await screen.findByText('No trips to drive.')).toBeOnTheScreen();
  });

  it('opens the Toura tab titled „Toura” in a small header (no large title), the Schengen counter on the right', async () => {
    await renderTabs('on_the_road');

    expect(headerConfigs()).toContainEqual({ title: 'Toura', largeTitle: false });
    expect((await screen.findAllByText('78/90')).length).toBeGreaterThan(0);
  });
});
