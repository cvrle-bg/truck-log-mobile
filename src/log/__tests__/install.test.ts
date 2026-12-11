import type { Sink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

jest.mock('expo-device', () => ({ osName: 'iOS', osVersion: '27.1', modelName: 'iPhone 17 Pro' }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));

type Globals = { ErrorUtils?: unknown; HermesInternal?: unknown };
const g = globalThis as unknown as Globals;

/** Loads a fresh copy of the logger and installer so the `installed` flag starts false. */
function loadWithLogger(): { install: () => void; events: LogEvent[]; logger: typeof import('@/log/logger') } {
  const events: LogEvent[] = [];
  let install: () => void = () => {};
  let logger!: typeof import('@/log/logger');
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    logger = require('@/log/logger') as typeof import('@/log/logger');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const installer = require('@/log/install') as typeof import('@/log/install');
    const sink: Sink = { write: (event) => events.push(event) };
    logger.addSink(sink);
    install = installer.installLogging;
  });
  return { install, events, logger };
}

function load(): { install: () => void; events: LogEvent[] } {
  const { install, events } = loadWithLogger();
  return { install, events };
}

describe('installLogging', () => {
  const saved: Globals = { ErrorUtils: g.ErrorUtils, HermesInternal: g.HermesInternal };

  afterEach(() => {
    g.ErrorUtils = saved.ErrorUtils;
    g.HermesInternal = saved.HermesInternal;
    if (saved.ErrorUtils === undefined) delete g.ErrorUtils;
    if (saved.HermesInternal === undefined) delete g.HermesInternal;
  });

  it('installLogging logs app.start once', () => {
    const { install, events } = load();
    install();
    install();
    const starts = events.filter((e) => e.area === 'app.start');
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({
      severity: 'info',
      source: 'app',
      message: 'app started',
      attributes: { environment: 'development' },
    });
  });

  it('global handler logs fatal and calls the previous handler', () => {
    const previous = jest.fn();
    let current: ((error: unknown, isFatal?: boolean) => void) | undefined = previous;
    g.ErrorUtils = {
      getGlobalHandler: () => current,
      setGlobalHandler: (handler: (error: unknown, isFatal?: boolean) => void) => {
        current = handler;
      },
    };
    const { install, events } = load();
    install();

    const boom = new Error('boom');
    current?.(boom, true);

    const event = events.find((e) => e.area === 'app.unhandled');
    expect(event).toMatchObject({
      severity: 'fatal',
      source: 'app',
      attributes: { is_fatal: true },
      error: { type: 'Error', message: 'boom' },
    });
    expect(previous).toHaveBeenCalledWith(boom, true);
  });

  it('rejection tracker logs when Hermes offers it', () => {
    const enable = jest.fn();
    g.HermesInternal = { enablePromiseRejectionTracker: enable };
    const { install, events } = load();
    install();

    expect(enable).toHaveBeenCalledTimes(1);
    const options = enable.mock.calls[0][0] as { allRejections: boolean; onUnhandled: (id: number, reason: unknown) => void };
    expect(options.allRejections).toBe(true);
    options.onUnhandled(1, new Error('nope'));

    expect(events.find((e) => e.area === 'app.unhandled_rejection')).toMatchObject({
      severity: 'error',
      source: 'app',
      message: 'unhandled promise rejection',
      error: { type: 'Error', message: 'nope' },
    });
  });

  it('rejection of an already logged error still logs the unhandled rejection', () => {
    const enable = jest.fn();
    g.HermesInternal = { enablePromiseRejectionTracker: enable };
    const { install, events, logger } = loadWithLogger();
    install();
    const failure = new Error('earlier failure');
    logger.log.error({ source: 'api', area: 'trip.load', message: 'request failed', cause: failure });
    const options = enable.mock.calls[0][0] as { onUnhandled: (id: number, reason: unknown) => void };
    options.onUnhandled(1, failure);

    expect(events.map((e) => e.area)).toEqual(['app.start', 'trip.load', 'app.unhandled_rejection']);
    expect(events[2]).toMatchObject({ error: { type: 'Error', message: 'earlier failure' } });
  });

  it('an unserializable rejection reason cannot throw in the callback', () => {
    const enable = jest.fn();
    g.HermesInternal = { enablePromiseRejectionTracker: enable };
    const { install, events } = load();
    install();
    const onUnhandled = (enable.mock.calls[0][0] as { onUnhandled: (id: number, reason: unknown) => void }).onUnhandled;
    expect(() => onUnhandled(1, Object.create(null))).not.toThrow();
    expect(events.find((e) => e.area === 'app.unhandled_rejection')?.error).toEqual({
      type: 'object', message: 'unserializable rejection reason',
    });
  });

  it('the rejection is not forwarded to the previous global handler', () => {
    const previous = jest.fn();
    let current: ((error: unknown, isFatal?: boolean) => void) | undefined = previous;
    g.ErrorUtils = {
      getGlobalHandler: () => current,
      setGlobalHandler: (handler: (error: unknown, isFatal?: boolean) => void) => {
        current = handler;
      },
    };
    const enable = jest.fn();
    g.HermesInternal = { enablePromiseRejectionTracker: enable };
    const { install, events } = load();
    install();
    const reason = new Error('nope');
    (enable.mock.calls[0][0] as { onUnhandled: (id: number, reason: unknown) => void }).onUnhandled(1, reason);

    expect(previous).not.toHaveBeenCalled();
    expect(events.some((e) => e.severity === 'fatal')).toBe(false);
    expect(events.some((e) => e.area === 'app.unhandled_rejection')).toBe(true);
  });

  describe('Sentry', () => {
    const g2 = globalThis as unknown as { __DEV__: boolean };
    const dev = g2.__DEV__;
    const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;

    afterEach(() => {
      g2.__DEV__ = dev;
      if (dsn === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN;
      else process.env.EXPO_PUBLIC_SENTRY_DSN = dsn;
    });

    function sentry(): typeof import('@sentry/react-native') {
      return jest.requireMock<typeof import('@sentry/react-native')>('@sentry/react-native');
    }

    it('a Release build with a DSN starts Sentry before our global handler and sends app.start to it', () => {
      g2.__DEV__ = false;
      process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/2';
      const order: string[] = [];
      jest.mocked(sentry().init).mockImplementationOnce(() => void order.push('sentry'));
      g.ErrorUtils = { getGlobalHandler: () => undefined, setGlobalHandler: () => void order.push('ours') };
      const { install } = load();
      install();

      expect(order).toEqual(['sentry', 'ours']);
      expect(sentry().logger.info).toHaveBeenCalledWith('app started', expect.objectContaining({ area: 'app.start' }));
    });

    it('EXPO_PUBLIC_LOG_LEVEL=warn: info stays on the phone, a warning goes to Sentry', () => {
      g2.__DEV__ = false;
      process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/2';
      const level = process.env.EXPO_PUBLIC_LOG_LEVEL;
      process.env.EXPO_PUBLIC_LOG_LEVEL = 'warn';
      try {
        const { install, logger } = loadWithLogger();
        install();
        logger.log.warn({ source: 'os', area: 'tracking.permission', message: 'refused' });

        expect(sentry().logger.info).not.toHaveBeenCalled();
        expect(sentry().logger.warn).toHaveBeenCalledWith('refused', expect.objectContaining({ area: 'tracking.permission' }));
      } finally {
        if (level === undefined) delete process.env.EXPO_PUBLIC_LOG_LEVEL;
        else process.env.EXPO_PUBLIC_LOG_LEVEL = level;
      }
    });

    it('a Release build without a DSN does not start Sentry', () => {
      g2.__DEV__ = false;
      delete process.env.EXPO_PUBLIC_SENTRY_DSN;
      const { install } = load();
      install();
      expect(sentry().init).not.toHaveBeenCalled();
    });

    it('a development build never starts Sentry, even with a DSN', () => {
      process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/2';
      const { install } = load();
      install();
      expect(sentry().init).not.toHaveBeenCalled();
    });
  });

  it('missing HermesInternal does not throw', () => {
    delete g.HermesInternal;
    delete g.ErrorUtils;
    const { install } = load();
    expect(() => install()).not.toThrow();
  });
});
