// The plain calendar only: the package's main file also brings the agenda and the timeline, with all of lodash and moment.
import Calendar from 'react-native-calendars/src/calendar';
import type { MarkedDates } from 'react-native-calendars/src/types';

import type { Day } from '@/api/types';
import { useColors, useScheme } from '@/ui/theme';

import { calendarTheme, useCalendarLocale } from './calendarSetup';

interface StayCalendarProps {
  marked: MarkedDates;
  /** The month it opens on (any day of it), the one `marked` was made for; later months come from the arrows. */
  month: Day;
  today: Day;
  onDayPress: (day: Day) => void;
  onMonthChange: (month: Day) => void;
}

/**
 * One month, Monday first, in the app's language, nothing after the server's today. Its day test IDs are
 * `stay-calendar.day_YYYY-MM-DD`, its arrows `stay-calendar.header.leftArrow` / `rightArrow`. The library reads its
 * names and colors once, so it starts again on a language or light/dark switch, on the month it showed.
 */
export function StayCalendar({ marked, month, today, onDayPress, onMonthChange }: StayCalendarProps) {
  const locale = useCalendarLocale();
  const colors = useColors();
  const scheme = useScheme();
  return (
    <Calendar
      key={`${locale}-${scheme}`}
      testID="stay-calendar"
      current={month}
      firstDay={1}
      maxDate={today}
      markingType="custom"
      markedDates={marked}
      theme={calendarTheme(colors)}
      onDayPress={(d) => onDayPress(d.dateString)}
      onMonthChange={(m) => onMonthChange(m.dateString)}
    />
  );
}
