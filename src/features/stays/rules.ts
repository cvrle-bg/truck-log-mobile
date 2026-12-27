import type { MarkedDates } from 'react-native-calendars/src/types';

import type { Day, EuStay } from '@/api/types';

/**
 * The calendar's rules for a stay in the EU (TL-015, as on the web), without a screen. Days are `YYYY-MM-DD` on the
 * home clock and are compared as text; nothing here reads the phone's clock or zone. Today is the server's
 * `window_end`.
 */

/** The choice in the calendar: `to: null` is an entry only ("Still in the EU"); `waiting` after a first tap. */
export type Selection = { from: Day; to: Day | null; waiting: boolean } | null;

/** What the form does: add a stay (`older` beside an open one), the exit of the open stay, or change a stay. */
export type FormMode = { kind: 'add'; older: boolean } | { kind: 'exit'; open: EuStay } | { kind: 'edit'; stay: EuStay };

/** The end a tap cannot move: the open stay's entry when picking its exit, or the side the driver may not change. */
export type FixedEnd = 'entry' | 'exit' | null;

export interface LockContext {
  stays: EuStay[];
  mode: FormMode;
  today: Day;
  /** The first tap while a second is awaited. */
  first: Day | null;
  stillInEu: boolean;
}

/** Later than any day: the end of a stay that is still open. */
const OPEN_END = '9999-12-31';
const DAY_MS = 86_400_000;

const toUtc = (day: Day): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));

/** `day` moved by `n` days, counted on UTC midnights only (never the phone's zone). */
export function addDays(day: Day, n: number): Day {
  return new Date(toUtc(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** An old exit without an entry occupies only its exit day. */
const startOf = (stay: EuStay): Day => stay.entered_on ?? stay.exited_on ?? OPEN_END;
const endOf = (stay: EuStay): Day => stay.exited_on ?? OPEN_END;

/** The stays the choice must keep clear of: all but the one being changed. */
function others(stays: EuStay[], mode: FormMode): EuStay[] {
  const own = fixedStay(mode)?.ulid;
  return stays.filter((s) => s.ulid !== own);
}

/** The end a tap keeps: the open entry for its exit; when changing, the side the server does not let change. */
export function fixedEnd(mode: FormMode): FixedEnd {
  if (mode.kind === 'exit') {
    return 'entry';
  }
  if (mode.kind === 'add') {
    return null;
  }
  const { stay } = mode;
  if (stay.entered_on !== null && !stay.can_change_entry) {
    return 'entry';
  }
  return stay.can_change_exit ? null : 'exit';
}

/** The stay whose end is fixed, for `tap`. */
export function fixedStay(mode: FormMode): EuStay | undefined {
  return mode.kind === 'exit' ? mode.open : mode.kind === 'edit' ? mode.stay : undefined;
}

/** The day a tap cannot move, when there is one. */
function fixedDay(mode: FormMode): Day | null {
  const fixed = fixedEnd(mode);
  const own = fixedStay(mode);
  return (fixed === 'entry' ? own?.entered_on : fixed === 'exit' ? own?.exited_on : null) ?? null;
}

/** How far the second tap may go from `first` without crossing a recorded stay: its exit below, its entry above. */
export function secondTapLimit(first: Day, stays: EuStay[], mode: FormMode): { min: Day | null; max: Day | null } {
  let min: Day | null = null;
  let max: Day | null = null;
  for (const stay of others(stays, mode)) {
    if (endOf(stay) <= first && (min === null || endOf(stay) > min)) {
      min = endOf(stay);
    }
    if (startOf(stay) >= first && (max === null || startOf(stay) < max)) {
      max = startOf(stay);
    }
  }
  return { min, max };
}

/** The lock test for one context: what does not depend on the day is worked out once, not for each day shown. */
function lockTest({ stays, mode, today, first, stillInEu }: LockContext): (day: Day) => boolean {
  const rest = others(stays, mode);
  const fixed = fixedEnd(mode);
  const own = fixedStay(mode);
  const anchor = first ?? fixedDay(mode);
  const limit = anchor === null ? null : secondTapLimit(anchor, stays, mode);
  return (day) => {
    if (day > today) {
      return true;
    }
    if (rest.some((s) => s.entered_on !== null && day > s.entered_on && day < endOf(s))) {
      return true;
    }
    if (fixed === 'entry' && own?.entered_on && day < own.entered_on) {
      return true;
    }
    if (fixed === 'exit' && own?.exited_on && day > own.exited_on) {
      return true;
    }
    if (limit && ((limit.min !== null && day < limit.min) || (limit.max !== null && day > limit.max))) {
      return true;
    }
    return stillInEu && rest.some((s) => endOf(s) > day);
  };
}

/** Whether a day cannot be tapped now. */
export function isLocked(day: Day, ctx: LockContext): boolean {
  return lockTest(ctx)(day);
}

/** The choice after a tap on `day`. */
export function tap(selection: Selection, day: Day, ctx: { stillInEu: boolean; fixed: FixedEnd; stay?: EuStay }): Selection {
  const { stillInEu, fixed, stay } = ctx;
  if (stillInEu) {
    return { from: fixed === 'entry' && stay?.entered_on ? stay.entered_on : day, to: null, waiting: false };
  }
  if (fixed === 'entry' && stay?.entered_on) {
    return { from: stay.entered_on, to: day, waiting: false };
  }
  if (fixed === 'exit' && stay?.exited_on) {
    return { from: day, to: stay.exited_on, waiting: false };
  }
  if (selection === null || !selection.waiting) {
    return { from: day, to: day, waiting: true };
  }
  const [from, to] = day < selection.from ? [day, selection.from] : [selection.from, day];
  return { from, to, waiting: false };
}

/** "Still in the EU" is offered only for an entry after every recorded stay: a new stay, or a change of the newest. */
export function stillInEuOffered(stays: EuStay[], mode: FormMode, from: Day | null): boolean {
  if (mode.kind === 'exit' || (mode.kind === 'add' && mode.older) || fixedEnd(mode) === 'exit') {
    return false;
  }
  if (mode.kind === 'edit' && stays[0]?.ulid !== mode.stay.ulid) {
    return false;
  }
  return from === null || others(stays, mode).every((s) => endOf(s) <= from);
}

const RADIUS = 16;

/**
 * The marks for the six weeks shown for `month` (Monday first), for `markingType="custom"`: recorded stays
 * underlined, the choice filled with the accent (rounded ends), locked days without a touch.
 */
export function markings(ctx: LockContext, selection: Selection, month: Day, colors: { accent: string; onAccent: string }): MarkedDates {
  const first = `${month.slice(0, 8)}01`;
  const mondayOffset = (new Date(toUtc(first)).getUTCDay() + 6) % 7;
  const start = addDays(first, -mondayOffset);
  const recorded = (day: Day) =>
    ctx.stays.some((s) => (s.entered_on === null ? day === s.exited_on : day >= s.entered_on && day <= (s.exited_on ?? ctx.today)));
  const locked = lockTest(ctx);
  const end = selection ? (selection.to ?? selection.from) : null;
  const marks: MarkedDates = {};
  for (let i = 0; i < 42; i += 1) {
    const day = addDays(start, i);
    const chosen = selection !== null && end !== null && day >= selection.from && day <= end;
    const container = chosen
      ? {
        backgroundColor: colors.accent, borderRadius: 0,
        ...(day === selection.from ? { borderTopLeftRadius: RADIUS, borderBottomLeftRadius: RADIUS } : {}),
        ...(day === end ? { borderTopRightRadius: RADIUS, borderBottomRightRadius: RADIUS } : {}),
      }
      : null;
    marks[day] = {
      ...(locked(day) ? { disabled: true, disableTouchEvent: true } : {}),
      customStyles: {
        ...(container ? { container } : {}),
        text: {
          ...(recorded(day) ? { textDecorationLine: 'underline' as const } : {}),
          ...(chosen ? { color: colors.onAccent } : {}),
        },
      },
    };
  }
  return marks;
}

/** `12.12.2026`, as the web writes a day. */
export function dayLabel(day: Day): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;
}

function endLabel(day: Day | null, time: string | null, currentYear: string): string {
  if (day === null) {
    return '—';
  }
  const full = dayLabel(day);
  const date = day.slice(0, 4) === currentYear ? full.slice(0, 6) : full;
  return time ? `${date} ${time}` : date;
}

/** `12.10. – 18.10.`; the year only outside `currentYear`; the border clock time when set; `openText` while open. */
export function stayLabel(stay: EuStay, currentYear: string, openText = '…'): string {
  const exit = stay.exited_on === null ? openText : endLabel(stay.exited_on, stay.exited_time, currentYear);
  return `${endLabel(stay.entered_on, stay.entered_time, currentYear)} – ${exit}`;
}
