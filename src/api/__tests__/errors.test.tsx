import { render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ApiError, codeText, ERROR_KEYS, errorText, isErrorCode, SERVER_ERROR_CODES, type ErrorCode } from '@/api/errors';
import srTexts from '@/i18n/sr.json';
import { t, translatorFor } from '@/i18n/t';
import { addSink, isLogged } from '@/log/logger';
import type { LogEvent } from '@/log/types';

let events: LogEvent[];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => removeSink());

describe('errorText', () => {
  it('logs an error once across renders', async () => {
    const failure = new TypeError('boom');
    const View = () => <Text>{errorText(failure, t)}</Text>;
    const { rerender } = await render(<View />);
    await rerender(<View />);
    await rerender(<View />);
    await rerender(<View />);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'error', source: 'ui', area: 'ui.message', error: { type: 'TypeError' } });
  });

  it('does not log null or a string', () => {
    errorText(null, t);
    errorText('boom', t);
    expect(events).toEqual([]);
  });

  it('returns the same text as before', () => {
    expect(errorText(new ApiError('trip.truck_busy'), t)).toBe('This truck is on another trip right now.');
    expect(errorText(new ApiError('trip.not_behind_truck', { plate: 'X' }), t)).toBe(
      'This trip is on truck X, which you are not driving right now. Ask your carrier.',
    );
    expect(errorText(new Error('x'), t)).toBe('Something went wrong. Try again.');
    expect(errorText(null, t)).toBe('Something went wrong. Try again.');
  });

  it('warns for a known domain code, errors for network, unknown and access.denied', () => {
    errorText(new ApiError('trip.truck_busy'), t, 'trip.start');
    errorText(new ApiError('network'), t);
    errorText(new ApiError('unknown'), t);
    errorText(new ApiError('access.denied'), t);
    expect(events.map((e) => e.severity)).toEqual(['warn', 'error', 'error', 'error']);
    expect(events[0].area).toBe('trip.start');
  });

  it('knows every server code, each with a Serbian text', () => {
    const codes = [
      'auth.email_unverified', 'auth.expired', 'auth.invalid', 'auth.not_driver', 'auth.throttled',
      'auth.two_factor_invalid', 'auth.two_factor_required', 'auth.two_factor_setup_required',
      'crossing.after_also_entry', 'crossing.after_also_exit', 'crossing.before_also_entry', 'crossing.before_also_exit',
      'crossing.direction_not_offered', 'crossing.exit_before_entry', 'crossing.in_future', 'crossing.not_allowed',
      'crossing.stay_overlaps', 'crossing.undo_expired', 'forbidden', 'not_found',
      'pause.no_movement_alerts', 'pause.none_running', 'pause.not_allowed', 'pause.still_running', 'pause.unknown_kind',
      'request.invalid', 'request.leave_company_first', 'request.unavailable', 'server.error',
      'trip.all_statuses_done', 'trip.already_active', 'trip.already_answered', 'trip.cmr_required', 'trip.not_accepted',
      'trip.not_active', 'trip.not_behind_truck', 'trip.not_planned', 'trip.pause_running', 'trip.status_already_reached',
      'trip.status_no_movement_alerts', 'trip.status_not_current',
      'trip.statuses_pending', 'trip.truck_busy', 'validation.invalid', 'validation.reason_length',
    ];
    expect(codes).toHaveLength(45);
    expect([...SERVER_ERROR_CODES]).toEqual(codes);
    const sr = translatorFor('sr');
    for (const code of codes) {
      expect(isErrorCode(code)).toBe(true);
      expect(Object.hasOwn(srTexts, ERROR_KEYS[code as ErrorCode])).toBe(true);
      expect(codeText(code as ErrorCode, { seconds: '30', plate: 'BG 1' }, sr)).not.toMatch(/:[a-z_]+/);
    }
  });

  it('auth.throttled shows the seconds', () => {
    expect(codeText('auth.throttled', { seconds: '30' }, translatorFor('sr'))).toBe('Previše pokušaja. Pokušajte ponovo za 30 s.');
  });

  it('does not log an error that was already logged', () => {
    const failure = new ApiError('trip.truck_busy');
    errorText(failure, t);
    expect(isLogged(failure)).toBe(true);
    errorText(failure, t);
    expect(events).toHaveLength(1);
  });
});
