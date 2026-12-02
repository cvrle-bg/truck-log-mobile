# App Logging (step 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every failure in the app is logged once, with its real reason and where it came from (api / os / ui / app), in one contract; development builds print it to the console.

**Architecture:** A small logger (`src/log/`) with sinks; app code calls only `log.*`. The console sink is installed by the root layout in development (not in Jest). `HttpApi` logs every call with a route template and sends a W3C `traceparent`; swallowing catches, the error boundary, `errorText` and the query cache log what they catch. A `WeakSet` keeps one event per error object.

**Tech Stack:** Expo SDK 58, React Native 0.88 (Hermes), Expo Router, TanStack Query 5, TypeScript, Jest (`jest-expo`, React Compiler on).

**Spec:** `docs/superpowers/specs/2026-12-02-app-logging-design.md`

## Global Constraints

- No new dependency. Use `expo-constants` and `expo-device` (installed).
- Never in any event: headers, tokens, the Cloudflare service token, passwords, request bodies, successful response bodies, email, name, phone number, coordinates/addresses, URLs of `Linking` calls, file contents.
- Failure response bodies: a body with `code` → `{"code":…,"params":[<key names>]}` (no values, no `message`); anything else → `<content type>, <n> bytes`.
- `route` is always the template (`/trips/{trip}/complete`), never the concrete path.
- Logging never throws and never changes behaviour: every existing return value, toast and test stays as it is.
- Console sink only when `__DEV__ && process.env.NODE_ENV !== 'test'`.
- Area naming `<feature>.<action>`, lowercase, `snake_case` after the dot.
- Code, comments, log messages in English. Do not stage `notes/`. Stage by path.
- Run per task: `npx jest <the task's test files>`; `npx tsc --noEmit`. Full `npx jest` in the last task.

## Review Focus

1. A 422 whose `params` hold a plate (`trip.not_behind_truck`) — the plate must not appear in the event. → Task 3 test `failure body keeps code and param names only`.
2. The login call — password, token (request body and success response) must not appear anywhere. → Task 3 test `login leaves no secret in any event`.
3. A screen that renders the same error many times (pull-to-refresh error text) — one event, not one per render. → Task 5 test `errorText logs an error once across renders`.
4. Start-block hints (`startBlockText`) build a fresh `ApiError` on every render — they are state, not failures, and must not log. → Task 5 test `startBlockText does not log`.
5. A timeout — one `error` event, not two (the abort also rejects fetch). → Task 3 test `timeout logs once`.

---

### Task 1: Contract and logger

**Files:**
- Create: `src/log/types.ts`, `src/log/logger.ts`
- Test: `src/log/__tests__/logger.test.ts`

**Interfaces:**
- Produces:
  - `types.ts`: `Severity`, `Source`, `LogEvent`, `LogContext` exactly as in the spec's „The contract”; `type LogInput = Omit<LogEvent, 'time' | 'severity'> & { cause?: unknown }` (`cause` = the caught value; the logger fills `error` from it when `error` is absent).
  - `logger.ts`: `interface Sink { write(event: LogEvent, context: LogContext): void }`; `addSink(sink: Sink): () => void`; `setContext(partial: Partial<LogContext>): void`; `log.debug|info|warn|error|fatal(input: LogInput): void`; `log.setUser(id: string | null): void`; `isLogged(value: unknown): boolean`; `errorFields(value: unknown): LogEvent['error']` (Error → type=name, message, stack, code from `ApiError.code` or `(e as {code?}).code` when string; string → type 'string'; other → type typeof).
  - Default context: `{ service: 'toura-mobile', version: 'unknown', environment: __DEV__ ? 'development' : 'production', session_id: <random 16 hex>, device: { os: 'unknown', os_version: 'unknown', model: 'unknown' } }`.

- [ ] **Step 1: Write failing tests** in `logger.test.ts` (each test removes its sink in `afterEach`):
  - `writes nothing without a sink` — `log.error({ source:'app', area:'app.test', message:'x' })` does not throw.
  - `writes the event with time and severity` — memory sink gets `{ severity:'warn', source:'os', area:'cmr.pick', message:'m' }` and an ISO `time`.
  - `fills error from cause` — `cause: new TypeError('boom')` → `event.error` `{ type:'TypeError', message:'boom', stack: expect.any(String) }`; `cause: new ApiError('trip.cmr_required')` → `error.code === 'trip.cmr_required'`.
  - `one event per error object at warn and above` — same `Error` logged twice via `log.error` → 1 event; `isLogged(err) === true`; same object at `debug` twice → 2 events and `isLogged` false.
  - `a throwing sink does not stop others or throw` — sink A throws, sink B still receives.
  - `setUser adds and clears user` — after `log.setUser('01J…')` context.user is `{ id:'01J…' }`; after `setUser(null)` it is `undefined`.
  - `addSink returns remove` — after remove, no more writes.

- [ ] **Step 2: Run** `npx jest src/log/__tests__/logger.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `types.ts` and `logger.ts`. Module-level `sinks: Set<Sink>`, `context: LogContext`, `logged = new WeakSet<object>()`. `write` builds the event, skips it when `cause`/its error object is already in `logged` (severity ≥ warn), adds objects to `logged` at ≥ warn, calls each sink in its own `try/catch`.
- [ ] **Step 4: Run** the test — Expected: PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `git add src/log/types.ts src/log/logger.ts src/log/__tests__/logger.test.ts` — `feat(log): contract and logger with sinks`

### Task 2: Console sink, device context, install in development

**Files:**
- Create: `src/log/consoleSink.ts`, `src/log/context.ts`, `src/log/install.ts`
- Modify: `src/app/_layout.tsx` (top of module, after imports)
- Test: `src/log/__tests__/consoleSink.test.ts`, `src/log/__tests__/context.test.ts`

**Interfaces:**
- Consumes: `Sink`, `addSink`, `setContext`, `log` (Task 1).
- Produces: `consoleSink: Sink`; `formatLine(event: LogEvent): string`; `deviceContext(): Partial<LogContext>`; `installLogging(): void` (idempotent; called once at module load of `_layout.tsx`).

- [ ] **Step 1: Write failing tests**
  - `formatLine` for an api event `{ severity:'warn', source:'api', area:'trip.complete', message:'request failed', error:{type:'ApiError',message:'trip.cmr_required',code:'trip.cmr_required'}, http:{method:'POST',route:'/trips/{trip}/complete',status:422,duration_ms:812,trace_id:'4bf92f3577b34da6a3ce929d0e0e4736'} }` matches `/^\d\d:\d\d:\d\d\.\d{3} WARN  \[api\] trip\.complete +POST \/trips\/\{trip\}\/complete → 422 trip\.cmr_required \(812 ms\) trace=4bf92f35/`.
  - `formatLine` for an os event without http: `… ERROR [os]  location.position  TypeError: boom`.
  - console method per severity: debug/info → `console.log`, warn → `console.warn`, error/fatal → `console.error` (spy with `jest.spyOn(console, …).mockImplementation(() => {})`); second argument is the event object.
  - `deviceContext()` with `expo-device` mocked (`osName:'iOS'`, `osVersion:'27.1'`, `modelName:'iPhone 17 Pro'`) and `expo-constants` (`expoConfig.version:'1.0.0'`, `nativeBuildVersion` when present) → `{ version:'1.0.0 (12)', device:{ os:'iOS', os_version:'27.1', model:'iPhone 17 Pro' } }`; missing values → `'unknown'`.
- [ ] **Step 2: Run** `npx jest src/log/__tests__/consoleSink.test.ts src/log/__tests__/context.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Time as local `HH:MM:SS.mmm`; severity padded to 5; `trace=` first 8 hex. `installLogging()`: `setContext(deviceContext())`; when `__DEV__ && process.env.NODE_ENV !== 'test'` add `consoleSink`. In `_layout.tsx` call `installLogging()` right after the imports (before `SplashScreen.preventAutoHideAsync`).
- [ ] **Step 4: Run** the tests — PASS; `npx jest src/__tests__/app` still passes and prints no log lines; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** the five paths — `feat(log): console sink and device context in development`

### Task 3: API calls — route templates, traceparent, outcome events, user

**Files:**
- Create: `src/log/traceparent.ts`, `src/log/httpBody.ts`
- Modify: `src/api/http/HttpApi.ts` (whole request path and every method)
- Test: `src/log/__tests__/traceparent.test.ts`, `src/log/__tests__/httpBody.test.ts`, `src/api/__tests__/HttpApi.test.ts` (new `describe('HttpApi logging')`)

**Interfaces:**
- Consumes: `log`, `addSink`, `isLogged` (Task 1).
- Produces:
  - `newTraceparent(): { header: string; traceId: string }` — `00-<32 hex>-<16 hex>-01`; `crypto.getRandomValues` when `globalThis.crypto?.getRandomValues` exists, else `Math.random`; never all zeros.
  - `summarizeBody(contentType: string, text: string): string` — the Global Constraints rule.
  - `HttpApi.request<T>(method: Method, route: string, opts: { area: string; params?: Record<string, string>; body?: unknown; timeoutMs?: number }): Promise<T>` — builds the path by replacing `{name}` in `route` with `segment(params[name])`; a missing param throws (programming error).

Areas and routes (one per method):

| method | area | route |
|---|---|---|
| login | auth.login | /login |
| logout | auth.logout | /logout |
| me | auth.me | /me |
| updateMe | settings.profile | /me |
| cabin | trip.cabin | /cabin |
| plannedTrips | planned.list | /trips/planned |
| trip | trip.load | /trips/{trip} |
| acceptTrip / rejectTrip / startTrip | planned.accept / planned.reject / planned.start | /trips/{trip}/accept · /reject · /start |
| advanceStatus | trip.status | /trips/{trip}/advance-status |
| sendStatusLocation | trip.status_location | /trips/{trip}/statuses/{status}/location |
| completeTrip | trip.complete | /trips/{trip}/complete |
| pauseKinds / startPause / endPause | pause.kinds / pause.start / pause.end | /pause-kinds · /trips/{trip}/pauses · /trips/{trip}/pauses/end |
| schengen | schengen.load | /schengen |
| recordBorderCrossing / addCrossing | crossing.border / crossing.add | /eu-crossings/border · /eu-crossings |
| crossingRemovalPlan / undoCrossing | crossing.removal_plan / crossing.undo | /eu-crossings/{crossing}/removal-plan · /eu-crossings/{crossing} |
| company / leaveCompany | company.load / company.leave | /company · /company/leave |
| myVehicles | vehicles.load | /my-vehicles |
| companyRequests / acceptRequest / declineRequest | company.requests / company.request_accept / company.request_decline | /company-requests · /company-requests/{request}/accept · /decline |
| notifications / markNotificationRead | notifications.list / notifications.read | /notifications · /notifications/{notification}/read |
| notificationPrefs / setNotificationPrefs | notifications.prefs / notifications.prefs_save | /notification-prefs |

Events (`source: 'api'`, `http: { method, route, status?, duration_ms, trace_id, response? }`):
- 2xx → `debug`, message `request ok`.
- Thrown `ApiError` with a known domain code (anything but `unknown`, `network`, `access.denied`) → `warn`, message `request refused`, `cause` = the ApiError, `response` = summary.
- `unknown` / `access.denied` (5xx, non-JSON, other non-2xx) → `error`, `request failed`, with `response` summary.
- No response → `error`, `no response`, `cause` = the original fetch error (not logged when `signal.aborted`).
- Timeout (in `request`) → `error`, `timed out after <ms> ms`, `cause` = the thrown `ApiError('network')`.
- `clearToken` catch → `error`, area `auth.token_clear`, source `os`.
- User: `login` → `log.setUser(driver.ulid)`; `me` → `setUser(driver?.ulid ?? null)` on success; `clearToken` → `setUser(null)`.
- The `traceparent` header is added in `send` next to `Accept`. The body copy for the summary comes from `response.clone().text()` before `validationError` reads it.

- [ ] **Step 1: Write failing tests**
  - traceparent: `matches /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/`; two calls differ.
  - httpBody: `summarizeBody('application/json', '{"code":"trip.not_behind_truck","params":{"plate":"BG-123-AB"},"message":"x"}')` → `'{"code":"trip.not_behind_truck","params":["plate"]}'`; `('application/json','{"message":"Forbidden","ip_address":"1.2.3.4"}')` → `'application/json, 44 bytes'`; `('text/html','<html>…')` → `'text/html, <n> bytes'`; invalid JSON → type and length.
  - HttpApi logging (memory sink): `every request sends a traceparent`; `success logs debug with the route template` (`api.trip('01J…')` → `http.route === '/trips/{trip}'`, no `'01J'` anywhere in `JSON.stringify(event)`); `failure body keeps code and param names only` (422 `trip.not_behind_truck` with plate → event JSON has no `BG-123-AB`, `severity:'warn'`); `non-JSON 403 logs error with type and length`; `network failure logs the original reason` (fetch rejects `new TypeError('Network request failed')` → `error.message === 'Network request failed'`); `timeout logs once` (fake timers, fetch never resolves → exactly one event, message `timed out after 20000 ms`); `login leaves no secret in any event` (login 200 then 422 — `JSON.stringify(events)` contains neither the password, the token, `Authorization`, the service token id/secret, nor the email); `login sets and logout clears the user`.
  - All existing `HttpApi.test.ts` tests still pass unchanged (URLs and bodies identical).
- [ ] **Step 2: Run** `npx jest src/log/__tests__/traceparent.test.ts src/log/__tests__/httpBody.test.ts src/api/__tests__/HttpApi.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** `traceparent.ts`, `httpBody.ts`, then refactor `HttpApi` (`request` signature above; every method passes its row of the table).
- [ ] **Step 4: Run** the three test files — PASS; `npx jest src/api` PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** the five paths — `feat(log): API calls logged with route template and traceparent`

### Task 4: OS calls — swallowing catches, denied permissions, links

**Files:**
- Modify: `src/device/location.ts`, `src/device/notifications.ts`, `src/device/haptics.ts`, `src/device/links.ts`, `src/device/maps.ts`, `src/features/trip/CmrPicker.tsx`, `src/i18n/languagePreference.ts`, `src/api/index.ts`, `src/app/_layout.tsx:19`, `src/app/(tabs)/trip/index.tsx:69-80`
- Test: existing `src/device/__tests__/{location,notifications,links,maps,device}.test.ts`, `src/features/trip/__tests__/CmrPicker.test.ts`

**Interfaces:**
- Consumes: `log`, `addSink` (Task 1).
- Produces: `class LinkOpenError extends Error` in `links.ts` (`name = 'LinkOpenError'`, `message = 'Could not open a <scheme> link'`) — thrown by `callNumber`, `openLink`, `openNavigation` instead of the raw `Linking` error; carries no URL.

Events (`source: 'os'`, `cause` = the caught value, return values unchanged):

| place | area | severity |
|---|---|---|
| `getQuickPosition` catch | location.position | error |
| `getLastKnownCoords` catch | location.last_known | error |
| foreground permission refused (`hasForegroundPermission` returns false after asking or when it cannot ask) | location.permission | warn, no cause |
| `hasNotificationPermission` / `ensureNotificationPermission` catch | notifications.permission | error |
| `ensureNotificationPermission` returns false | notifications.permission | warn, no cause |
| `schedulePauseReminder` / `cancelPauseReminder` catch | notifications.reminder | error |
| `haptic` rejection | device.haptic | debug |
| `CmrPicker` `shrinkPhoto` catch | cmr.prepare | error |
| camera permission refused (`CmrPicker.tsx:65`) | cmr.camera_permission | warn |
| `loadLanguageChoice` / `saveLanguageChoice` catch | settings.language | error |
| `loadSavedScenario` / `saveScenario` catch | settings.scenario | error |
| splash `preventAutoHideAsync` catch | app.splash | debug |
| `reportPosition` catch | trip.status_location | error |
| `Linking` failure in links/maps (log `error.type` only + `attributes: { scheme }`, then throw `LinkOpenError`) | device.link | error |

- [ ] **Step 1: Write failing tests** (memory sink) — one per row group: e.g. `getQuickPosition logs and still returns null when the reading throws`; `ensureNotificationPermission logs warn when refused`; `schedulePauseReminder logs and does not throw`; `callNumber throws LinkOpenError without the number and logs scheme tel` (assert the phone digits are absent from `JSON.stringify(events)` and from the thrown message); `openNavigation failure carries no coordinates`; `shrinkPhoto failure logs cmr.prepare and returns null`; `camera refused logs cmr.camera_permission`.
- [ ] **Step 2: Run** `npx jest src/device src/features/trip` — new tests FAIL.
- [ ] **Step 3: Implement** — add the `log.*` call inside each existing `catch`/branch; wrap `Linking.openURL` calls in links/maps.
- [ ] **Step 4: Run** `npx jest src/device src/features/trip src/i18n src/api` — PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** the modified and test paths — `feat(log): OS calls and swallowed errors are logged`

### Task 5: UI — errorText, error boundary, query cache

**Files:**
- Modify: `src/api/errors.ts`, `src/features/planned/startBlockText.ts:17`, `src/app/_layout.tsx:76-78`, `src/api/queryClient.ts`, `src/api/queries.ts:130`, call sites `src/app/(tabs)/trip/complete.tsx:65,74`, `src/app/(tabs)/trip/index.tsx:107,182`, `src/app/(tabs)/more/company.tsx:18`
- Test: `src/api/__tests__/errors.test.ts` (new), `src/api/__tests__/queryClient.test.ts`, `src/__tests__/app/session.test.tsx` (error boundary), `src/features/planned/__tests__/startBlockText.test.ts`

**Interfaces:**
- Consumes: `log`, `isLogged` (Task 1).
- Produces: `errorText(e: unknown, t: T, area = 'ui.message'): string` (logs, then returns the same text as today); `codeText(code: ErrorCode, params: Record<string,string>, t: T): string` (pure, no logging) — used by `startBlockText` instead of `errorText(new ApiError(...))`.

Events (`source: 'ui'`):
- `errorText`: `e` is an object and not yet logged → `warn` when `ApiError` with a known domain code, else `error`; `cause: e`. Non-objects (`null`, strings) → nothing.
- `ErrorBoundary({ error, retry })` → `fatal`, area `app.render`, `cause: error`; passes `error` on (`FullScreenError error={error}` keeps showing the generic text because a render error is not an `ApiError`).
- `createQueryClient` cache `onError`: not yet logged → `error`, area `<queryKey[0]>.load` for queries, `mutation` for mutations, `cause: error`; existing sign-out behaviour unchanged.
- Call-site areas: `complete.tsx:65` → `cmr.pick`, `:74` → `cmr.open`, `trip/index.tsx:107` → `trip.device_action`, `:182` (Call dispatcher) → `trip.call_dispatcher`, `company.tsx:18` → `company.call`, `queries.ts:130` → `mutation`.

- [ ] **Step 1: Write failing tests** — `errorText logs an error once across renders` (render a component calling `errorText(sameError, t)` and re-render 3× → 1 event); `errorText does not log null`; `errorText returns the same text as before` (known code, unknown, null); `startBlockText does not log`; `error boundary logs fatal app.render with the stack`; `a background query failure is logged once`; `an error HttpApi already logged is not logged again by the cache or errorText` (`isLogged` true → no new event).
- [ ] **Step 2: Run** `npx jest src/api src/__tests__/app src/features/planned` — new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** the paths — `feat(log): on-screen errors, crashes and query failures are logged`

### Task 6: App — start, unhandled errors and rejections

**Files:**
- Modify: `src/log/install.ts`
- Test: `src/log/__tests__/install.test.ts`

**Interfaces:**
- Consumes: `log`, `addSink`, `deviceContext` (Tasks 1–2).
- Produces: `installLogging()` additionally: `info` `app.start` (message `app started`, `attributes: { environment }`) once; wraps `ErrorUtils.setGlobalHandler` keeping the previous handler (`fatal`, `app.unhandled`, `attributes: { is_fatal }`); `HermesInternal?.enablePromiseRejectionTracker?.({ allRejections: true, onUnhandled: (id, reason) => log.error({ source:'app', area:'app.unhandled_rejection', message:'unhandled promise rejection', cause: reason }) })` when available — if not, a code comment says it is skipped on this runtime.

- [ ] **Step 1: Write failing tests** — `installLogging logs app.start once` (call twice → one event); `global handler logs fatal and calls the previous handler` (stub `global.ErrorUtils` with get/set); `rejection tracker logs when Hermes offers it` (stub `global.HermesInternal`); `missing HermesInternal does not throw`.
- [ ] **Step 2: Run** `npx jest src/log/__tests__/install.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** — `feat(log): app start, unhandled errors and rejections`

### Task 7: Whole-branch verification and the phone

- [ ] **Step 1:** `npx jest` — all tests pass, no log lines printed by the suite. `npx tsc --noEmit` clean.
- [ ] **Step 2:** `grep -rn "console\.\(log\|warn\|error\)" src --include='*.ts' --include='*.tsx' | grep -v __tests__` — only `src/log/consoleSink.ts`.
- [ ] **Step 3:** Code review of the branch (fresh reviewer), with the Global Constraints and Review Focus as the checklist; fix findings.
- [ ] **Step 4 (owner, on the phone, Metro already running):** reload the development app; reproduce the CMR „Complete” failure; read the `[api] trip.complete` line in Metro's output. Also: wrong password (one `warn` per attempt), airplane mode (`no response`).
- [ ] **Step 5:** Commit any fixes by path.
