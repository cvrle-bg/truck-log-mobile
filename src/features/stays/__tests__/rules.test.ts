import type { EuStay } from '@/api/types';

import {
  dayLabel, isLocked, markings, secondTapLimit, stayLabel, stillInEuOffered, tap, type FormMode, type LockContext,
} from '../rules';

function stay(ulid: string, entered_on: string | null, exited_on: string | null, extra: Partial<EuStay> = {}): EuStay {
  return {
    ulid, entered_on, exited_on, entered_time: null, exited_time: null, open: exited_on === null, days: null, past_window: false,
    can_change_entry: true, can_change_exit: true, can_remove: true, ...extra,
  };
}

const S1 = stay('S1', '2026-10-12', '2026-10-18');
const S2 = stay('S2', '2026-11-25', '2026-11-30');
const OPEN = stay('OPEN', '2026-12-12', null);
/** Newest first, as the server sends them. */
const CLOSED = [S2, S1];
const WITH_OPEN = [OPEN, S2, S1];
const TODAY = '2026-12-20';
const ADD: FormMode = { kind: 'add', older: false };

const ctx = (over: Partial<LockContext> = {}): LockContext => ({ stays: CLOSED, mode: ADD, today: TODAY, first: null, stillInEu: false, ...over });

describe('tap', () => {
  it('one tap is the entry and the exit of that day, waiting for a second', () => {
    expect(tap(null, '2026-12-12', { stillInEu: false, fixed: null })).toEqual({ from: '2026-12-12', to: '2026-12-12', waiting: true });
  });

  it('a second tap makes from–to, also backwards', () => {
    const first = tap(null, '2026-12-16', { stillInEu: false, fixed: null });
    expect(tap(first, '2026-12-12', { stillInEu: false, fixed: null })).toEqual({ from: '2026-12-12', to: '2026-12-16', waiting: false });
  });

  it('the same day twice is one day', () => {
    const first = tap(null, '2026-12-12', { stillInEu: false, fixed: null });
    expect(tap(first, '2026-12-12', { stillInEu: false, fixed: null })).toEqual({ from: '2026-12-12', to: '2026-12-12', waiting: false });
  });

  it('a tap after a complete choice starts over', () => {
    expect(tap({ from: '2026-12-12', to: '2026-12-16', waiting: false }, '2026-12-03', { stillInEu: false, fixed: null }))
      .toEqual({ from: '2026-12-03', to: '2026-12-03', waiting: true });
  });

  it('"Still in the EU": one tap is only the entry', () => {
    expect(tap(null, '2026-12-12', { stillInEu: true, fixed: null })).toEqual({ from: '2026-12-12', to: null, waiting: false });
  });

  it('a fixed entry: one tap moves the exit', () => {
    expect(tap(null, '2026-10-20', { stillInEu: false, fixed: 'entry', stay: S1 })).toEqual({ from: '2026-10-12', to: '2026-10-20', waiting: false });
  });

  it('a fixed exit: one tap moves the entry', () => {
    expect(tap(null, '2026-10-10', { stillInEu: false, fixed: 'exit', stay: S1 })).toEqual({ from: '2026-10-10', to: '2026-10-18', waiting: false });
  });

  it('a fixed entry with "Still in the EU" undoes a wrong exit', () => {
    expect(tap(null, '2026-11-25', { stillInEu: true, fixed: 'entry', stay: S2 })).toEqual({ from: '2026-11-25', to: null, waiting: false });
  });
});

describe('isLocked', () => {
  it('locks the days after today (the server day), not today', () => {
    expect(isLocked('2026-12-21', ctx())).toBe(true);
    expect(isLocked('2026-12-20', ctx())).toBe(false);
  });

  it('locks the days inside a stay, not its boundary days', () => {
    expect(isLocked('2026-10-15', ctx())).toBe(true);
    expect(isLocked('2026-10-12', ctx())).toBe(false);
    expect(isLocked('2026-10-18', ctx())).toBe(false);
  });

  it('"Add an older stay" locks everything after the open entry, the entry day is a boundary', () => {
    const older = ctx({ stays: WITH_OPEN, mode: { kind: 'add', older: true } });
    expect(isLocked('2026-12-12', older)).toBe(false);
    expect(isLocked('2026-12-13', older)).toBe(true);
  });

  it('the exit of the open stay: days before its entry locked, after it free up to today', () => {
    const exit = ctx({ stays: WITH_OPEN, mode: { kind: 'exit', open: OPEN } });
    expect(isLocked('2026-12-11', exit)).toBe(true);
    expect(isLocked('2026-10-01', exit)).toBe(true);
    expect(isLocked('2026-12-12', exit)).toBe(false);
    expect(isLocked('2026-12-20', exit)).toBe(false);
  });

  it('editing a stay frees its own days', () => {
    expect(isLocked('2026-10-15', ctx({ mode: { kind: 'edit', stay: S1 } }))).toBe(false);
  });

  it('editing with a fixed entry locks the days before it; with a fixed exit the days after it', () => {
    const entryFixed = { ...S1, can_change_entry: false };
    expect(isLocked('2026-10-11', ctx({ mode: { kind: 'edit', stay: entryFixed } }))).toBe(true);
    expect(isLocked('2026-10-14', ctx({ mode: { kind: 'edit', stay: entryFixed } }))).toBe(false);
    const exitFixed = { ...S1, can_change_exit: false };
    expect(isLocked('2026-10-19', ctx({ mode: { kind: 'edit', stay: exitFixed } }))).toBe(true);
    expect(isLocked('2026-10-05', ctx({ mode: { kind: 'edit', stay: exitFixed } }))).toBe(false);
  });

  it('an old exit without an entry locks nothing', () => {
    const lonely = stay('L', null, '2026-09-10', { open: false });
    expect(isLocked('2026-09-10', ctx({ stays: [lonely] }))).toBe(false);
    expect(isLocked('2026-09-09', ctx({ stays: [lonely] }))).toBe(false);
  });

  it('after the first tap the second may not cross a recorded stay', () => {
    const waiting = ctx({ first: '2026-11-20' });
    expect(isLocked('2026-11-25', waiting)).toBe(false);
    expect(isLocked('2026-12-01', waiting)).toBe(true);
    expect(isLocked('2026-10-18', waiting)).toBe(false);
    expect(isLocked('2026-10-10', waiting)).toBe(true);
  });

  it('"Still in the EU" locks the entries before the last recorded exit', () => {
    const still = ctx({ stillInEu: true });
    expect(isLocked('2026-11-01', still)).toBe(true);
    expect(isLocked('2026-11-30', still)).toBe(false);
    expect(isLocked('2026-12-05', still)).toBe(false);
  });
});

describe('secondTapLimit', () => {
  it('is the exit before the first tap and the entry after it', () => {
    expect(secondTapLimit('2026-11-20', CLOSED, ADD)).toEqual({ min: '2026-10-18', max: '2026-11-25' });
  });

  it('has no end after the last stay', () => {
    expect(secondTapLimit('2026-12-05', CLOSED, ADD)).toEqual({ min: '2026-11-30', max: null });
  });

  it('ignores the stay being edited', () => {
    expect(secondTapLimit('2026-10-14', CLOSED, { kind: 'edit', stay: S1 })).toEqual({ min: null, max: '2026-11-25' });
  });
});

describe('stillInEuOffered', () => {
  it('is offered for an entry after every recorded stay', () => {
    expect(stillInEuOffered(CLOSED, ADD, null)).toBe(true);
    expect(stillInEuOffered(CLOSED, ADD, '2026-11-30')).toBe(true);
    expect(stillInEuOffered(CLOSED, ADD, '2026-11-01')).toBe(false);
  });

  it('is not offered for an older stay or for the exit', () => {
    expect(stillInEuOffered(WITH_OPEN, { kind: 'add', older: true }, null)).toBe(false);
    expect(stillInEuOffered(WITH_OPEN, { kind: 'exit', open: OPEN }, null)).toBe(false);
  });

  it('when editing, only for the newest stay', () => {
    expect(stillInEuOffered(CLOSED, { kind: 'edit', stay: S2 }, '2026-11-25')).toBe(true);
    expect(stillInEuOffered(CLOSED, { kind: 'edit', stay: S1 }, '2026-10-12')).toBe(false);
  });

  it('is offered to a new driver without stays', () => {
    expect(stillInEuOffered([], ADD, null)).toBe(true);
  });
});

describe('markings', () => {
  const colors = { accent: '#0a84ff', onAccent: '#ffffff' };
  const marks = markings(ctx(), { from: '2026-12-02', to: '2026-12-04', waiting: false }, '2026-12-01', colors);

  it('covers the six visible weeks, Monday first', () => {
    expect(Object.keys(marks)).toHaveLength(42);
    expect(marks['2026-11-30']).toBeDefined();
    expect(marks['2027-01-10']).toBeDefined();
  });

  it('underlines recorded stays', () => {
    expect(marks['2026-11-30'].customStyles?.text).toMatchObject({ textDecorationLine: 'underline' });
    expect(marks['2026-12-08'].customStyles?.text?.textDecorationLine).toBeUndefined();
  });

  it('fills the selection with the accent, ends rounded', () => {
    expect(marks['2026-12-03'].customStyles?.container).toMatchObject({ backgroundColor: '#0a84ff' });
    expect(marks['2026-12-03'].customStyles?.text).toMatchObject({ color: '#ffffff' });
    expect(marks['2026-12-02'].customStyles?.container).toMatchObject({ borderTopLeftRadius: expect.any(Number) });
    expect(marks['2026-12-04'].customStyles?.container).toMatchObject({ borderTopRightRadius: expect.any(Number) });
  });

  it('locks days without a touch', () => {
    expect(marks['2026-12-21']).toMatchObject({ disabled: true, disableTouchEvent: true });
    expect(marks['2026-12-20'].disabled).toBeFalsy();
  });

  it('an open selection ("Still in the EU") fills only its entry', () => {
    const open = markings(ctx(), { from: '2026-12-05', to: null, waiting: false }, '2026-12-01', colors);
    expect(open['2026-12-05'].customStyles?.container).toMatchObject({ backgroundColor: '#0a84ff' });
    expect(open['2026-12-06'].customStyles?.container?.backgroundColor).toBeUndefined();
  });
});

describe('labels', () => {
  it('a day reads 12.12.2026', () => {
    expect(dayLabel('2026-12-12')).toBe('12.12.2026');
  });

  it('a stay reads 12.10. – 18.10. in the current year', () => {
    expect(stayLabel(S1, '2026')).toBe('12.10. – 18.10.');
  });

  it('an open stay ends with the given text and shows the border clock time', () => {
    expect(stayLabel({ ...OPEN, entered_time: '14:32' }, '2026', 'still in the EU')).toBe('12.12. 14:32 – still in the EU');
  });

  it('a day of another year shows its year', () => {
    expect(stayLabel(stay('Y', '2025-12-30', '2026-01-02'), '2026')).toBe('30.12.2025 – 02.01.');
  });

  it('an old exit without an entry starts with a dash', () => {
    expect(stayLabel(stay('L', null, '2026-09-10', { open: false }), '2026')).toBe('— – 10.09.');
  });
});
