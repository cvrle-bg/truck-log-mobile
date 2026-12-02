import type { LogContext, LogEvent, LogInput, Severity } from '@/log/types';

export interface Sink {
  write(event: LogEvent, context: LogContext): void;
}

const RANK: Record<Severity, number> = { debug: 0, info: 1, warn: 2, error: 3, fatal: 4 };

/** Correlation id, not security: `Math.random` is enough. */
function randomHex(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

const sinks = new Set<Sink>();
const logged = new WeakSet<object>();

let context: LogContext = {
  service: 'toura-mobile',
  version: 'unknown',
  environment: __DEV__ ? 'development' : 'production',
  session_id: randomHex(16),
  device: { os: 'unknown', os_version: 'unknown', model: 'unknown' },
};

/** Adds a sink; returns the function that removes it. */
export function addSink(sink: Sink): () => void {
  sinks.add(sink);
  return () => {
    sinks.delete(sink);
  };
}

export function setContext(partial: Partial<LogContext>): void {
  context = { ...context, ...partial };
}

/** Whether this error object was already logged at warn or above (non-objects cannot be tracked). */
export function isLogged(value: unknown): boolean {
  return typeof value === 'object' && value !== null && logged.has(value);
}

export function errorFields(value: unknown): LogEvent['error'] {
  if (value instanceof Error) {
    const code = (value as { code?: unknown }).code;
    return {
      type: value.name,
      message: value.message,
      stack: value.stack,
      ...(typeof code === 'string' ? { code } : {}),
    };
  }
  if (typeof value === 'string') return { type: 'string', message: value };
  if (typeof value === 'object' && value !== null) {
    const code = (value as { code?: unknown }).code;
    return { type: 'object', message: String(value), ...(typeof code === 'string' ? { code } : {}) };
  }
  return { type: typeof value, message: String(value) };
}

function write(severity: Severity, input: LogInput): void {
  try {
    const { cause, ...rest } = input;
    const track = RANK[severity] >= RANK.warn && typeof cause === 'object' && cause !== null;
    if (track) {
      if (logged.has(cause)) return;
      logged.add(cause);
    }
    const event: LogEvent = {
      ...rest,
      time: new Date().toISOString(),
      severity,
      ...(rest.error === undefined && cause !== undefined ? { error: errorFields(cause) } : {}),
    };
    for (const sink of sinks) {
      try {
        sink.write(event, context);
      } catch {
        // a broken sink is skipped, never rethrown
      }
    }
  } catch {
    // logging never throws
  }
}

export const log = {
  debug: (input: LogInput) => write('debug', input),
  info: (input: LogInput) => write('info', input),
  warn: (input: LogInput) => write('warn', input),
  error: (input: LogInput) => write('error', input),
  fatal: (input: LogInput) => write('fatal', input),
  setUser(id: string | null): void {
    const { user: _user, ...rest } = context;
    context = id === null ? rest : { ...rest, user: { id } };
  },
};
