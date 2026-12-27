import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { ApiError } from '@/api/errors';
import type { MockApi } from '@/api/mock/MockApi';
import type { EuStay, Schengen } from '@/api/types';
import sr from '@/i18n/sr.json';
import { setLocale } from '@/i18n/t';
import { renderCrossingRoutes } from '@/test/renderCrossingRoutes';
import { palette } from '@/ui/theme';

const colors = palette('ios', 'light');

/** Only the calendar is fixed (26 Nov 2026, 13:00 in Belgrade); timers stay real. */
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-11-26T12:00:00Z'),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
});
afterEach(() => {
  jest.useRealTimers();
  setLocale('en');
});

/** Makes `api.schengen()` answer the real scenario data with `changes` applied. */
async function withSchengen(api: MockApi, changes: Partial<Schengen>): Promise<Schengen> {
  const changed = { ...(await api.schengen()), ...changes };
  jest.spyOn(api, 'schengen').mockResolvedValue(changed);
  return changed;
}

function lastAlert(spy: jest.SpyInstance) {
  const [title, message, buttons] = spy.mock.calls[spy.mock.calls.length - 1];
  return { title: title as string, message: message as string | undefined, buttons: buttons as { text: string; style?: string; onPress?: () => void }[] };
}

function stay(n: number, entered_on: string | null, exited_on: string | null, extra: Partial<EuStay> = {}): EuStay {
  return {
    ulid: `01KSTAY${String(n).padStart(2, '0')}`.padEnd(26, '0'), entered_on, exited_on, entered_time: null, exited_time: null,
    open: exited_on === null, days: null, past_window: false, can_change_entry: false, can_change_exit: false, can_remove: false, ...extra,
  };
}

const OPEN = stay(1, '2026-11-02', null, { entered_time: '14:32', days: 25, can_change_exit: true });
const FRESH = stay(2, '2026-10-12', '2026-10-18', { days: 7, can_change_entry: true, can_change_exit: true, can_remove: true });
const NO_ENTRY = stay(3, null, '2026-09-10', { open: false });
const LAST_YEAR = stay(4, '2025-12-30', '2026-01-02', { days: 4, past_window: true });
const STAYS = [OPEN, FRESH, NO_ENTRY, LAST_YEAR];

const rowText = (s: EuStay) => screen.getByTestId(`stay-text-${s.ulid}`);

describe('EU crossings modal: usage card', () => {
  it('on_the_road: days used, left, level and the counting window from the server, neutral color', async () => {
    await renderCrossingRoutes('on_the_road');

    expect(await screen.findByTestId('usage-days')).toHaveTextContent('78/90');
    expect(screen.getByTestId('usage-days')).toHaveStyle({ color: colors.text });
    expect(screen.getByTestId('usage-level')).toHaveTextContent('Keep an eye on it');
    expect(screen.getByTestId('usage-left')).toHaveTextContent('78 of 90 days used, 12 left.');
    expect(screen.getByTestId('usage-window')).toHaveTextContent(/^Counting window: \d{1,2} \w{3} – \d{1,2} \w{3}$/);
  });

  it('schengen_tight: red, 87/90 and 3 left', async () => {
    await renderCrossingRoutes('schengen_tight');

    expect(await screen.findByTestId('usage-days')).toHaveTextContent('87/90');
    expect(screen.getByTestId('usage-days')).toHaveStyle({ color: colors.danger });
    expect(screen.getByTestId('usage-level')).toHaveTextContent('Running low');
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

describe('EU crossings modal: stays', () => {
  it('lists stays newest first with their days, the border clock time, a missing entry and an earlier year', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => void withSchengen(api, { stays: STAYS }));

    await screen.findByTestId(`stay-${OPEN.ulid}`);
    expect(screen.getAllByTestId(/^stay-01KSTAY/).map((row) => row.props.testID)).toEqual(STAYS.map((s) => `stay-${s.ulid}`));
    expect(rowText(OPEN)).toHaveTextContent('02.11. 14:32 – still in the EU · 25 days');
    expect(rowText(FRESH)).toHaveTextContent('12.10. – 18.10. · 7 days');
    expect(rowText(NO_ENTRY)).toHaveTextContent('— – 10.09.');
    expect(rowText(LAST_YEAR)).toHaveTextContent('30.12.2025 – 02.01. · 4 days');
  });

  it('a stay out of the 180 days is dimmed', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => void withSchengen(api, { stays: STAYS }));

    expect(await screen.findByTestId(`stay-text-${LAST_YEAR.ulid}`)).toHaveStyle({ color: colors.secondaryText });
    expect(rowText(FRESH)).toHaveStyle({ color: colors.text });
  });

  it('the pencil only where a side may change, the trash only where it may go', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => void withSchengen(api, { stays: STAYS }));

    await screen.findByTestId(`stay-${OPEN.ulid}`);
    expect(screen.getAllByTestId(/^edit-/).map((b) => b.props.testID)).toEqual([`edit-${OPEN.ulid}`, `edit-${FRESH.ulid}`]);
    expect(screen.getAllByTestId(/^remove-/).map((b) => b.props.testID)).toEqual([`remove-${FRESH.ulid}`]);
  });

  it('says so when there are no stays, and the form still works', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => void withSchengen(api, { stays: [], days_used: 0 }));

    expect(await screen.findByTestId('stays-empty')).toHaveTextContent('No stays yet.');
    expect(screen.getByTestId('stay-add')).toBeOnTheScreen();
  });

  it('the old add sheet and Undo are gone', async () => {
    await renderCrossingRoutes('schengen_tight');

    await screen.findByTestId('usage-card');
    expect(screen.queryByTestId('add-crossing')).toBeNull();
    expect(screen.queryAllByTestId(/^undo-/)).toHaveLength(0);
    expect(screen.queryByText('Undo')).toBeNull();
  });

  it('opens from the Schengen badge', async () => {
    const { getPathname } = await renderCrossingRoutes('schengen_tight', '/');

    await fireEvent.press(await screen.findByTestId('schengen-badge'));

    await waitFor(() => expect(getPathname()).toBe('/crossings'));
    expect(await screen.findByTestId('usage-days')).toHaveTextContent('87/90');
  });
});

describe('EU crossings modal: the pencil', () => {
  it('opens the form on the stay and saves new days', async () => {
    const { api } = await renderCrossingRoutes('on_the_road', '/crossings', (mock) => {
      void mock.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-20' });
    });
    const added = (await api.schengen()).stays[0];
    const change = jest.spyOn(api, 'changeStay');

    await fireEvent.press(await screen.findByTestId(`edit-${added.ulid}`));
    expect(screen.getByTestId('stay-field')).toHaveTextContent('18.11.2026 – 20.11.2026');
    await fireEvent.press(screen.getByTestId('stay-field'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-21'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-23'));
    await fireEvent.press(screen.getByTestId('stay-save'));

    await waitFor(() => expect(change).toHaveBeenCalledWith(added.ulid, { entered_on: '2026-11-21', exited_on: '2026-11-23' }));
    expect(await screen.findByText('21.11. – 23.11. · 3 days')).toBeOnTheScreen();
    expect(screen.getByTestId('stay-add')).toBeOnTheScreen();
  });

  it.each([
    [new ApiError('not_found'), 'This stay changed in the meantime.'],
    [new ApiError('crossing.not_allowed'), 'This stay changed in the meantime.'],
  ])('a stay changed meanwhile (%s): the text shows, the list is read again, the form leaves the change', async (error, text) => {
    const { api } = await renderCrossingRoutes('on_the_road', '/crossings', (mock) => {
      void mock.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-20' });
      jest.spyOn(mock, 'changeStay').mockRejectedValue(error);
    });
    const added = (await api.schengen()).stays[0];
    const read = jest.spyOn(api, 'schengen');

    await fireEvent.press(await screen.findByTestId(`edit-${added.ulid}`));
    await fireEvent.press(screen.getByTestId('stay-field'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-21'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-21'));
    await fireEvent.press(screen.getByTestId('stay-save'));

    expect(await screen.findByTestId('stay-error')).toHaveTextContent(text);
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.getByTestId('stay-add')).toBeOnTheScreen();
  });
});

describe('EU crossings modal: the trash', () => {
  async function withFreshStay() {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const rendered = await renderCrossingRoutes('on_the_road', '/crossings', (mock) => {
      void mock.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-20' });
    });
    const added = (await rendered.api.schengen()).stays[0];
    return { ...rendered, alert, added, remove: jest.spyOn(rendered.api, 'removeStay') };
  }

  it('asks before it removes the whole stay; Remove removes it once', async () => {
    const { alert, added, remove, queryClient } = await withFreshStay();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const trash = await screen.findByTestId(`remove-${added.ulid}`);
    await fireEvent.press(trash);
    await fireEvent.press(trash);
    expect(alert).toHaveBeenCalledTimes(1);
    const { title, buttons } = lastAlert(alert);
    expect(title).toBe('Remove the whole stay 18.11. – 20.11.?');
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Remove']);
    expect(remove).not.toHaveBeenCalled();

    await act(async () => buttons[1].onPress!());
    await act(async () => buttons[1].onPress!());

    await waitFor(() => expect(screen.queryByTestId(`stay-${added.ulid}`)).not.toBeOnTheScreen());
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(added.ulid);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schengen'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['cabin'] });
  });

  it('Cancel removes nothing, and the trash works again', async () => {
    const { alert, added, remove } = await withFreshStay();

    await fireEvent.press(await screen.findByTestId(`remove-${added.ulid}`));
    lastAlert(alert).buttons[0].onPress?.();
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByTestId(`stay-${added.ulid}`)).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId(`remove-${added.ulid}`));
    expect(alert).toHaveBeenCalledTimes(2);
  });

  it('a refused removal shows its text', async () => {
    const { alert, added, remove } = await withFreshStay();
    remove.mockRejectedValue(new ApiError('crossing.undo_expired'));

    await fireEvent.press(await screen.findByTestId(`remove-${added.ulid}`));
    await act(async () => lastAlert(alert).buttons[1].onPress!());

    expect(await screen.findByTestId('stays-error')).toHaveTextContent('This stay can no longer be changed. Ask your carrier to correct it.');
    expect(screen.getByTestId(`stay-${added.ulid}`)).toBeOnTheScreen();
  });
});

describe('EU crossings modal: after the review', () => {
  it('the pencil and the trash name their stay for a screen reader', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => void withSchengen(api, { stays: STAYS }));

    expect(await screen.findByLabelText('Change the stay 12.10. – 18.10.')).toBe(screen.getByTestId(`edit-${FRESH.ulid}`));
    expect(screen.getByLabelText('Remove the stay 12.10. – 18.10.')).toBe(screen.getByTestId(`remove-${FRESH.ulid}`));
  });

  it('a server without stays (before TL-015): the counter shows, the list is empty and the form is hidden', async () => {
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => void withSchengen(api, { stays: undefined as unknown as EuStay[] }));

    expect(await screen.findByTestId('usage-days')).toHaveTextContent('78/90');
    expect(screen.getByTestId('stays-empty')).toBeOnTheScreen();
    expect(screen.queryByTestId('stay-form')).toBeNull();
  });

  it('after Save exit the next form opens the calendar, but the pencil opens its stay with the calendar closed', async () => {
    await renderCrossingRoutes('schengen_tight');

    await fireEvent.press(await screen.findByTestId('stay-field'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-26'));
    await fireEvent.press(screen.getByTestId('stay-save-exit'));
    expect(await screen.findByTestId('stay-add')).toBeOnTheScreen();
    expect(screen.getByTestId('stay-calendar')).toBeOnTheScreen();

    await fireEvent.press(screen.getAllByTestId(/^edit-/)[0]);
    expect(await screen.findByTestId('stay-save')).toBeOnTheScreen();
    expect(screen.queryByTestId('stay-calendar')).toBeNull();
  });

  it('a refused removal goes away after the next stay is added', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderCrossingRoutes('on_the_road', '/crossings', (mock) => {
      void mock.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-20' });
    });
    const added = (await api.schengen()).stays[0];
    jest.spyOn(api, 'removeStay').mockRejectedValueOnce(new ApiError('crossing.undo_expired'));

    await fireEvent.press(await screen.findByTestId(`remove-${added.ulid}`));
    await act(async () => lastAlert(alert).buttons[1].onPress!());
    await screen.findByTestId('stays-error');

    await fireEvent.press(screen.getByTestId('stay-field'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-24'));
    await fireEvent.press(screen.getByTestId('stay-add'));
    await screen.findByText('Stay added.');
    expect(screen.queryByTestId('stays-error')).toBeNull();
  });

  it('after Save exit, the pencil and then the trash on that stay: the form is back to adding with the calendar closed', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderCrossingRoutes('schengen_tight');

    await fireEvent.press(await screen.findByTestId('stay-field'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-26'));
    await fireEvent.press(screen.getByTestId('stay-save-exit'));
    expect(await screen.findByTestId('stay-add')).toBeOnTheScreen();
    const exited = (await api.schengen()).stays[0];

    await fireEvent.press(screen.getByTestId(`edit-${exited.ulid}`));
    expect(await screen.findByTestId('stay-save')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId(`remove-${exited.ulid}`));
    await act(async () => lastAlert(alert).buttons[1].onPress!());

    await waitFor(() => expect(screen.queryByTestId(`stay-${exited.ulid}`)).not.toBeOnTheScreen());
    expect(screen.queryByTestId('stay-calendar')).toBeNull();
  });

  it('a refusal stays when the pencil is tapped again on the same stay, with the refused choice', async () => {
    const { api } = await renderCrossingRoutes('on_the_road', '/crossings', (mock) => {
      void mock.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-20' });
      jest.spyOn(mock, 'changeStay').mockRejectedValue(new ApiError('crossing.undo_expired'));
    });
    const added = (await api.schengen()).stays[0];
    const read = jest.spyOn(api, 'schengen');

    await fireEvent.press(await screen.findByTestId(`edit-${added.ulid}`));
    await fireEvent.press(screen.getByTestId('stay-field'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-21'));
    await fireEvent.press(screen.getByTestId('stay-calendar.day_2026-11-23'));
    await fireEvent.press(screen.getByTestId('stay-save'));
    expect(await screen.findByTestId('stay-error')).toHaveTextContent('This stay can no longer be changed. Ask your carrier to correct it.');
    await waitFor(() => expect(read).toHaveBeenCalled());

    await fireEvent.press(screen.getByTestId(`edit-${added.ulid}`));
    expect(screen.getByTestId('stay-error')).toBeOnTheScreen();
    expect(screen.getByTestId('stay-field')).toHaveTextContent('21.11.2026 – 23.11.2026');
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

describe('Serbian', () => {
  it('translates the modal, the rows and the calendar, and follows a language switch', async () => {
    setLocale('sr');
    await renderCrossingRoutes('on_the_road', '/crossings', (api) => void withSchengen(api, { stays: STAYS }));

    expect(await screen.findByText('Dana u EU')).toBeOnTheScreen();
    expect(screen.getByText('Boravci')).toBeOnTheScreen();
    expect(rowText(FRESH)).toHaveTextContent('12.10. – 18.10. · 7 dana');
    expect(rowText(OPEN)).toHaveTextContent('02.11. 14:32 – još u EU · 25 dana');
    expect(screen.getByText('U EU od 02.11.2026')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('stay-field'));
    expect(screen.getByTestId('stay-calendar.header.title', { includeHiddenElements: true })).toHaveTextContent('novembar 2026');
    await act(async () => setLocale('en'));
    expect(screen.getByTestId('stay-calendar.header.title', { includeHiddenElements: true })).toHaveTextContent('November 2026');
    expect(rowText(FRESH)).toHaveTextContent('12.10. – 18.10. · 7 days');
    await act(async () => setLocale('sr'));
    expect(screen.getByTestId('stay-calendar.header.title', { includeHiddenElements: true })).toHaveTextContent('novembar 2026');
  });

  it('says 1 dan and 21 dan', async () => {
    setLocale('sr');
    await renderCrossingRoutes('on_the_road', '/crossings', (api) =>
      void withSchengen(api, { stays: [stay(5, '2026-11-20', '2026-11-20', { days: 1 }), stay(6, '2026-10-01', '2026-10-21', { days: 21 })] }),
    );

    expect(await screen.findByText('20.11. – 20.11. · 1 dan')).toBeOnTheScreen();
    expect(screen.getByText('01.10. – 21.10. · 21 dan')).toBeOnTheScreen();
  });

  it.each([
    'Days in the EU', ':used of :limit days used, :left left.', 'Counting window: :from – :to', 'Plenty of days left', 'Keep an eye on it', 'Running low',
    'Over the limit', 'Close', 'Stays', 'No stays yet.', ':days days', ':days day', 'still in the EU', 'Remove the whole stay :stay?', 'Remove',
    'Stay removed.', 'Change the stay :stay', 'Remove the stay :stay', 'Cancel', 'This overlaps another stay.',
  ])('has Serbian for „%s”', (key) => {
    expect((sr as Record<string, string>)[key]).toBeTruthy();
  });
});
