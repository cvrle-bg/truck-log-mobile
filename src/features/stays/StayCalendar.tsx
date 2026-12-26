import { Calendar } from 'react-native-calendars';
import type { MarkedDates } from 'react-native-calendars/src/types';

import type { Day } from '@/api/types';
import { useColors } from '@/ui/theme';

import { calendarTheme, useCalendarLocale } from './calendarSetup';

interface StayCalendarProps {
  marked: MarkedDates;
  /** The month opened first (any day of it); later months come from the arrows. */
  start: Day;
  today: Day;
  onDayPress: (day: Day) => void;
  onMonthChange: (month: Day) => void;
}

/**
 * One month, Monday first, in the app's language, nothing after the server's today. Its day test IDs are
 * `stay-calendar.day_YYYY-MM-DD`, its arrows `stay-calendar.header.leftArrow` / `rightArrow`.
 */
export function StayCalendar({ marked, start, today, onDayPress, onMonthChange }: StayCalendarProps) {
  const locale = useCalendarLocale();
  const colors = useColors();
  return (
    <Calendar
      key={`${locale}-${start}`}
      testID="stay-calendar"
      current={start}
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
