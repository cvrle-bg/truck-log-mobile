import { act, render, screen } from '@testing-library/react-native';
import { Calendar } from 'react-native-calendars';

import { setLocale } from '@/i18n/t';

import { calendarTheme, useCalendarLocale } from '../calendarSetup';
import { palette } from '@/ui/theme';

function Host() {
  const locale = useCalendarLocale();
  return <Calendar key={locale} current="2026-12-01" firstDay={1} testID="cal" theme={calendarTheme(palette('ios', 'light'))} />;
}

afterEach(() => setLocale('en'));

describe('calendar setup', () => {
  it('shows December 2026 in Serbian Latin, Monday first', async () => {
    setLocale('sr');
    await render(<Host />);
    expect(screen.getByTestId('cal.header.title', { includeHiddenElements: true })).toHaveTextContent('decembar 2026');
    expect(screen.getByTestId('cal.header.dayName_po', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getAllByText(/^(po|ne)$/, { includeHiddenElements: true })[0]).toHaveTextContent('po');
  });

  it('follows a language switch while it is shown', async () => {
    setLocale('sr');
    await render(<Host />);
    await act(async () => setLocale('en'));
    expect(screen.getByTestId('cal.header.title', { includeHiddenElements: true })).toHaveTextContent('December 2026');
    expect(screen.getByTestId('cal.header.dayName_Mon', { includeHiddenElements: true })).toBeTruthy();
  });

  it('gives every day a test ID with its date', async () => {
    await render(<Host />);
    expect(screen.getByTestId('cal.day_2026-12-12')).toBeTruthy();
  });

  it("never marks the phone's today: today is the server's day, not the phone's", async () => {
    jest.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z'), doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'queueMicrotask', 'nextTick'] });
    setLocale('sr');
    await render(<Host />);
    expect(screen.queryAllByLabelText(/danas/, { includeHiddenElements: true })).toHaveLength(0);
    expect(calendarTheme(palette('ios', 'light')).todayTextColor).toBe(calendarTheme(palette('ios', 'light')).dayTextColor);
    jest.useRealTimers();
  });
});
