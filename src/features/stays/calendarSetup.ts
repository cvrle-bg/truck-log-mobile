import LocaleConfig from 'xdate';
import type { Theme } from 'react-native-calendars/src/types';

import type { Locale } from '@/i18n/t';
import { useT } from '@/i18n/useT';
import type { Palette } from '@/ui/theme';

/**
 * Month and day names for the stays calendar (`react-native-calendars`), in the app's two languages. They live in
 * xdate, the library's date package (its `LocaleConfig`), imported directly so the library's main file is not; it
 * keeps one global locale, so the calendar is keyed by the returned locale to re-render after a language switch.
 * Its day test IDs are `${testID}.day_YYYY-MM-DD`; the header's are `${testID}.header.title` and
 * `${testID}.header.dayName_<short name>`.
 */
LocaleConfig.locales.sr = {
  monthNames: ['januar', 'februar', 'mart', 'april', 'maj', 'jun', 'jul', 'avgust', 'septembar', 'oktobar', 'novembar', 'decembar'],
  monthNamesShort: ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'avg', 'sep', 'okt', 'nov', 'dec'],
  dayNames: ['nedelja', 'ponedeljak', 'utorak', 'sreda', 'četvrtak', 'petak', 'subota'],
  dayNamesShort: ['ne', 'po', 'ut', 'sr', 'če', 'pe', 'su'],
  today: '', // the phone's today is not the driver's: the server's `window_end` is
};
LocaleConfig.locales.en = {
  monthNames: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  monthNamesShort: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  dayNames: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  dayNamesShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  today: '',
};

/** Points the library's one global locale at `locale` (the same for a given language, so safe on every render). */
function applyCalendarLocale(locale: Locale): Locale {
  LocaleConfig.defaultLocale = locale;
  return locale;
}

/** Sets the calendar's names to the app language and returns it (use it as the calendar's `key`). */
export function useCalendarLocale(): Locale {
  return applyCalendarLocale(useT().locale);
}

/** The calendar in the app's colors, light or dark. The library types colors as strings; native colors work too. */
export function calendarTheme(colors: Palette): Theme {
  const c = (value: Palette[keyof Palette]) => value as string;
  return {
    calendarBackground: c(colors.card),
    monthTextColor: c(colors.text),
    textSectionTitleColor: c(colors.secondaryText),
    dayTextColor: c(colors.text),
    textDisabledColor: c(colors.secondaryText),
    todayTextColor: c(colors.text),
    arrowColor: c(colors.text),
    textMonthFontWeight: '600',
    textDayFontSize: 17,
  };
}
