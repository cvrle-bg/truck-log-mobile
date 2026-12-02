import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import * as Haptics from 'expo-haptics';
import { CalendarIdentifier, getCalendars, getLocales, Weekday } from 'expo-localization';

import { haptic } from '@/device/haptics';
import { deviceLocale } from '@/device/locale';
import { deviceTimezone } from '@/device/timezone';

describe('deviceTimezone', () => {
  const calendar = (timeZone: string | null) => ({ calendar: CalendarIdentifier.GREGORIAN, timeZone, uses24hourClock: true, firstWeekday: Weekday.MONDAY });

  it('returns the time zone of the first system calendar', () => {
    jest.mocked(getCalendars).mockReturnValueOnce([calendar('Europe/Vienna')]);

    expect(deviceTimezone()).toBe('Europe/Vienna');
  });

  it('falls back to Europe/Belgrade when the calendar has no time zone', () => {
    jest.mocked(getCalendars).mockReturnValueOnce([calendar(null)]);

    expect(deviceTimezone()).toBe('Europe/Belgrade');
  });

  it('falls back to Europe/Belgrade when there is no calendar', () => {
    jest.mocked(getCalendars).mockReturnValueOnce([] as unknown as ReturnType<typeof getCalendars>);

    expect(deviceTimezone()).toBe('Europe/Belgrade');
  });
});

describe('deviceLocale', () => {
  const locale = (languageCode: string | null) =>
    ({ languageTag: `${languageCode}-RS`, languageCode, regionCode: 'RS', textDirection: 'ltr' }) as ReturnType<typeof getLocales>[number];

  it('is sr when the phone speaks Serbian', () => {
    jest.mocked(getLocales).mockReturnValueOnce([locale('sr')]);

    expect(deviceLocale()).toBe('sr');
  });

  it('is en for any other language, or none', () => {
    jest.mocked(getLocales).mockReturnValueOnce([locale('de')]);
    expect(deviceLocale()).toBe('en');

    jest.mocked(getLocales).mockReturnValueOnce([] as unknown as ReturnType<typeof getLocales>);
    expect(deviceLocale()).toBe('en');
  });
});

describe('haptic', () => {
  it('plays the success notification', () => {
    haptic('success');

    expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Success);
  });

  it('plays the warning notification', () => {
    haptic('warning');

    expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Warning);
  });

  it('plays the selection tick', () => {
    haptic('select');

    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  });

  it('stays silent when the device has no haptics', async () => {
    jest.mocked(Haptics.selectionAsync).mockRejectedValueOnce(new Error('unavailable'));

    expect(() => haptic('select')).not.toThrow();
    await Promise.resolve();
  });
});

let events: LogEvent[] = [];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => removeSink());

describe('haptic logging', () => {
  it('logs a rejection at debug', async () => {
    jest.mocked(Haptics.selectionAsync).mockRejectedValueOnce(new Error('unavailable'));

    haptic('select');
    await new Promise((resolve) => setImmediate(resolve));

    expect(events).toMatchObject([{ severity: 'debug', source: 'os', area: 'device.haptic', error: { message: 'unavailable' } }]);
  });
});
