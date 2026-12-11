import * as Sentry from '@sentry/react-native';

import { attributesOf, sentLevel, sentrySink, startSentry } from '@/log/sentrySink';
import type { LogContext, LogEvent } from '@/log/types';

const context: LogContext = {
  service: 'toura-mobile',
  version: '1.0.0',
  environment: 'production',
  session_id: 'abc123',
  device: { os: 'iOS', os_version: '27.1', model: 'iPhone 17 Pro' },
};

function event(partial: Partial<LogEvent>): LogEvent {
  return { time: '2026-12-11T10:00:00.000Z', severity: 'info', source: 'os', area: 'tracking.verdict', message: 'moving', ...partial };
}

describe('attributesOf', () => {
  it('flattens source, area, session, http, error and the event attributes', () => {
    expect(
      attributesOf(
        event({
          source: 'api',
          area: 'pause.end',
          http: { method: 'POST', route: '/trips/{trip}/pause/end', status: 422, duration_ms: 120, trace_id: 'f'.repeat(32), response: '{"code":"x"}' },
          error: { type: 'ApiError', message: 'refused', code: 'pause.none_running', stack: 'at somewhere' },
          attributes: { kmh: 42, moving: true },
        }),
        context,
      ),
    ).toEqual({
      source: 'api',
      area: 'pause.end',
      session_id: 'abc123',
      'http.method': 'POST',
      'http.route': '/trips/{trip}/pause/end',
      'http.status': 422,
      'http.duration_ms': 120,
      'http.trace_id': 'f'.repeat(32),
      'http.response': '{"code":"x"}',
      'error.type': 'ApiError',
      'error.message': 'refused',
      'error.code': 'pause.none_running',
      'attr.kmh': 42,
      'attr.moving': true,
    });
  });

  it('leaves out what the event does not have', () => {
    expect(attributesOf(event({ http: { method: 'GET', route: '/me', duration_ms: 5, trace_id: 'a'.repeat(32) } }), context)).toEqual({
      source: 'os',
      area: 'tracking.verdict',
      session_id: 'abc123',
      'http.method': 'GET',
      'http.route': '/me',
      'http.duration_ms': 5,
      'http.trace_id': 'a'.repeat(32),
    });
  });
});

describe('sentrySink', () => {
  it('sends info and warn as logs only', () => {
    const sink = sentrySink();
    sink.write(event({ severity: 'info', message: 'zone left' }), context);
    sink.write(event({ severity: 'warn', message: 'location too coarse' }), context);

    expect(Sentry.logger.info).toHaveBeenCalledWith('zone left', expect.objectContaining({ area: 'tracking.verdict' }));
    expect(Sentry.logger.warn).toHaveBeenCalledWith('location too coarse', expect.objectContaining({ session_id: 'abc123' }));
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('by default (info) never sends debug', () => {
    sentrySink().write(event({ severity: 'debug' }), context);
    expect(Sentry.logger.debug).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('at debug, sends debug too', () => {
    sentrySink('debug').write(event({ severity: 'debug', message: 'fine detail' }), context);
    expect(Sentry.logger.debug).toHaveBeenCalledWith('fine detail', expect.any(Object));
  });

  it('at warn, drops info but sends warn', () => {
    const sink = sentrySink('warn');
    sink.write(event({ severity: 'info' }), context);
    sink.write(event({ severity: 'warn', message: 'coarse' }), context);
    expect(Sentry.logger.info).not.toHaveBeenCalled();
    expect(Sentry.logger.warn).toHaveBeenCalledWith('coarse', expect.any(Object));
  });

  it('at fatal, an error is still sent as a log and an issue: the level never silences a fault', () => {
    sentrySink('fatal').write(event({ severity: 'error', area: 'trip.load', error: { type: 'Error', message: 'x' } }), context);
    expect(Sentry.logger.error).toHaveBeenCalled();
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('sends error as a log and as an issue with its type, message and stack', () => {
    sentrySink().write(
      event({ severity: 'error', source: 'api', area: 'trip.load', message: 'request failed', error: { type: 'TypeError', message: 'nope', code: 'x.y', stack: 'TypeError: nope\n  at a' } }),
      context,
    );

    expect(Sentry.logger.error).toHaveBeenCalledWith('request failed', expect.objectContaining({ 'error.type': 'TypeError' }));
    const [error, hint] = jest.mocked(Sentry.captureException).mock.calls[0] as [Error, { level: string; tags: Record<string, string> }];
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('TypeError');
    expect(error.message).toBe('nope');
    expect(error.stack).toBe('TypeError: nope\n  at a');
    expect(hint.level).toBe('error');
    expect(hint.tags).toEqual({ source: 'api', area: 'trip.load', 'error.code': 'x.y' });
  });

  it('an uncaught JS error (app.unhandled) is a log only: Sentry reports it itself', () => {
    sentrySink().write(event({ severity: 'fatal', source: 'app', area: 'app.unhandled', message: 'unhandled JS error', error: { type: 'Error', message: 'boom' } }), context);

    expect(Sentry.logger.fatal).toHaveBeenCalledWith('unhandled JS error', expect.objectContaining({ area: 'app.unhandled' }));
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('a fatal from elsewhere is also an issue', () => {
    sentrySink().write(event({ severity: 'fatal', source: 'ui', area: 'ui.crash', message: 'screen crashed', error: { type: 'Error', message: 'x' } }), context);
    expect(jest.mocked(Sentry.captureException).mock.calls[0][1]).toMatchObject({ level: 'fatal' });
  });

  it('sets the Sentry user when the driver changes, and clears it on logout', () => {
    const sink = sentrySink();
    sink.write(event({}), { ...context, user: { id: 'DRIVER1' } });
    sink.write(event({}), { ...context, user: { id: 'DRIVER1' } });
    sink.write(event({}), context);

    expect(jest.mocked(Sentry.setUser).mock.calls).toEqual([[{ id: 'DRIVER1' }], [null]]);
  });

  it('flush waits for Sentry', async () => {
    await sentrySink().flush?.();
    expect(Sentry.flush).toHaveBeenCalledTimes(1);
  });
});

describe('sentLevel (EXPO_PUBLIC_LOG_LEVEL)', () => {
  it('reads a known level, ignoring case and spaces', () => {
    expect(sentLevel('debug')).toBe('debug');
    expect(sentLevel(' WARN ')).toBe('warn');
    expect(sentLevel('fatal')).toBe('fatal');
  });

  it('empty, missing or unknown is info', () => {
    expect(sentLevel(undefined)).toBe('info');
    expect(sentLevel('')).toBe('info');
    expect(sentLevel('verbose')).toBe('info');
    expect(sentLevel('toString')).toBe('info');
  });
});

describe('startSentry', () => {
  it('does nothing without a DSN', () => {
    expect(startSentry(context, undefined)).toBe(false);
    expect(startSentry(context, '')).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('starts with logs on, no personal data, no console capture, no screenshots, and our rejection tracker', () => {
    expect(startSentry(context, 'https://key@o1.ingest.sentry.io/2')).toBe(true);

    const options = jest.mocked(Sentry.init).mock.calls[0][0] as Record<string, unknown> & {
      integrations: (defaults: { name: string }[]) => { name: string; options?: unknown }[];
    };
    expect(options).toMatchObject({
      dsn: 'https://key@o1.ingest.sentry.io/2',
      environment: 'production',
      release: 'toura-mobile@1.0.0',
      sendDefaultPii: false,
      enableLogs: true,
      logsOrigin: 'js',
      enableAutoConsoleLogs: false,
      attachScreenshot: false,
      attachViewHierarchy: false,
    });
    expect(options).not.toHaveProperty('tracesSampleRate');
    expect(options).not.toHaveProperty('replaysSessionSampleRate');

    const integrations = options.integrations([{ name: 'Breadcrumbs' }, { name: 'ReactNativeErrorHandlers' }]);
    expect(integrations).toEqual([
      { name: 'Breadcrumbs' },
      { name: 'ReactNativeErrorHandlers', options: { onerror: true, onunhandledrejection: false } },
    ]);
  });
});
