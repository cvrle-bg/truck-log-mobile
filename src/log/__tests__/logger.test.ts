import { ApiError } from '@/api/errors';
import { addSink, errorFields, flushLogs, isLogged, log, setContext } from '@/log/logger';
import type { LogContext, LogEvent } from '@/log/types';

function memorySink() {
  const events: LogEvent[] = [];
  const contexts: LogContext[] = [];
  return {
    events,
    contexts,
    sink: {
      write(event: LogEvent, context: LogContext) {
        events.push(event);
        contexts.push(context);
      },
    },
  };
}

describe('logger', () => {
  const removers: (() => void)[] = [];
  const attach = () => {
    const m = memorySink();
    removers.push(addSink(m.sink));
    return m;
  };

  afterEach(() => {
    removers.splice(0).forEach((remove) => remove());
    log.setUser(null);
  });

  it('writes nothing without a sink', () => {
    expect(() => log.error({ source: 'app', area: 'app.test', message: 'x' })).not.toThrow();
  });

  it('writes the event with time and severity', () => {
    const { events } = attach();
    log.warn({ source: 'os', area: 'cmr.pick', message: 'm' });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'warn', source: 'os', area: 'cmr.pick', message: 'm' });
    expect(events[0].time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('passes the default context to the sink', () => {
    const { contexts } = attach();
    log.info({ source: 'app', area: 'app.start', message: 'm' });
    expect(contexts[0]).toMatchObject({ service: 'toura-mobile', device: { os: expect.any(String) } });
    expect(contexts[0].session_id).toMatch(/^[0-9a-f]{16}$/);
  });

  it('setContext merges a partial context', () => {
    const { contexts } = attach();
    setContext({ version: '1.2.3 (45)' });
    log.info({ source: 'app', area: 'app.start', message: 'm' });
    expect(contexts[0].version).toBe('1.2.3 (45)');
    expect(contexts[0].service).toBe('toura-mobile');
  });

  it('fills error from cause', () => {
    const { events } = attach();
    log.error({ source: 'os', area: 'a.b', message: 'm', cause: new TypeError('boom') });
    log.error({ source: 'api', area: 'a.c', message: 'm', cause: new ApiError('trip.cmr_required') });
    expect(events[0].error).toEqual({ type: 'TypeError', message: 'boom', stack: expect.any(String) });
    expect(events[1].error?.code).toBe('trip.cmr_required');
    expect(events[1].error?.type).toBe('ApiError');
  });

  it('keeps the stack only on error and fatal — an expected refusal (warn and below) carries type, message and code', () => {
    const { events } = attach();
    log.warn({ source: 'api', area: 'auth.login', message: 'request refused', cause: new ApiError('auth.invalid') });
    log.info({ source: 'app', area: 'a.b', message: 'm', cause: new Error('info') });
    log.debug({ source: 'app', area: 'a.b', message: 'm', error: { type: 'Error', message: 'dbg', stack: 'at x' } });
    log.error({ source: 'api', area: 'trip.complete', message: 'request failed', cause: new ApiError('unknown') });
    log.fatal({ source: 'ui', area: 'app.render', message: 'crash', cause: new Error('render') });
    expect(events[0].error).toEqual({ type: 'ApiError', message: 'auth.invalid', code: 'auth.invalid' });
    expect(events.slice(0, 3).map((e) => e.error?.stack)).toEqual([undefined, undefined, undefined]);
    expect(events.slice(3).map((e) => typeof e.error?.stack)).toEqual(['string', 'string']);
  });

  it('keeps an explicit error over the cause', () => {
    const { events } = attach();
    log.error({ source: 'os', area: 'a.b', message: 'm', error: { type: 'X', message: 'y' }, cause: new Error('z') });
    expect(events[0].error).toEqual({ type: 'X', message: 'y' });
  });

  it('one event per error object at warn and above', () => {
    const { events } = attach();
    const err = new Error('once');
    log.error({ source: 'app', area: 'a.b', message: 'm', cause: err });
    log.error({ source: 'app', area: 'a.b', message: 'm', cause: err });
    expect(events).toHaveLength(1);
    expect(isLogged(err)).toBe(true);

    const dbg = new Error('dbg');
    log.debug({ source: 'app', area: 'a.b', message: 'm', cause: dbg });
    log.debug({ source: 'app', area: 'a.b', message: 'm', cause: dbg });
    expect(events).toHaveLength(3);
    expect(isLogged(dbg)).toBe(false);
  });

  it('fatal is never dropped by the once-per-error rule, and still marks the error', () => {
    const { events } = attach();
    const err = new Error('earlier');
    log.error({ source: 'app', area: 'a.b', message: 'm', cause: err });
    log.fatal({ source: 'app', area: 'a.c', message: 'crash', cause: err });
    log.fatal({ source: 'app', area: 'a.c', message: 'crash', cause: err });
    expect(events.map((e) => e.severity)).toEqual(['error', 'fatal', 'fatal']);

    const fresh = new Error('fresh');
    log.fatal({ source: 'app', area: 'a.c', message: 'crash', cause: fresh });
    expect(isLogged(fresh)).toBe(true);
    log.error({ source: 'app', area: 'a.b', message: 'm', cause: fresh });
    expect(events).toHaveLength(4);
  });

  it('scrubs paths and file names from error message and stack of every event', () => {
    const { events } = attach();
    const err = new Error('Could not read file:///var/mobile/Containers/Data/Application/ABC-1/Library/Caches/ImageManipulator/Marko%20Petrovic%20CMR.pdf');
    err.stack = 'Error: x\n    at /Users/dev/app/node_modules/foo.js:1:2\n    at /data/user/0/rs.toura/cache/a.jpg';
    log.error({ source: 'os', area: 'cmr.prepare', message: 'm', cause: err });
    log.error({ source: 'os', area: 'cmr.pick', message: 'm', error: { type: 'Error', message: 'Failed to open scan.heic in /private/var/mobile/tmp/x', stack: 'at /var/mobile/a/b.png' } });
    const [first, second] = events;
    expect(first.error?.message).toBe('Could not read <path>');
    expect(first.error?.stack).toBe('Error: x\n    at <path>\n    at <path>');
    expect(second.error?.message).toBe('Failed to open <file> in <path>');
    expect(second.error?.stack).toBe('at <path>');
    expect(JSON.stringify(events)).not.toMatch(/Petrovic|Containers|\/Users\/dev/);
  });

  it('scrubs a document-picker style message with bare file names', () => {
    const { events } = attach();
    log.error({ source: 'os', area: 'cmr.pick', message: 'm', cause: new Error('Cannot copy CMR_Jovan_Jovanovic.PDF and photo.jpeg and a.JPG and b.png') });
    expect(events[0].error?.message).toBe('Cannot copy <file> and <file> and <file> and <file>');
  });

  it('scrubs e-mail addresses and ph:// and assets-library:// URIs', () => {
    const { events } = attach();
    log.error({ source: 'os', area: 'a.b', message: 'm', cause: new Error('No access for marko.p@example.rs to ph://ABC-123/L0/001 or assets-library://asset/asset.JPG?id=1&ext=JPG') });
    expect(events[0].error?.message).toBe('No access for <email> to <path> or <path>');
  });

  it('isLogged is false for non-objects', () => {
    expect(isLogged(null)).toBe(false);
    expect(isLogged('text')).toBe(false);
  });

  it('a throwing sink does not stop others or throw', () => {
    const throwing = { write: () => { throw new Error('sink'); } };
    removers.push(addSink(throwing));
    const { events } = attach();
    expect(() => log.error({ source: 'app', area: 'a.b', message: 'm' })).not.toThrow();
    expect(events).toHaveLength(1);
  });

  it('setUser adds and clears user', () => {
    const { contexts } = attach();
    log.setUser('01JABC');
    log.info({ source: 'app', area: 'a.b', message: 'm' });
    log.setUser(null);
    log.info({ source: 'app', area: 'a.b', message: 'm' });
    expect(contexts[0].user).toEqual({ id: '01JABC' });
    expect(contexts[1].user).toBeUndefined();
  });

  it('addSink returns remove', () => {
    const { events, sink } = memorySink();
    const remove = addSink(sink);
    log.info({ source: 'app', area: 'a.b', message: 'm' });
    remove();
    log.info({ source: 'app', area: 'a.b', message: 'm' });
    expect(events).toHaveLength(1);
  });

  it('flushLogs flushes every sink that batches and never throws', async () => {
    const flushed: string[] = [];
    removers.push(addSink({ write: () => {}, flush: () => Promise.resolve(void flushed.push('a')) }));
    removers.push(addSink({ write: () => {}, flush: () => Promise.reject(new Error('offline')) }));
    removers.push(addSink({ write: () => {} }));
    await expect(flushLogs()).resolves.toBeUndefined();
    expect(flushed).toEqual(['a']);
  });
});

describe('errorFields', () => {
  it('reads name, message, stack and a string code', () => {
    const e = Object.assign(new Error('nope'), { code: 'E_PERM' });
    expect(errorFields(e)).toEqual({ type: 'Error', message: 'nope', stack: expect.any(String), code: 'E_PERM' });
  });

  it('ignores a non-string code', () => {
    const e = Object.assign(new Error('nope'), { code: 7 });
    expect(errorFields(e)?.code).toBeUndefined();
  });

  it('describes a string and other values', () => {
    expect(errorFields('oops')).toEqual({ type: 'string', message: 'oops' });
    expect(errorFields(42)).toEqual({ type: 'number', message: '42' });
    expect(errorFields(null)).toEqual({ type: 'object', message: 'null' });
  });

  it('reads code from a plain object', () => {
    expect(errorFields({ code: 'E_X' })?.code).toBe('E_X');
  });
});
