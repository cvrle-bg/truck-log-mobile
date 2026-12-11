# App logging — design (step 1: contract, logger, dev console)

Date: 2026-12-02 · Status: draft for the owner's approval · Branch: from `feature/api-access-token` (see Constraints)

## Intent

The owner and Claude are "wandering in the dark": when something fails on the phone (the CMR upload on „Complete”, a login), the app shows a short, translated message and throws the real reason away. Nothing reaches the Metro terminal, DevTools or anywhere else.

We want **every failure in the app to be written out with its real reason and where it came from** — server responses, the phone's OS (permissions, camera, files, location, notifications, secure store) and the app's own components — **in one standard shape (a contract)** that does not depend on any logging service, so the destination can be swapped by adding one adapter.

This is step 1 of two:

1. **Step 1 (this design):** the contract, the logger, instrumentation of the whole app, and output to the console in development builds. No new dependency, no new native build.
2. **Step 2 (later, own design):** a release adapter that ships events off the phone — Sentry (cloud, free plan) or GlitchTip (self-hosted on the owner's server); both speak the Sentry protocol. Needs a native package, a new build and a privacy decision. The server (Laravel, truck-log) adopts the same contract later, in its own session.

## Goals

- Every failure anywhere in the app produces exactly one log event with the real reason.
- In development builds every API call (success too) is visible, with status and duration.
- Every event says **what part of the app** produced it (`source` + `area`).
- One contract (TypeScript type) that step 2 and the Laravel side can follow; field names borrowed from OpenTelemetry semantic conventions where one exists.
- Every request to the server carries a W3C `traceparent` header, so an app event can later be matched to the server's log line.
- App code calls only our logger; swapping the destination touches only an adapter.

## Non-goals

- Shipping events off the phone (step 2).
- Any change to the Laravel server (later, truck-log session).
- A log viewer, analytics, performance tracing, metrics.
- Changing what the driver sees: messages on screen stay as they are (decision 26.11.: a known code gets the app's own message that says what the driver can do; anything else the generic „Something went wrong. Try again.”; never server text). Codes the server sends that the app does not know yet (`notes/plans/real_server.md`: `auth.two_factor_setup_required`, `pause.still_running`, `not_found`) get their messages in „Pravi server” task 16; the logs show which generic messages drivers actually hit.

## Anti-goals (a failure even if it works)

- **Secrets or personal data in a log event**, in any environment. Dev logs are read by Claude and therefore leave the machine. Never: tokens (`Authorization`), the Cloudflare service token, passwords, request bodies, response bodies of successful calls (the login response holds the token), headers, email, name, phone number, coordinates/location, file contents, photos.
- The same failure logged three times (HttpApi + query cache + `errorText`).
- A flood of LogBox toasts that hides real errors.
- Logging that changes app behaviour, throws, or slows a screen. A broken sink must never break the app.
- Vendor SDK calls (`Sentry.*`, OTel) anywhere outside an adapter.
- Noise in the existing tests.

## Constraints

- Expo SDK 58, React Native 0.88, Hermes, Expo Router, TanStack Query; TypeScript strict; Jest (`jest-expo`).
- Step 1 adds **no dependency**. `expo-constants` (installed, not yet used in `src/`) and `expo-device` (used by `deviceName.ts`) give version, OS and model.
- Work stays inside this repo (global rules). No `.env` reads. The logger must not read or log env values.
- Branch: `feature/api-access-token` is not merged yet and the phone runs it; this work goes on a new branch `feature/app-logging` made from `feature/api-access-token` (it builds on `HttpApi` there). ESLint lives on `chore/eslint`; not needed here.
- Code, comments and log messages in English; notes in Serbian.

## Approaches considered

1. **Own small logger + contract + adapters — chosen.** All code calls `log.*`; adapters (sinks) decide the destination. Swapping the service = one new sink.
2. Sentry SDK called directly everywhere — less code at first, but locks the app to one vendor, against the owner's requirement.
3. OpenTelemetry JS SDK in the app — a standard, but React Native support is uncertain and the SDK is heavy. We take only its field names.

Owner chose 1, in two steps (02.12.).

## The contract

```ts
// src/log/types.ts
export type Severity = 'debug' | 'info' | 'warn' | 'error' | 'fatal';
/** Where the event comes from. */
export type Source = 'api' | 'os' | 'ui' | 'app';

export interface LogEvent {
  time: string;            // ISO 8601, UTC, ms
  severity: Severity;
  source: Source;
  area: string;            // `<feature>.<action>`, lowercase: 'trip.complete', 'cmr.pick', 'auth.login'
  message: string;         // short English sentence, no personal data
  error?: {
    type: string;          // 'ApiError', 'TypeError', the OS error's name/code
    message: string;
    code?: string;         // ApiError code ('validation.invalid'), OS error code
    stack?: string;        // error and fatal only; an expected refusal (warn and below) has none (03.12.)
  };
  http?: {                 // source 'api' only
    method: string;
    route: string;         // template, never the concrete path: '/trips/{trip}/complete'
    status?: number;       // absent when no response (network, timeout)
    duration_ms: number;
    trace_id: string;      // 32 hex, the trace id of the request's traceparent
    response?: string;     // failures only: the body, max 500 chars
  };
  attributes?: Record<string, string | number | boolean>; // extra context, no personal data
}

/** Added by the logger to every event (OTel "resource"). */
export interface LogContext {
  service: 'toura-mobile';
  version: string;         // app version + native build number when known
  environment: 'development' | 'production';
  session_id: string;      // random, one per app launch
  device: { os: string; os_version: string; model: string };
  user?: { id: string };   // driver ulid; set after login/`me`, cleared on logout
}
```

Severity rules:
- `debug` — a successful API call (dev only is enough: see sinks).
- `info` — app start, login, logout.
- `warn` — an expected refusal the app handles: an API 4xx with a known code (`auth.invalid`, `validation.invalid`, `trip.pause_running`…), a permission the driver denied.
- `error` — something that should not happen: 5xx, a non-JSON answer, a network failure or timeout, an OS call that threw, any error the driver sees as „Something went wrong”.
- `fatal` — a screen crashed (error boundary) or a global unhandled error.

Areas: `<feature>.<action>`, the feature names the app already uses (`auth`, `trip`, `cmr`, `pause`, `planned`, `crossing`, `schengen`, `company`, `vehicles`, `notifications`, `settings`, `app`). Each instrumentation point passes its area explicitly; no area is guessed from a URL.

## The logger

```ts
// src/log/logger.ts
export interface Sink { write(event: LogEvent, context: LogContext): void }
export const log = {
  debug(e: Omit<LogEvent,'time'|'severity'>), info(...), warn(...), error(...), fatal(...),
  setUser(id: string | null): void,
};
export function addSink(sink: Sink): () => void;   // returns remove
```

- No sink by default. The app root adds the console sink when `__DEV__ && process.env.NODE_ENV !== 'test'` — `__DEV__` alone is true in Jest, and the root layout renders in tests. Tests add none (silent) or a memory sink to assert.
- `write` is wrapped in try/catch per sink: a sink that throws is skipped, never rethrown.
- **Once per error object:** the logger keeps a `WeakSet` of error objects already logged at `warn` or above; a second event carrying the same `Error` is dropped. `HttpApi` logs first (with the HTTP details), so the query cache and `errorText` see it as logged.
- Values that are not objects (`null`, a thrown string) cannot be tracked by the `WeakSet`: `errorText` does not log them (`null` means "no error"); a thrown non-object still reaches the global handler. (Builder check, settled.)
- Context is built once at start (`expo-constants` for version, `expo-device` for OS/model, random `session_id`).

### Console sink (development)

One line per event, then the details object:

```
23:10:04.120 WARN  [api] trip.complete  POST /trips/{trip}/complete → 422 validation.invalid (812 ms) trace=4bf92f35…
23:10:05.002 WARN  [os]  cmr.pick       camera permission denied
23:10:06.400 FATAL [ui]  app.render     TypeError: Cannot read property 'name' of undefined
```

- `debug`/`info` → `console.log`; `warn` → `console.warn`; `error`/`fatal` → `console.error`. So in dev: Metro terminal + DevTools Console for all; LogBox on the phone shows warn (yellow) and error (red).
- **LogBox noise:** expected `warn`s from the API (driver typed a wrong password) would show yellow toasts on every attempt. Builder's call: if it proves noisy on the phone, route `warn` with `source: 'api'` to `console.log` and keep LogBox for `error`/`fatal`. Start with the plain mapping above.

## Instrumentation — what logs what

**api — `src/api/http/HttpApi.ts`** (`request`/`send`):
- `request` takes an options object `{ area, route, timeoutMs? }`; each `Api` method passes it (32 call sites), e.g. `completeTrip` → `area: 'trip.complete', route: '/trips/{trip}/complete'`.
- Adds `traceparent: 00-<trace 32 hex>-<span 16 hex>-01` to every request. Random hex from `Math.random` is acceptable (correlation, not security); builder may use `crypto.getRandomValues` if Hermes offers it.
- Success: `debug` with method, route, status, duration.
- Failure, before the `ApiError` is thrown: status, duration, ApiError code, and the response body — see **Response bodies** below. Take the copy with `response.clone()` before `validationError` reads the body. Non-JSON answers (Cloudflare page, 5xx) likewise.
- No response: the original thrown error (iOS reason such as `Network request failed`) — today swallowed at `send`'s `catch` (`HttpApi.ts:90`). Timeout: `error` with `timed out after <n> ms`, logged once in `request`; `send`'s catch skips logging when `signal.aborted` (the abort makes fetch reject too).
- `clearToken`'s swallowing catch (`HttpApi.ts:137`) logs at `error`, `auth.token_clear`.
- The logger never sees headers or request bodies.

**Response bodies (owner, 02.12.).** Per `API.md` (Errors) a refusal is JSON `{ code, params, message }`; for 401 and other non-2xx the body may be anything. `params` can carry data (e.g. `plate` for `trip.not_behind_truck`). So `http.response` holds only:
- a body with a `code`: the `code` and the **names** of `params` keys, never their values, never `message` — e.g. `{"code":"trip.not_behind_truck","params":["plate"]}`;
- any other body (no `code`, or not JSON): nothing but its content type and length — e.g. `text/html, 1532 bytes`.

**os — `src/device/*`, `src/features/trip/CmrPicker.tsx`, AsyncStorage helpers, swallowing catches in screens:**
- Every `catch` that swallows today logs the caught error with its area before doing what it does now; behaviour does not change: `location.ts` ×2, `notifications.ts` ×4, `haptics.ts`, `CmrPicker.tsx:58` (image processing failed → toast + `null`), `languagePreference.ts` ×2, `api/index.ts` scenario storage ×2, `_layout.tsx:19` (splash), `(tabs)/trip/index.tsx:77` (report position).
- `links.ts` and `maps.ts` do not catch; they throw and their callers catch and show `errorText` (`trip/index.tsx:106`, `complete.tsx:73`, `company.tsx:18`). Those call sites pass their area to `errorText`. **The error message of `Linking.openURL` is never logged** — its URL can hold a phone number, coordinates or an address; log `error.type` and the URL scheme only (`tel`, `maps`, `https`).
- Permission results that are refused: `warn` (`notifications.permission`, `location.permission`, `cmr.camera_permission` — checked at `CmrPicker.tsx:65`; the photo library has no denial check today, none is added). Granted: nothing (or `debug`, builder's call).
- Pickers: a cancelled pick is not an error (nothing logged).

**ui:**
- `src/app/_layout.tsx` `ErrorBoundary` (Expo Router's `ErrorBoundaryProps` has `error: Error`): logs `fatal`, `area: 'app.render'`, with stack. Today the error is dropped (`error={null}`). In dev React 19 also prints the caught error itself (`console.error`), so a crash shows twice in the console — accepted, not ours to dedupe.
- `src/api/errors.ts` `errorText`: the one place every on-screen error passes (19 call sites, some during render, some in callbacks such as `queries.ts` `onError` and `company.tsx:18`). Logs the error at `error` (unknown) or `warn` (known code) — dropped by the once-per-error rule when HttpApi already logged it, so in practice it catches non-API errors. The once-rule also stops repeats on re-render, independent of the React Compiler's memoization. `errorText` takes an optional `area`; call sites pass theirs where cheap (always for `pickCmr`, `openLink`, `callNumber`), otherwise `area: 'ui.message'`.
- `src/api/queryClient.ts` Query/Mutation cache `onError`: logs errors not yet logged (background refetch failures nobody shows), area from the query key's first element (`'cabin'` → `'cabin.load'`).

**app:**
- Start: `info`, `app.start` (version, environment) — once, from the root layout.
- Global handler: `ErrorUtils.setGlobalHandler` wrapping the previous handler (keep RN's red box in dev) → `fatal`, `app.unhandled`. Installed at module load of the root layout, before anything else runs.
- Unhandled promise rejections: best effort via `HermesInternal?.enablePromiseRejectionTracker` → `error`, `app.unhandled_rejection`; if it is missing on RN 0.88, skip and say so in the code.
- `traceparent` randomness: `crypto.getRandomValues` when present, else `Math.random`.
- Login/`me`/logout: `log.setUser(driver.ulid | null)`.

## Testing

Following the project's rule (tests for every function and scenario, then review before the phone), but no noise in existing tests:
- Logger: severity → sink, sink that throws is isolated, once-per-error, context/user fields, no sink → silent.
- Console sink: line format per severity, console method per severity.
- HttpApi: `traceparent` format on every request; success → debug event with route template (not the concrete path); 4xx known code → warn with body; non-JSON → error; network → error with original reason; timeout → error; **no header, token or request body in any event** (assert on the login call).
- Instrumented device catches: one test per module that the caught error is logged and the return value is unchanged.
- ErrorBoundary and `errorText` log once; QueryCache logs a not-yet-logged error.
- All existing tests pass unchanged; typecheck clean.
- Mock mode (`EXPO_PUBLIC_API_MODE=mock`) uses `MockApi` and produces no `api` events — expected; os/ui/app events still log.

## Left to the builder

- Module layout under `src/log/` (types, logger, consoleSink, context, traceparent).
- Exact areas per call site, following the naming rule.
- How `route` is passed through `request` (extra argument or options object).
- Whether granted permissions log at `debug`.
- The LogBox-noise fallback above, if the phone shows it is needed.

## Step 2 — built (2026-12-11, Sentry)

The owner chose Sentry cloud (free Developer plan) and asked for the whole flow of use in the Release log, not only
failures: a first drive test during a pause gave no alert and nothing said why.

- `src/log/sentrySink.ts`: a `Sink` over `@sentry/react-native`. Every event from `info` up goes to Sentry logs
  (`Sentry.logger.<level>`) with flat attributes (`source`, `area`, `session_id`, `http.*`, `error.*`, `attr.*`);
  `error`/`fatal` also become issues (`captureException` with the scrubbed type, message and stack). `debug` is never
  sent. The driver id (ulid) is the Sentry user.
- `startSentry`: only a Release build (`!__DEV__`) with `EXPO_PUBLIC_SENTRY_DSN`. `sendDefaultPii: false`, `enableLogs`,
  `logsOrigin: 'js'`, no console capture, no screenshots or view hierarchy, no tracing or replay. Uncaught JS errors stay
  with Sentry's handler (it flushes before the app goes down; our `fatal` for them is a log only); unhandled rejections
  stay with ours (Hermes keeps one tracker).
- `Sink.flush` / `flushLogs()`: every background task run ends with it, since the system may suspend the app then.
- Logging starts in the app entry (`src/log/boot.ts`, imported by `index.ts` before the tasks), so a headless start is
  logged too.
- Events added for the flow: every screen (`app.navigate`, route template), front/background with permissions
  (`app.state`), every driver action (`useApiMutation`: started/done), every request that worked (`info`), the CMR kind
  picked, and every step of the movement check (`tracking.*`; see `trackingLog.ts`: why a delivery did or did not
  alert, with speeds, accuracies, run length and the distance from the pause start rounded to 10 m — never a
  coordinate or an id).
- Source map upload is off (`disableAutoUpload`) until a `SENTRY_AUTH_TOKEN` is set up for builds.
- Scrubbing stays in our logger (anti-goals above), not only in the vendor's settings.
- Still later: the server reads `traceparent` and writes the same contract with `service: 'toura-server'`.
