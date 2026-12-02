import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ApiError, errorText } from '@/api/errors';
import { t } from '@/i18n/t';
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

  it('does not log an error that was already logged', () => {
    const failure = new ApiError('trip.truck_busy');
    errorText(failure, t);
    expect(isLogged(failure)).toBe(true);
    errorText(failure, t);
    expect(events).toHaveLength(1);
  });
});
