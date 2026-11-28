import { renderHook, waitFor } from '@testing-library/react-native';

import { MockApi } from '@/api/mock/MockApi';
import { useCabin } from '@/api/queries';
import type { ScenarioId } from '@/api/mock/scenarios';
import { setLocale } from '@/i18n/t';
import { providersWrapper } from '@/test/renderWithProviders';
import { useTabState } from '@/ui/useTabState';

/** The tab state once the cabin summary has arrived. */
async function tabsFor(scenario: ScenarioId, api = new MockApi({ scenario, latencyMs: 0 })) {
  const { result } = await renderHook(() => ({ tabs: useTabState(), cabin: useCabin() }), { wrapper: providersWrapper(api) });
  await waitFor(() => expect(result.current.cabin.isSuccess).toBe(true));
  return result.current.tabs;
}

describe('useTabState', () => {
  it.each([
    ['on_the_road', '1'],
    ['no_trip', '1'],
    ['pause_running', '1'],
    ['schengen_tight', '1'],
    ['no_company', null],
  ] as const)('%s: trip tab „Toura”, planned badge %s', async (scenario, badge) => {
    const tabs = await tabsFor(scenario);

    expect(tabs.tripLabel).toBe('Toura');
    expect(tabs.plannedBadge).toBe(badge);
  });

  it('labels the four tabs', async () => {
    expect(await tabsFor('on_the_road')).toMatchObject({ plannedLabel: 'Planned trips', pauseLabel: 'Pause', moreLabel: 'More' });
  });

  it('shows Toura and no badge before the cabin arrives', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'cabin').mockReturnValue(new Promise(() => undefined));
    const { result } = await renderHook(() => useTabState(), { wrapper: providersWrapper(api) });

    expect(result.current.tripLabel).toBe('Toura');
    expect(result.current.plannedBadge).toBeNull();
  });

  it('counts every trip awaiting an answer', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const cabin = await api.cabin();
    jest.spyOn(api, 'cabin').mockResolvedValue({ ...cabin, awaiting_answer: 12 });
    expect((await tabsFor('on_the_road', api)).plannedBadge).toBe('12');
  });

  it('translates the labels, but not the app name', async () => {
    setLocale('sr');
    expect(await tabsFor('on_the_road')).toMatchObject({ tripLabel: 'Toura', plannedLabel: 'Planirane ture', pauseLabel: 'Pauza', moreLabel: 'Više' });
  });
});
