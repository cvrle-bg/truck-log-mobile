import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';

import { ApiError } from '@/api/errors';
import type { MockApi } from '@/api/mock/MockApi';
import type { EuCrossing, Schengen } from '@/api/types';
import sr from '@/i18n/sr.json';
import { setLocale } from '@/i18n/t';
import { renderCrossingRoutes } from '@/test/renderCrossingRoutes';
import { palette } from '@/ui/theme';

jest.mock('@react-native-community/datetimepicker', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => createElement(View, props),
    DateTimePickerAndroid: { open: jest.fn() },
  };
});

const colors = palette('ios', 'light');

/**
 * Only the calendar is fixed (26 Nov 2026, 13:00 in Belgrade), so fixed crossing dates read the same in any year;
 * timers stay real.
 */
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-11-26T12:00:00Z'),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
});
afterEach(() => jest.useRealTimers());

function crossing(n: number, direction: EuCrossing['direction'], occurredAt: string, extra: Partial<EuCrossing> = {}): EuCrossing {
  return { ulid: `01KFIXED${String(n).padStart(2, '0')}`.padEnd(26, '0'), direction, occurred_at: occurredAt, occurred_timezone: 'Europe/Belgrade', can_undo: false, ...extra };
}

/** Makes `api.schengen()` answer the real scenario data with `changes` applied. */
async function withSchengen(api: MockApi, changes: Partial<Schengen>): Promise<Schengen> {
  const changed = { ...(await api.schengen()), ...changes };
  jest.spyOn(api, 'schengen').mockResolvedValue(changed);
  return changed;
}

function lastAlert(spy: jest.SpyInstance) {
  const [title, message, buttons] = spy.mock.calls[spy.mock.calls.length - 1];
  return { title: title as string, message: message as string, buttons: buttons as { text: string; style?: string; onPress?: () => void }[] };
}

describe('EU crossings modal: usage card', () => {
  it('on_the_road: days used, left, level and the counting window from the server, neutral color', async () => {
    const { api } = await renderCrossingRoutes('on_the_road');
    const schengen = await api.schengen();

    expect(await screen.findByTestId('usage-days')).toHaveTextContent('78/90');
    expect(screen.getByTestId('usage-days')).toHaveStyle({ color: colors.text });
    expect(screen.getByTestId('usage-level')).toHaveTextContent('Keep an eye on it');
    expect(screen.getByTestId('usage-left')).toHaveTextContent('78 of 90 days used, 12 left.');
    expect(screen.getByTestId('usage-window')).toHaveTextContent(/^Counting window: \d{1,2} \w{3} – \d{1,2} \w{3}$/);
    expect(schengen.level).toBe('watch');
  });

  it('schengen_tight: red, 87/90 and 3 left', async () => {
    await renderCrossingRoutes('schengen_tight');

    expect(await screen.findByTestId('usage-days')).toHaveTextContent('87/90');
    expect(screen.getByTestId('usage-days')).toHaveStyle({ color: colors.danger });
    expect(screen.getByTestId('usage-level')).toHaveTextContent('Running low');
    expect(screen.getByTestId('usage-level')).toHaveStyle({ color: colors.danger });
    expect(screen.getByTestId('usage-left')).toHaveTextContent('87 of 90 days used, 3 left.');
  });

  it.each([
    ['clear', 'Plenty of days left', colors.text],
    ['watch', 'Keep an eye on it', colors.text],
    ['tight', 'Running low', colors.danger],
    ['over', 'Over the limit', colors.danger],
  ] as const)('level %s reads „%s” and is colored by meaning only', async (level, text, color) => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => {
      void withSchengen(api, { level, days_used: level === 'over' ? 93 : 40, days_remaining: level === 'over' ? 0 : 50 });
    });

    expect(await screen.findByTestId('usage-level')).toHaveTextContent(text);
    expect(screen.getByTestId('usage-level')).toHaveStyle({ color });
    expect(screen.getByTestId('usage-days')).toHaveStyle({ color });
  });
});

describe('EU crossings modal: list', () => {
  it('lists crossings newest first with direction and time', async () => {
    const { api } = await renderCrossingRoutes('on_the_road');
    const expected = (await api.schengen()).crossings.map((c) => c.ulid).reverse();

    await screen.findByTestId('usage-card');
    const rows = screen.getAllByTestId(/^crossing-/);
    expect(rows.map((row) => row.props.testID)).toEqual(expected.map((ulid) => `crossing-${ulid}`));
    expect(within(rows[0]).getByText('Exited')).toBeOnTheScreen();
    expect(within(rows[rows.length - 1]).getByText('Entered')).toBeOnTheScreen();
  });

  it("shows the time in the crossing's own zone, else on the phone's clock", async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => {
      void withSchengen(api, {
        crossings: [
          crossing(1, 'enter', '2026-11-20T10:00:00Z', { occurred_timezone: 'America/New_York' }),
          crossing(2, 'exit', '2026-11-22T08:30:00Z', { occurred_timezone: null }),
        ],
      });
    });

    const exit = await screen.findByTestId(`crossing-${crossing(2, 'exit', '').ulid}`);
    expect(within(exit).getByText('22 Nov, 09:30')).toBeOnTheScreen();
    const enter = screen.getByTestId(`crossing-${crossing(1, 'enter', '').ulid}`);
    expect(within(enter).getByText('20 Nov, 05:00')).toBeOnTheScreen();
  });

  it('shows the year for a crossing of an earlier year, and only the clock time for today', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => {
      void withSchengen(api, {
        crossings: [crossing(1, 'enter', '2025-12-30T10:00:00Z'), crossing(2, 'exit', '2026-11-26T08:30:00Z')],
      });
    });

    const enter = await screen.findByTestId(`crossing-${crossing(1, 'enter', '').ulid}`);
    expect(within(enter).getByText('30 Dec 2025, 11:00')).toBeOnTheScreen();
    expect(within(screen.getByTestId(`crossing-${crossing(2, 'exit', '').ulid}`)).getByText('09:30')).toBeOnTheScreen();
  });

  it('says so when there are no crossings', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => {
      void withSchengen(api, { crossings: [] });
    });

    expect(await screen.findByTestId('crossings-empty')).toHaveTextContent('No crossings yet.');
  });

  it('shows Undo only where the server says can_undo', async () => {
    await renderCrossingRoutes('schengen_tight');

    await screen.findByTestId('usage-card');
    expect(screen.getAllByText('Undo')).toHaveLength(1);
    expect(screen.getAllByTestId(/^undo-/)).toHaveLength(1);
  });

  it('on_the_road: no Undo at all', async () => {
    await renderCrossingRoutes('on_the_road');

    await screen.findByTestId('usage-card');
    expect(screen.queryAllByTestId(/^undo-/)).toHaveLength(0);
  });

  it('opens from the Schengen badge', async () => {
    const { getPathname } = await renderCrossingRoutes('schengen_tight', '/');

    await fireEvent.press(await screen.findByTestId('schengen-badge'));

    await waitFor(() => expect(getPathname()).toBe('/crossings'));
    expect(await screen.findByTestId('usage-days')).toHaveTextContent('87/90');
  });
});

describe('EU crossings modal: loading', () => {
  it('shows the error with a retry when the counter cannot load, and the counter after retrying', async () => {
    await renderCrossingRoutes('schengen_tight', '/crossings', (mock) => {
      jest.spyOn(mock, 'schengen').mockRejectedValueOnce(new ApiError('network'));
    });

    expect(await screen.findByTestId('crossings-load-error')).toHaveTextContent('No connection. Try again.', { exact: false });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByTestId('usage-days')).toHaveTextContent('87/90');
    expect(screen.queryByTestId('crossings-load-error')).not.toBeOnTheScreen();
  });
});

describe('EU crossings modal: undo', () => {
  async function tightEntryUlid(api: MockApi): Promise<string> {
    return (await api.schengen()).crossings.find((c) => c.can_undo)!.ulid;
  }

  it('asks the server which crossings go, confirms one crossing, and undoes it only after confirm', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api, queryClient } = await renderCrossingRoutes('schengen_tight');
    const ulid = await tightEntryUlid(api);
    const plan = jest.spyOn(api, 'crossingRemovalPlan');
    const undo = jest.spyOn(api, 'undoCrossing');
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await fireEvent.press(await screen.findByTestId(`undo-${ulid}`));

    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(plan).toHaveBeenCalledWith(ulid);
    const { title, message, buttons } = lastAlert(alert);
    expect(title).toBe('Undo this crossing?');
    expect(message).toMatch(/^Entered · (\d{1,2} \w{3}, )?\d{2}:\d{2}$/);
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Undo']);
    expect(undo).not.toHaveBeenCalled();

    buttons[1].onPress!();

    await waitFor(() => expect(undo).toHaveBeenCalledWith(ulid));
    await waitFor(() => expect(screen.queryByTestId(`crossing-${ulid}`)).not.toBeOnTheScreen());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schengen'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['cabin'] });
  });

  it('Cancel does not undo', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderCrossingRoutes('schengen_tight');
    const undo = jest.spyOn(api, 'undoCrossing');

    await fireEvent.press(await screen.findByTestId(`undo-${await tightEntryUlid(api)}`));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    const cancel = lastAlert(alert).buttons[0];
    expect(cancel.style).toBe('cancel');
    cancel.onPress?.();

    expect(undo).not.toHaveBeenCalled();
    expect(screen.getAllByTestId(/^crossing-/)).toHaveLength(7);
  });

  it('two crossings in the plan: the confirm says the whole stay goes, and undo is called for the tapped one', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const entered = crossing(1, 'enter', '2026-11-20T10:00:00Z', { can_undo: true });
    const exited = crossing(2, 'exit', '2026-11-22T08:30:00Z', { occurred_timezone: null });
    const { api } = await renderCrossingRoutes('on_the_road', '/crossings', (mock) => {
      void withSchengen(mock, { crossings: [entered, exited] });
      jest.spyOn(mock, 'crossingRemovalPlan').mockResolvedValue([exited, entered]);
    });
    const undo = jest.spyOn(api, 'undoCrossing');

    await fireEvent.press(await screen.findByTestId(`undo-${entered.ulid}`));

    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(lastAlert(alert).message).toBe('This removes the whole stay: entered 20 Nov, 11:00, exited 22 Nov, 09:30.');
    lastAlert(alert).buttons[1].onPress!();
    await waitFor(() => expect(undo).toHaveBeenCalledWith(entered.ulid));
  });

  it('a whole stay just added (mock as the server): undoing its entry asks once and removes both rows', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderCrossingRoutes('on_the_road', '/crossings', (mock) => {
      void mock.addCrossing({ kind: 'stay', entered_at: '2026-11-20T10:00:00.000Z', exited_at: '2026-11-22T08:30:00.000Z' });
    });
    const added = (await api.schengen()).crossings.filter((c) => c.can_undo);
    expect(added).toHaveLength(2);
    const entry = added.find((c) => c.direction === 'enter')!;
    const exit = added.find((c) => c.direction === 'exit')!;

    await fireEvent.press(await screen.findByTestId(`undo-${entry.ulid}`));

    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(lastAlert(alert).message).toBe('This removes the whole stay: entered 20 Nov, 11:00, exited 22 Nov, 09:30.');
    lastAlert(alert).buttons[1].onPress!();

    await waitFor(() => expect(screen.queryByTestId(`crossing-${entry.ulid}`)).not.toBeOnTheScreen());
    expect(screen.queryByTestId(`crossing-${exit.ulid}`)).not.toBeOnTheScreen();
    expect(screen.getAllByTestId(/^crossing-/)).toHaveLength(6);
  });

  it('a failed removal plan shows the translated error and no confirm', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderCrossingRoutes('schengen_tight', '/crossings', (mock) => {
      jest.spyOn(mock, 'crossingRemovalPlan').mockRejectedValue(new ApiError('crossing.undo_expired'));
    });

    await fireEvent.press(await screen.findByTestId(`undo-${await tightEntryUlid(api)}`));

    expect(await screen.findByTestId('crossings-error')).toHaveTextContent('This crossing can no longer be undone. Ask your carrier to correct it.');
    expect(screen.getAllByText('This crossing can no longer be undone. Ask your carrier to correct it.')).toHaveLength(1);
    expect(alert).not.toHaveBeenCalled();
  });

  it('a failed undo shows the translated error and keeps the crossing', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderCrossingRoutes('schengen_tight', '/crossings', (mock) => {
      jest.spyOn(mock, 'undoCrossing').mockRejectedValue(new ApiError('network'));
    });
    const ulid = await tightEntryUlid(api);

    await fireEvent.press(await screen.findByTestId(`undo-${ulid}`));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    lastAlert(alert).buttons[1].onPress!();

    expect(await screen.findByTestId('crossings-error')).toHaveTextContent('No connection. Try again.');
    expect(screen.getAllByText('No connection. Try again.')).toHaveLength(1);
    expect(screen.getByTestId(`crossing-${ulid}`)).toBeOnTheScreen();
  });

  it('a second Undo tap while the first is being confirmed does nothing; after Cancel, Undo works again', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderCrossingRoutes('schengen_tight');
    const plan = jest.spyOn(api, 'crossingRemovalPlan');
    const button = await screen.findByTestId(`undo-${await tightEntryUlid(api)}`);

    await fireEvent.press(button);
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    await fireEvent.press(button);
    expect(plan).toHaveBeenCalledTimes(1);

    lastAlert(alert).buttons[0].onPress!();
    await fireEvent.press(button);
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
    expect(plan).toHaveBeenCalledTimes(2);
  });
});

describe('EU crossings modal: close', () => {
  it('the X in the header closes the modal, is labeled „Zatvori” in Serbian and has no text button', async () => {
    setLocale('sr');
    const { getPathname } = await renderCrossingRoutes('on_the_road', '/');
    await fireEvent.press(await screen.findByTestId('schengen-badge'));
    await screen.findByTestId('usage-card');
    expect(getPathname()).toBe('/crossings');

    expect(screen.queryByText('Zatvori')).toBeNull();
    expect(screen.getByLabelText('Zatvori')).toBe(screen.getByTestId('close-crossings'));
    await fireEvent.press(screen.getByTestId('close-crossings'));

    await waitFor(() => expect(getPathname()).toBe('/'));
  });
});

describe('Add crossing sheet', () => {
  async function openSheet(scenario: 'on_the_road' | 'schengen_tight', prepare?: (api: MockApi) => void) {
    const rendered = await renderCrossingRoutes(scenario, '/crossings', prepare);
    await fireEvent.press(await screen.findByTestId('add-crossing'));
    await screen.findByTestId('send-crossing');
    return rendered;
  }

  function optionOrder(): string[] {
    return screen.getAllByTestId(/^option-/).map((node) => node.props.testID);
  }

  it('lists the options the server allows, Whole stay first', async () => {
    await openSheet('on_the_road');
    expect(optionOrder()).toEqual(['option-stay', 'option-enter']);
    expect(within(screen.getByTestId('option-stay')).getByText('Whole stay')).toBeOnTheScreen();
    expect(within(screen.getByTestId('option-enter')).getByText('Entered')).toBeOnTheScreen();
  });

  it('schengen_tight: Whole stay and Exited', async () => {
    await openSheet('schengen_tight');
    expect(optionOrder()).toEqual(['option-stay', 'option-exit']);
    expect(within(screen.getByTestId('option-exit')).getByText('Exited')).toBeOnTheScreen();
  });

  it('whole stay: Send stays disabled until both dates are set, then sends both instants', async () => {
    const { api, getPathname } = await openSheet('on_the_road');
    const add = jest.spyOn(api, 'addCrossing');
    const entered = new Date('2026-11-10T08:00:00Z');
    const exited = new Date('2026-11-12T17:30:00Z');

    expect(screen.getByTestId('send-crossing')).toBeDisabled();
    expect(within(screen.getByTestId('crossing-at')).getByText('Not set')).toBeOnTheScreen();
    expect(screen.getByText('Entered (your time)')).toBeOnTheScreen();
    expect(screen.getByText('Exited (your time)')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('crossing-at'));
    await fireEvent(screen.getByTestId('crossing-at-picker'), 'valueChange', {}, entered);
    expect(screen.getByTestId('crossing-at')).toHaveTextContent(/10 Nov, 09:00$/);
    expect(screen.getByTestId('send-crossing')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('crossing-exit-at'));
    await fireEvent(screen.getByTestId('crossing-exit-at-picker'), 'valueChange', {}, exited);
    expect(screen.getByTestId('send-crossing')).toBeEnabled();

    await fireEvent.press(screen.getByTestId('send-crossing'));

    await waitFor(() => expect(add).toHaveBeenCalledWith({ kind: 'stay', entered_at: entered.toISOString(), exited_at: exited.toISOString() }));
    await waitFor(() => expect(getPathname()).toBe('/crossings'));
    await waitFor(() => expect(screen.getAllByTestId(/^crossing-/)).toHaveLength(8));
  });

  it('single entry: asks for one date only and sends it with the direction', async () => {
    const { api } = await openSheet('on_the_road');
    const add = jest.spyOn(api, 'addCrossing');
    const at = new Date('2026-11-15T06:15:00Z');

    expect(screen.getByTestId('crossing-exit-at')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('option-enter'));
    expect(screen.getByText('When (your time)')).toBeOnTheScreen();
    expect(screen.queryByTestId('crossing-exit-at')).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('crossing-at'));
    await fireEvent(screen.getByTestId('crossing-at-picker'), 'valueChange', {}, at);
    await fireEvent.press(screen.getByTestId('send-crossing'));

    await waitFor(() => expect(add).toHaveBeenCalledWith({ kind: 'single', direction: 'enter', at: at.toISOString() }));
  });

  it('schengen_tight: a single exit is sent as exit', async () => {
    const { api } = await openSheet('schengen_tight');
    const add = jest.spyOn(api, 'addCrossing');
    const at = new Date('2026-11-26T05:00:00Z');

    await fireEvent.press(screen.getByTestId('option-exit'));
    await fireEvent.press(screen.getByTestId('crossing-at'));
    await fireEvent(screen.getByTestId('crossing-at-picker'), 'valueChange', {}, at);
    await fireEvent.press(screen.getByTestId('send-crossing'));

    await waitFor(() => expect(add).toHaveBeenCalledWith({ kind: 'single', direction: 'exit', at: at.toISOString() }));
  });

  it('future dates are disabled in the pickers (comfort; the server checks again)', async () => {
    await openSheet('on_the_road');
    const before = Date.now();

    await fireEvent.press(screen.getByTestId('crossing-at'));
    await fireEvent.press(screen.getByTestId('crossing-exit-at'));

    for (const id of ['crossing-at-picker', 'crossing-exit-at-picker']) {
      const max = screen.getByTestId(id).props.maximumDate as Date;
      expect(max.getTime()).toBeGreaterThanOrEqual(before - 1000);
      expect(max.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    }
  });

  it('a server 422 shows as translated text in the sheet, which stays open', async () => {
    const { getPathname } = await openSheet('on_the_road', (api) => {
      jest.spyOn(api, 'addCrossing').mockRejectedValue(new ApiError('crossing.stay_overlaps'));
    });
    await fireEvent.press(screen.getByTestId('crossing-at'));
    await fireEvent.press(screen.getByTestId('crossing-exit-at'));

    await fireEvent.press(screen.getByTestId('send-crossing'));

    expect(await screen.findByTestId('add-crossing-error')).toHaveTextContent('The stay has to fall between an exit and the next entry, with no other crossing inside it.');
    expect(screen.getAllByText('The stay has to fall between an exit and the next entry, with no other crossing inside it.')).toHaveLength(1);
    expect(getPathname()).toBe('/add-crossing');
  });

  it('the X closes the sheet without adding, and there is no Cancel button', async () => {
    const { api, getPathname } = await openSheet('on_the_road');
    const add = jest.spyOn(api, 'addCrossing');

    expect(screen.queryByTestId('cancel-crossing')).toBeNull();
    expect(screen.queryByText('Cancel')).toBeNull();
    await fireEvent.press(screen.getByTestId('close-add-crossing'));

    await waitFor(() => expect(getPathname()).toBe('/crossings'));
    expect(add).not.toHaveBeenCalled();
  });

  it('the X reads „Zatvori” in Serbian', async () => {
    setLocale('sr');
    await openSheet('on_the_road');

    expect(screen.getByLabelText('Zatvori')).toBe(screen.getByTestId('close-add-crossing'));
    expect(screen.queryByText('Otkaži')).toBeNull();
  });

  it('Android: the date dialog is followed by the time dialog', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const open = jest.mocked(DateTimePickerAndroid.open);
    const picked = new Date('2026-11-18T12:45:00Z');
    open.mockImplementation((props) => {
      props.onValueChange?.({} as never, picked);
    });
    await openSheet('on_the_road');

    await fireEvent.press(screen.getByTestId('crossing-at'));

    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[0][0]).toMatchObject({ mode: 'date' });
    expect(open.mock.calls[0][0].maximumDate).toBeInstanceOf(Date);
    expect(open.mock.calls[1][0]).toMatchObject({ mode: 'time' });
    expect(screen.getByTestId('crossing-at')).toHaveTextContent(/18 Nov, 13:45$/);
  });
});

describe('Serbian', () => {
  it('translates the modal and the sheet', async () => {
    setLocale('sr');
    await renderCrossingRoutes('schengen_tight');

    expect(await screen.findByText('Dana u EU')).toBeOnTheScreen();
    expect(screen.getByTestId('usage-level')).toHaveTextContent('Ostaje malo dana');
    expect(screen.getByTestId('usage-left')).toHaveTextContent('Iskorišćeno 87 od 90 dana, ostalo 3.');
    expect(screen.getByText('Poništi')).toBeOnTheScreen();
    expect(screen.getAllByText('Ušao').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByTestId('add-crossing'));
    expect(await screen.findByText('Ceo boravak')).toBeOnTheScreen();
    expect(screen.getByText('Ušao (po vašem vremenu)')).toBeOnTheScreen();
    expect(screen.getAllByText('Nije podešeno')).toHaveLength(2);
  });

  it.each([
    'Days in the EU', ':used of :limit days used, :left left.', 'Counting window: :from – :to', 'Plenty of days left', 'Keep an eye on it', 'Running low',
    'Over the limit', 'Entered', 'Exited', 'Undo', 'Undo this crossing?', 'This removes the whole stay: entered :entered, exited :exited.', 'Whole stay',
    'No crossings yet.', 'Add a crossing', 'Add a crossing you forgot to record. Ask your carrier to correct a mistake.', 'Direction', 'Entered (your time)',
    'Exited (your time)', 'When (your time)', 'Not set', 'Close', 'Crossing added.', 'Crossing removed.', 'Crossings',
  ])('has Serbian for „%s”', (key) => {
    expect((sr as Record<string, string>)[key]).toBeTruthy();
  });
});
