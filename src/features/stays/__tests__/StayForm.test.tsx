import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { useSchengen } from '@/api/queries';
import type { EuStay, Schengen } from '@/api/types';
import { setLocale } from '@/i18n/t';
import { renderWithProviders } from '@/test/renderWithProviders';

import { StayForm } from '../StayForm';

const KEEP_REAL = ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const;

/** Only the clock is fixed: 26.11.2026, 13:00 in Belgrade. */
function clockAt(iso: string): void {
  jest.useFakeTimers({ now: new Date(iso), doNotFake: [...KEEP_REAL] });
}

beforeEach(() => clockAt('2026-11-26T12:00:00Z'));
afterEach(() => {
  jest.useRealTimers();
  setLocale('en');
});

function Host({ editing: initial = null }: { editing?: EuStay | null }) {
  const { data } = useSchengen();
  const [editing, setEditing] = useState(initial);
  return data ? <StayForm schengen={data} editing={editing} onDone={() => setEditing(null)} /> : null;
}

/** A mock playing the server; `prepare` may add stays or change the answer before anything renders. */
async function renderForm(prepare?: (api: MockApi) => Promise<void> | void, editing: EuStay | null = null) {
  const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
  await prepare?.(api);
  const result = await renderWithProviders(<Host editing={editing} />, { api });
  await screen.findByTestId('stay-field');
  return Object.assign(result, { api });
}

async function withSchengen(api: MockApi, changes: Partial<Schengen>): Promise<void> {
  const changed = { ...(await api.schengen()), ...changes };
  jest.spyOn(api, 'schengen').mockResolvedValue(changed);
}

const day = (d: string) => screen.getByTestId(`stay-calendar.day_${d}`);
/** The calendar's arrows are hidden from screen readers (the header is one adjustable element), so they are found hidden. */
const press = async (testID: string) => fireEvent.press(screen.getByTestId(testID, { includeHiddenElements: true }));
const openCalendar = () => press('stay-field');

function stay(ulid: string, entered_on: string | null, exited_on: string | null, extra: Partial<EuStay> = {}): EuStay {
  return {
    ulid, entered_on, exited_on, entered_time: null, exited_time: null, open: exited_on === null, days: null, past_window: false,
    can_change_entry: false, can_change_exit: false, can_remove: false, ...extra,
  };
}

describe('stays form: adding', () => {
  it('one tap is the entry and the exit of that day; nothing is sent before Add', async () => {
    const { api } = await renderForm();
    const add = jest.spyOn(api, 'addStay');
    await openCalendar();
    await fireEvent.press(day('2026-11-26'));
    expect(screen.getByTestId('stay-field')).toHaveTextContent('26.11.2026 – 26.11.2026');
    expect(add).not.toHaveBeenCalled();
    await press('stay-add');
    await waitFor(() => expect(add).toHaveBeenCalledWith({ entered_on: '2026-11-26', exited_on: '2026-11-26' }));
  });

  it('two taps make from–to, also backwards, and close the calendar', async () => {
    await renderForm();
    await openCalendar();
    await fireEvent.press(day('2026-11-20'));
    await fireEvent.press(day('2026-11-17'));
    expect(screen.getByTestId('stay-field')).toHaveTextContent('17.11.2026 – 20.11.2026');
    expect(screen.queryByTestId('stay-calendar')).toBeNull();
  });

  it('locks the days inside a recorded stay, not its boundary day', async () => {
    await renderForm();
    await openCalendar();
    expect(day('2026-11-15')).toBeDisabled();
    expect(day('2026-11-16')).not.toBeDisabled();
  });

  it('"Still in the EU": one tap is only the entry', async () => {
    const { api } = await renderForm();
    const add = jest.spyOn(api, 'addStay');
    await openCalendar();
    await fireEvent(screen.getByTestId('stay-still-in-eu'), 'valueChange', true);
    await fireEvent.press(day('2026-11-20'));
    expect(screen.getByTestId('stay-field')).toHaveTextContent('20.11.2026 – still in the EU');
    await press('stay-add');
    await waitFor(() => expect(add).toHaveBeenCalledWith({ entered_on: '2026-11-20', exited_on: null }));
  });

  it('"Still in the EU" is not offered for an entry before a recorded stay', async () => {
    await renderForm();
    await openCalendar();
    await press('stay-calendar.header.leftArrow');
    await press('stay-calendar.header.leftArrow');
    await fireEvent.press(day('2026-09-20'));
    expect(screen.queryByTestId('stay-still-in-eu')).toBeNull();
  });

  it('Add pressed twice quickly sends one stay', async () => {
    const { api } = await renderForm();
    let answer = () => {};
    const add = jest.spyOn(api, 'addStay').mockImplementation(() => new Promise<void>((resolve) => (answer = resolve)));
    await openCalendar();
    await fireEvent.press(day('2026-11-26'));
    await press('stay-add');
    await press('stay-add');
    expect(add).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    await screen.findByText('Stay added.');
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('a new driver without stays: the form works and "Still in the EU" is offered', async () => {
    const { api } = await renderForm(async (a) => withSchengen(a, { stays: [], days_used: 0 }));
    const add = jest.spyOn(api, 'addStay').mockResolvedValue();
    await openCalendar();
    expect(screen.getByTestId('stay-still-in-eu')).toBeTruthy();
    await fireEvent.press(day('2026-11-10'));
    await press('stay-add');
    await waitFor(() => expect(add).toHaveBeenCalledWith({ entered_on: '2026-11-10', exited_on: '2026-11-10' }));
  });
});

describe('stays form: the server day, not the phone day', () => {
  it('00:30 in Belgrade, the server still says 26.11.: 27.11. is locked', async () => {
    clockAt('2026-11-26T23:30:00Z');
    await renderForm(async (a) => withSchengen(a, { window_end: '2026-11-26' }));
    await openCalendar();
    expect(day('2026-11-27')).toBeDisabled();
    expect(day('2026-11-26')).not.toBeDisabled();
  });

  it('the phone still on 26.11., the server on 27.11.: 27.11. is free, 28.11. locked', async () => {
    clockAt('2026-11-26T23:30:00Z');
    await renderForm(async (a) => withSchengen(a, { window_end: '2026-11-27' }));
    await openCalendar();
    expect(day('2026-11-27')).not.toBeDisabled();
    expect(day('2026-11-28')).toBeDisabled();
  });
});

describe('stays form: an open stay', () => {
  const openSince20 = async (a: MockApi) => a.addStay({ entered_on: '2026-11-20', exited_on: null });

  it('picks the exit with one tap, then offers a new stay', async () => {
    const { api } = await renderForm(openSince20);
    const open = (await api.schengen()).stays[0];
    const change = jest.spyOn(api, 'changeStay');
    expect(screen.getByText('In the EU since 20.11.2026')).toBeTruthy();
    expect(screen.queryByTestId('stay-still-in-eu')).toBeNull();
    await openCalendar();
    expect(day('2026-11-19')).toBeDisabled();
    await fireEvent.press(day('2026-11-22'));
    expect(screen.getByTestId('stay-field')).toHaveTextContent('20.11.2026 – 22.11.2026');
    await press('stay-save-exit');
    await waitFor(() => expect(change).toHaveBeenCalledWith(open.ulid, { entered_on: '2026-11-20', exited_on: '2026-11-22' }));
    expect(await screen.findByTestId('stay-add')).toBeTruthy();
    expect(screen.getByText('Exit saved.')).toBeTruthy();
    expect(day('2026-11-21')).toBeDisabled();
    expect(day('2026-11-22')).not.toBeDisabled();
  });

  it('"Add an older stay": nothing after the open entry, no "Still in the EU"', async () => {
    const { api } = await renderForm(openSince20);
    const add = jest.spyOn(api, 'addStay');
    await press('stay-older');
    await openCalendar();
    expect(screen.queryByTestId('stay-still-in-eu')).toBeNull();
    expect(day('2026-11-21')).toBeDisabled();
    await fireEvent.press(day('2026-11-20'));
    await fireEvent.press(day('2026-11-18'));
    await press('stay-add');
    await waitFor(() => expect(add).toHaveBeenCalledWith({ entered_on: '2026-11-18', exited_on: '2026-11-20' }));
  });
});

describe('stays form: changing a stay', () => {
  const fixedEntry = stay('01KEDIT0000000000000000000', '2026-11-18', '2026-11-20', { can_change_exit: true });

  it('with only the exit changeable, the entry stays and one tap moves the exit', async () => {
    const { api } = await renderForm(async (a) => withSchengen(a, { stays: [fixedEntry, ...(await a.schengen()).stays] }), fixedEntry);
    const change = jest.spyOn(api, 'changeStay').mockResolvedValue();
    expect(screen.getByTestId('stay-field')).toHaveTextContent('18.11.2026 – 20.11.2026');
    await openCalendar();
    expect(day('2026-11-17')).toBeDisabled();
    await fireEvent.press(day('2026-11-24'));
    expect(screen.getByTestId('stay-field')).toHaveTextContent('18.11.2026 – 24.11.2026');
    await press('stay-save');
    await waitFor(() => expect(change).toHaveBeenCalledWith(fixedEntry.ulid, { entered_on: '2026-11-18', exited_on: '2026-11-24' }));
    expect(await screen.findByTestId('stay-add')).toBeTruthy();
  });

  it('Cancel leaves the change without sending', async () => {
    const { api } = await renderForm(async (a) => withSchengen(a, { stays: [fixedEntry, ...(await a.schengen()).stays] }), fixedEntry);
    const change = jest.spyOn(api, 'changeStay');
    await press('stay-cancel');
    expect(await screen.findByTestId('stay-add')).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
  });

  it('a stay changed meanwhile: the text shows and the form leaves the change', async () => {
    const { api } = await renderForm(async (a) => withSchengen(a, { stays: [fixedEntry, ...(await a.schengen()).stays] }), fixedEntry);
    jest.spyOn(api, 'changeStay').mockRejectedValue(new ApiError('crossing.not_allowed'));
    await openCalendar();
    await fireEvent.press(day('2026-11-24'));
    await press('stay-save');
    expect(await screen.findByText('This stay changed in the meantime.')).toBeTruthy();
    expect(screen.getByTestId('stay-add')).toBeTruthy();
  });
});

describe('stays form: refusals', () => {
  it.each([
    [new ApiError('crossing.in_future'), 'The date cannot be in the future.'],
    [new ApiError('crossing.stay_overlaps', { entered: '2026-10-10', exited: '2026-11-16' }), 'This overlaps the stay 10.10.2026 – 16.11.2026.'],
    [new ApiError('crossing.undo_expired'), 'This stay can no longer be changed. Ask your carrier to correct it.'],
  ])('%s shows its text in the form', async (error, text) => {
    const { api } = await renderForm();
    jest.spyOn(api, 'addStay').mockRejectedValue(error);
    await openCalendar();
    await fireEvent.press(day('2026-11-26'));
    await press('stay-add');
    expect(await screen.findByTestId('stay-error')).toHaveTextContent(text);
  });

  it('a later stay: the text goes under the field', async () => {
    const { api } = await renderForm();
    jest.spyOn(api, 'addStay').mockRejectedValue(new ApiError('crossing.after_also_entry'));
    await openCalendar();
    await fireEvent.press(day('2026-11-26'));
    await press('stay-add');
    expect(await screen.findByTestId('stay-field-error')).toHaveTextContent('A later stay exists, so this one needs an exit.');
  });
});

describe('stays form: after the review', () => {
  const openSince20 = async (a: MockApi) => a.addStay({ entered_on: '2026-11-20', exited_on: null });
  const title = () => screen.getByTestId('stay-calendar.header.title', { includeHiddenElements: true });

  /** Two months back to September 2026, where the base stay 18.08.–06.09. locks 01.09. */
  async function toSeptember() {
    await openCalendar();
    await press('stay-calendar.header.leftArrow');
    await press('stay-calendar.header.leftArrow');
  }

  it('reopened after browsing to another month: the calendar shows that month, with its locks', async () => {
    await renderForm();
    await toSeptember();
    await fireEvent.press(day('2026-09-20'));
    await fireEvent.press(day('2026-09-22'));
    expect(screen.queryByTestId('stay-calendar')).toBeNull();
    await openCalendar();
    expect(title()).toHaveTextContent('September 2026');
    expect(day('2026-09-01')).toBeDisabled();
  });

  it('a language switch after browsing keeps the month shown, with its locks', async () => {
    await renderForm();
    await toSeptember();
    await act(async () => setLocale('sr'));
    expect(title()).toHaveTextContent('septembar 2026');
    expect(day('2026-09-01')).toBeDisabled();
  });

  it('"Add an older stay" and back: days picked there are not sent as the exit', async () => {
    await renderForm(openSince20);
    await press('stay-older');
    await openCalendar();
    await fireEvent.press(day('2026-11-18'));
    await fireEvent.press(day('2026-11-20'));
    await press('stay-cancel');
    expect(screen.getByTestId('stay-field')).toHaveTextContent('Choose the days');
    expect(screen.getByTestId('stay-save-exit')).toBeDisabled();
  });

  it('an exit picked, then "Add an older stay": the exit is not taken along', async () => {
    await renderForm(openSince20);
    await openCalendar();
    await fireEvent.press(day('2026-11-22'));
    await press('stay-older');
    expect(screen.getByTestId('stay-field')).toHaveTextContent('Choose the days');
    expect(screen.getByTestId('stay-add')).toBeDisabled();
  });

  it('"Still in the EU" is not offered when the exit may not change', async () => {
    const fixedExit = stay('01KEDIT1000000000000000000', '2026-11-18', '2026-11-20', { can_change_entry: true });
    await renderForm(async (a) => withSchengen(a, { stays: [fixedExit, ...(await a.schengen()).stays] }), fixedExit);
    await openCalendar();
    expect(screen.queryByTestId('stay-still-in-eu')).toBeNull();
  });

  it('Save exit pressed twice quickly sends one change', async () => {
    const { api } = await renderForm(openSince20);
    let answer = () => {};
    const change = jest.spyOn(api, 'changeStay').mockImplementation(() => new Promise<void>((resolve) => (answer = resolve)));
    await openCalendar();
    await fireEvent.press(day('2026-11-22'));
    await press('stay-save-exit');
    await press('stay-save-exit');
    expect(change).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    await screen.findByText('Exit saved.');
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('Save pressed twice quickly sends one change', async () => {
    const fixedEntry = stay('01KEDIT2000000000000000000', '2026-11-18', '2026-11-20', { can_change_exit: true });
    const { api } = await renderForm(async (a) => withSchengen(a, { stays: [fixedEntry, ...(await a.schengen()).stays] }), fixedEntry);
    let answer = () => {};
    const change = jest.spyOn(api, 'changeStay').mockImplementation(() => new Promise<void>((resolve) => (answer = resolve)));
    await openCalendar();
    await fireEvent.press(day('2026-11-24'));
    await press('stay-save');
    await press('stay-save');
    expect(change).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    await screen.findByText('Stay saved.');
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('a refusal goes away when the driver cancels the change', async () => {
    const fixedEntry = stay('01KEDIT3000000000000000000', '2026-11-18', '2026-11-20', { can_change_exit: true });
    const { api } = await renderForm(async (a) => withSchengen(a, { stays: [fixedEntry, ...(await a.schengen()).stays] }), fixedEntry);
    jest.spyOn(api, 'changeStay').mockRejectedValue(new ApiError('crossing.undo_expired'));
    await openCalendar();
    await fireEvent.press(day('2026-11-24'));
    await press('stay-save');
    await screen.findByTestId('stay-error');
    await press('stay-cancel');
    expect(screen.queryByTestId('stay-error')).toBeNull();
  });
});

describe('stays form: Serbian', () => {
  it('reads in Serbian', async () => {
    setLocale('sr');
    await renderForm(async (a) => a.addStay({ entered_on: '2026-11-20', exited_on: null }));
    expect(screen.getByText('U EU od 20.11.2026')).toBeTruthy();
    expect(screen.getByText('Dodaj stariji boravak')).toBeTruthy();
    expect(screen.getByTestId('stay-field')).toHaveTextContent('Izaberite dane');
    await act(async () => setLocale('en'));
    expect(screen.getByText('In the EU since 20.11.2026')).toBeTruthy();
  });
});
