import type { MockApi } from '@/api/mock/MockApi';
import type { EuStay, Schengen } from '@/api/types';

/** Everything but the clock stays real, so the mock's promises and the calendar's timers run as usual. */
const KEEP_REAL = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
  'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval',
  'setTimeout', 'clearTimeout',
] as const;

/** Fixes only `Date.now()` at `iso`; undo with `jest.useRealTimers()`. */
export function fixClock(iso: string): void {
  jest.useFakeTimers({ now: new Date(iso), doNotFake: [...KEEP_REAL] });
}

/** A stay as the server sends it; open when it has no exit, and nothing may be changed unless `extra` says so. */
export function euStay(ulid: string, entered_on: string | null, exited_on: string | null, extra: Partial<EuStay> = {}): EuStay {
  return {
    ulid, entered_on, exited_on, entered_time: null, exited_time: null, open: exited_on === null, days: null, past_window: false,
    can_change_entry: false, can_change_exit: false, can_remove: false, ...extra,
  };
}

/** Makes `api.schengen()` answer the real scenario data with `changes` applied. */
export async function withSchengen(api: MockApi, changes: Partial<Schengen>): Promise<Schengen> {
  const changed = { ...(await api.schengen()), ...changes };
  jest.spyOn(api, 'schengen').mockResolvedValue(changed);
  return changed;
}
