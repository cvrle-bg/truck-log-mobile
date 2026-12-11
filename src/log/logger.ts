import type { LogContext, LogEvent, LogInput, Severity } from '@/log/types';

export interface Sink {
  write(event: LogEvent, context: LogContext): void;
  /** Sends what the sink still holds (a remote sink batches); a background task calls it before it ends. */
  flush?(): Promise<void>;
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

/** Flushes every sink that batches; never throws. */
export async function flushLogs(): Promise<void> {
  await Promise.all([...sinks].map((sink) => sink.flush?.().catch(() => undefined)));
}

export function getContext(): LogContext {
  return context;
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

/** Paths of the app's sandbox and `file://` style URIs; the file name can hold a person's name. */
const URI = /\b(?:file|content|ph|assets-library):\/\/\S+/g;
const EMAIL = /[^\s@<>()'"]+@[^\s@<>()'"]+\.[^\s@<>()'"]+/g;
const SANDBOX_PATH = /\/(?:var|private|data|Users|storage|sdcard)\/[^\s'"`)\]]*/g;
const FILE_NAME = /[\w%.()-]+\.(?:pdf|jpe?g|png|heic)\b/gi;

function scrub(text: string): string {
  return text.replace(URI, '<path>').replace(EMAIL, '<email>').replace(SANDBOX_PATH, '<path>').replace(FILE_NAME, '<file>');
}

/**
 * The one place that keeps paths and file names out of events: runs on every event before a sink sees it. The stack
 * stays only on `error` and `fatal` (a real fault); below that the error is an expected refusal (wrong password, a
 * denied permission), where the stack always points at the same throw site and only fills the log.
 */
function scrubError(error: LogEvent['error'], severity: Severity): LogEvent['error'] {
  if (!error) return error;
  const { stack, ...rest } = error;
  return {
    ...rest,
    message: scrub(error.message),
    ...(stack !== undefined && RANK[severity] >= RANK.error ? { stack: scrub(stack) } : {}),
  };
}

function write(severity: Severity, input: LogInput): void {
  try {
    const { cause, ...rest } = input;
    if (RANK[severity] >= RANK.warn && typeof cause === 'object' && cause !== null) {
      // A fatal event is never dropped (a crash must be reported even if the error was logged earlier), but it still
      // marks the object so the screen that shows it stays silent.
      if (logged.has(cause) && severity !== 'fatal') return;
      logged.add(cause);
    }
    const error = rest.error === undefined && cause !== undefined ? errorFields(cause) : rest.error;
    const event: LogEvent = {
      ...rest,
      time: new Date().toISOString(),
      severity,
      ...(error !== undefined ? { error: scrubError(error, severity) } : {}),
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
