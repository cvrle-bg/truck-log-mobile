export type Severity = 'debug' | 'info' | 'warn' | 'error' | 'fatal';
/** Where the event comes from. */
export type Source = 'api' | 'os' | 'ui' | 'app';

export interface LogEvent {
  time: string; // ISO 8601, UTC, ms
  severity: Severity;
  source: Source;
  area: string; // `<feature>.<action>`, lowercase: 'trip.complete', 'cmr.pick', 'auth.login'
  message: string; // short English sentence, no personal data
  error?: {
    type: string; // 'ApiError', 'TypeError', the OS error's name/code
    message: string;
    code?: string; // ApiError code ('validation.invalid'), OS error code
    stack?: string;
  };
  http?: {
    // source 'api' only
    method: string;
    route: string; // template, never the concrete path: '/trips/{trip}/complete'
    status?: number; // absent when no response (network, timeout)
    duration_ms: number;
    trace_id: string; // 32 hex, the trace id of the request's traceparent
    response?: string; // failures only: the body, max 500 chars
  };
  attributes?: Record<string, string | number | boolean>; // extra context, no personal data
}

/** Added by the logger to every event (OTel "resource"). */
export interface LogContext {
  service: 'toura-mobile';
  version: string; // app version + native build number when known
  environment: 'development' | 'production';
  session_id: string; // random, one per app launch
  device: { os: string; os_version: string; model: string };
  user?: { id: string }; // driver ulid; set after login/`me`, cleared on logout
}

/** What a call site passes. `cause` is the caught value; the logger fills `error` from it when `error` is absent. */
export type LogInput = Omit<LogEvent, 'time' | 'severity'> & { cause?: unknown };
