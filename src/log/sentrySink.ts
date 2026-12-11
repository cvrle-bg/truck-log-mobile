import * as Sentry from '@sentry/react-native';

import type { Sink } from '@/log/logger';
import type { LogContext, LogEvent, Severity } from '@/log/types';

type Attributes = Record<string, string | number | boolean>;

const RANK: Record<Severity, number> = { debug: 0, info: 1, warn: 2, error: 3, fatal: 4 };

/** The level a Release build sends from when `EXPO_PUBLIC_LOG_LEVEL` is empty or unknown (owner 11.12.). */
export const DEFAULT_SENT_LEVEL: Severity = 'info';

/** `EXPO_PUBLIC_LOG_LEVEL` as a level; anything else (empty, a typo) is DEFAULT_SENT_LEVEL. Case and spaces ignored. */
export function sentLevel(value: string | undefined): Severity {
  const level = value?.trim().toLowerCase();
  return level !== undefined && Object.hasOwn(RANK, level) ? (level as Severity) : DEFAULT_SENT_LEVEL;
}

/**
 * React Native's global handler already reports an uncaught JS error to Sentry (with a flush before the app goes down),
 * so the matching `fatal` event goes to the logs only, not as a second issue.
 */
const REPORTED_BY_SENTRY = new Set(['app.unhandled']);

/** One flat attribute map: Sentry log attributes are only strings, numbers and booleans. */
export function attributesOf(event: LogEvent, context: LogContext): Attributes {
  const out: Attributes = {
    source: event.source,
    area: event.area,
    session_id: context.session_id,
  };
  if (event.http) {
    const { method, route, status, duration_ms, trace_id, response } = event.http;
    out['http.method'] = method;
    out['http.route'] = route;
    if (status !== undefined) out['http.status'] = status;
    out['http.duration_ms'] = duration_ms;
    out['http.trace_id'] = trace_id;
    if (response !== undefined) out['http.response'] = response;
  }
  if (event.error) {
    out['error.type'] = event.error.type;
    out['error.message'] = event.error.message;
    if (event.error.code !== undefined) out['error.code'] = event.error.code;
  }
  for (const [key, value] of Object.entries(event.attributes ?? {})) out[`attr.${key}`] = value;
  return out;
}

/** An Error rebuilt from the (already scrubbed) event, so Sentry groups it by type and shows its stack. */
function errorOf(event: LogEvent): Error {
  const error = new Error(event.error?.message ?? event.message);
  error.name = event.error?.type ?? 'Error';
  if (event.error?.stack !== undefined) error.stack = event.error.stack;
  return error;
}

/**
 * Sends every event from `minLevel` up (`EXPO_PUBLIC_LOG_LEVEL`, `info` by default) to Sentry's logs, and
 * `error`/`fatal` also as an issue (that is what mails the owner); an issue is sent whatever the level. The event is
 * the one the logger already scrubbed: no paths, file names or emails; no coordinates are ever logged.
 */
export function sentrySink(minLevel: Severity = DEFAULT_SENT_LEVEL): Sink {
  let userId: string | undefined;
  return {
    write(event, context) {
      if (RANK[event.severity] < RANK[minLevel] && RANK[event.severity] < RANK.error) return;
      if (context.user?.id !== userId) {
        userId = context.user?.id;
        Sentry.setUser(userId === undefined ? null : { id: userId });
      }
      const attributes = attributesOf(event, context);
      Sentry.logger[event.severity](event.message, attributes);
      if ((event.severity === 'error' || event.severity === 'fatal') && !REPORTED_BY_SENTRY.has(event.area)) {
        Sentry.captureException(errorOf(event), {
          level: event.severity,
          tags: { source: event.source, area: event.area, ...(event.error?.code ? { 'error.code': event.error.code } : {}) },
          extra: attributes,
        });
      }
    },
    async flush() {
      await Sentry.flush();
    },
  };
}

/**
 * Starts Sentry for a Release build when the DSN is set (`EXPO_PUBLIC_SENTRY_DSN` in `.env`); returns whether it did.
 * Development keeps logging to the console only (owner 02.12.). No screen recording, no performance tracing, no
 * personal data, no automatic `console.*` capture (our own events are sent instead).
 */
export function startSentry(context: LogContext, dsn: string | undefined): boolean {
  if (!dsn) return false;
  Sentry.init({
    dsn,
    environment: context.environment,
    release: `toura-mobile@${context.version}`,
    sendDefaultPii: false,
    enableLogs: true,
    logsOrigin: 'js',
    enableAutoConsoleLogs: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    integrations: (defaults) => [
      ...defaults.filter((i) => i.name !== 'ReactNativeErrorHandlers'),
      // Uncaught errors stay with Sentry (it flushes before the app goes down); unhandled rejections are ours
      // (`installRejectionTracker`): Hermes keeps one tracker, so Sentry's would be replaced anyway.
      Sentry.reactNativeErrorHandlersIntegration({ onerror: true, onunhandledrejection: false }),
    ],
    initialScope: { tags: { session_id: context.session_id } },
  });
  return true;
}
