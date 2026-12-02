import { consoleSink, formatLine } from '@/log/consoleSink';
import type { LogContext, LogEvent } from '@/log/types';

const context: LogContext = {
  service: 'toura-mobile',
  version: '1.0.0',
  environment: 'development',
  session_id: 'abc',
  device: { os: 'iOS', os_version: '27.1', model: 'iPhone' },
};

function event(partial: Partial<LogEvent>): LogEvent {
  return { time: '2026-12-02T22:10:04.120Z', severity: 'info', source: 'app', area: 'app.start', message: 'started', ...partial };
}

describe('consoleSink', () => {
  it('formats an api event with http details', () => {
    const line = formatLine(
      event({
        severity: 'warn',
        source: 'api',
        area: 'trip.complete',
        message: 'request failed',
        error: { type: 'ApiError', message: 'trip.cmr_required', code: 'trip.cmr_required' },
        http: { method: 'POST', route: '/trips/{trip}/complete', status: 422, duration_ms: 812, trace_id: '4bf92f3577b34da6a3ce929d0e0e4736' },
      }),
    );
    expect(line).toMatch(/^\d\d:\d\d:\d\d\.\d{3} WARN  \[api\] trip\.complete +POST \/trips\/\{trip\}\/complete → 422 trip\.cmr_required \(812 ms\) trace=4bf92f35/);
  });

  it('formats an os event without http', () => {
    const line = formatLine(event({ severity: 'error', source: 'os', area: 'location.position', message: 'failed', error: { type: 'TypeError', message: 'boom' } }));
    expect(line).toMatch(/ ERROR \[os\]  location\.position +TypeError: boom/);
  });

  it.each([
    ['debug', 'log'],
    ['info', 'log'],
    ['warn', 'warn'],
    ['error', 'error'],
    ['fatal', 'error'],
  ] as const)('writes %s through console.%s with the event as second argument', (severity, method) => {
    const spy = jest.spyOn(console, method).mockImplementation(() => {});
    const e = event({ severity });
    consoleSink.write(e, context);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]).toBe(e);
  });
});
