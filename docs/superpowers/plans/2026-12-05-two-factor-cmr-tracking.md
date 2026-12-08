# Two-factor login, in-app CMR, pause tracking (tasks 17–19) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The driver app signs in with a two-factor code when the account has one and keeps its token fresh (17), shows the trip's CMR inside the app without saving it (18), and tells the server where a pause started and ended, and the driver when the truck drives during a pause or leaves a standing status (19).

**Architecture:** Three parts, each on its own branch, stacked so each can be merged into `main` on its own (A, then B, then C). `Api` grows by four calls; `HttpApi` speaks the server contract copied below; `MockApi` plays it back. Tracking keeps its rules in one pure function (`evaluateSample`) and its state in AsyncStorage, so the background task (no React mounted) and the tests run the same code.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript, Expo Router, TanStack Query v5, expo-location (present), expo-task-manager (new, ~58.0.15), react-native-webview (new, 14.0.1), Jest + @testing-library/react-native.

**Spec:** `notes/plans/real_server.md` → tasks 17, 18, 19a, 19b and „Šta treba da radi”; server code read 05.12.2026 19:46–19:48 (copied into „Server contract” below — the plan is the only source the executor needs).

## Server contract for 17–19 (copied, 05.12.2026)

```
POST /login                 { email, password, device_name }  → 200 { token, driver }
                            two-factor account → 422 { code: 'auth.two_factor_required', params: { challenge } }   // random 40 chars, valid 5 min
POST /login/two-factor      { challenge, code?, recovery_code?, device_name }  → 200 { token, driver }
                            wrong/expired challenge, wrong code, missing code → 422 auth.two_factor_invalid
                            throttle 'two-factor' (same budget as the web) → 429 auth.throttled { seconds }
                            account changed since the password → 422 auth.not_driver / auth.email_unverified / auth.two_factor_setup_required
POST /token/refresh         (Bearer) → 200 { token }   // the call's own token is deleted; the new one replaces it (one token per device_name)
                            tokens unused for 60 days are revoked daily (sanctum.inactivity_days); no expiry otherwise
GET  /trips/{trip}/cmr      (Bearer) → 200 the file itself: Content-Type = the CMR's mime (application/pdf | image/jpeg | image/png),
                            Content-Disposition inline, Cache-Control no-store; no CMR → 404 not_found; not allowed → 403 forbidden
PUT  /trips/{trip}/pauses/{pause}/location   { point: 'start'|'end', lat, lng } → 204 (also when the point is not kept)
                            'end' while the pause still runs → 422 pause.still_running; another trip's pause → 404
POST /trips/{trip}/pauses/{pause}/movement   { detected_at: iso, lat, lng, speed_kmh: int ≥ tracking.pause_speed_kmh } → 204
                            (kept once per pause; later reports change nothing) pause ended → 422 pause.none_running;
                            kind without alerts → 422 pause.no_movement_alerts; speed below threshold → 422 validation.invalid
throttle 'api-tracking' on both location and movement: 30/min per driver
Cabin.pdfjs   { module_url, worker_url, module_sha384, worker_sha384 }  // pdf.js legacy build on the API's host; hashes are base64 sha384
Cabin.tracking { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 500 }  // server values today
```

The owner's alert after `owner_after_min` is the server's job (a delayed job after the first movement report); the app sends nothing more for it.

## Global Constraints

- Branches, stacked: Part A `feature/two-factor` from `main`; Part B `feature/cmr-viewer` from the head of Part A; Part C `feature/pause-tracking` from the head of Part B. One commit per task, files added by path (`git add a b`), never `git add -A` / `.`; never commit `notes/`; commit messages in English, ending with the `Co-Authored-By` line the session gives.
- New dependencies, owner-approved 05.12.: `react-native-webview` (Task 5) and `expo-task-manager` (Task 9), each with `npx expo install <name>`. Nothing else.
- UI strings: the English text is the key (`t('…')`), Serbian goes into `src/i18n/sr.json`; formal „Vi” in error texts. The server's own `message` is never shown.
- Never log a token, the challenge, a 2FA or recovery code, a coordinate or a speed value; log only codes, routes and counts.
- The CMR file is never written to disk or the query cache beyond the screen's life, never shared, never opened in a browser.
- Never read or touch `.env*`; never read outside this repo. Read files with the Read tool; one shell command per call with full paths, no `cd`, `;`, `&&`, `|`.
- Before each commit: `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile test -- --silent` (all pass), `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile run typecheck`, `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile run lint` (0 errors, 0 warnings).
- Single test file: `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile test -- <path>`.
- `API.md` follows each part: the routes it starts using move from „not yet in the app” to the main table.

## Review Focus

1. A request still in flight with the old token answers 401 just after a refresh stored the new one → the driver stays signed in (the new token is not cleared). Test in Task 1.
2. The 2FA challenge expires (driver waits > 5 min, server says `auth.two_factor_invalid`) → the text says so and „Back” returns to the password step with the email kept; no crash, no stale challenge reused. Test in Task 3.
3. The CMR answer is not a file the viewer shows (a Cloudflare HTML page, an unknown mime, 404 after the CMR was replaced) → an error text with „Try again”, never a blank WebView and never the HTML rendered. Tests in Tasks 4 (API) and 5 (screen).
4. GPS gives no speed (`coords.speed` null or negative) or one jump → speed is derived from two samples ≥ 10 s apart, and a single fast sample never alerts (the 3 min sustain must hold). Test in Task 8.
5. The movement report fails (no signal, 5xx) → it is kept and sent with the next sample until the server answers 204 or a refusal code; it is never sent twice after a 204. Tests in Tasks 8 (rules) and 9 (task).

---

## Part A — two-factor login and token refresh (17), branch `feature/two-factor`

### Task 1: Token age and refresh

**Files:**
- Modify: `src/api/http/tokenStore.ts`, `src/api/http/HttpApi.ts`, `src/api/Api.ts`, `src/api/mock/MockApi.ts`, `src/app/_layout.tsx`
- Create: `src/api/useTokenRefresh.ts`
- Test: `src/api/__tests__/HttpApi.test.ts`, `src/api/__tests__/tokenStore.test.ts` (create if absent), `src/__tests__/app/rootLayout.test.tsx`

**Interfaces:**
- Produces: `TokenStore.issuedAt(): Promise<number | null>` (ms epoch; `set(token)` stores the token and `Date.now()` under a second SecureStore key `api-token-issued-at` with the same `TOKEN_KEYCHAIN_OPTIONS`; `clear()` drops both). `TOKEN_REFRESH_AFTER_MS = 3 * 24 * 60 * 60 * 1000` exported from `HttpApi.ts` (owner, 05.12.: 3 days for now). `Api.refreshTokenIfDue(): Promise<void>` — HttpApi: no token → nothing; `issuedAt` null or older than 3 days → `POST /token/refresh` (area `auth.refresh`) and `tokens.set(result.token)`; MockApi: resolves, does nothing. `useTokenRefresh(): void` — calls `api.refreshTokenIfDue()` once on mount and on every AppState change to `'active'`; a rejection is swallowed (already logged by HttpApi), except `auth.expired`, which runs `signOutLocally(queryClient)`.
- HttpApi rule change: a 401 clears the stored token only when the stored token is still the one this request sent (`send` keeps the token it read; `clearToken(sentToken)` compares before clearing). `auth.expired` is thrown either way.
- Concurrency: one refresh at a time (`private refreshing: Promise<void> | null`); a second call while one runs returns the same promise.

- [ ] **Step 1: Write the failing tests** — in `HttpApi.test.ts` (use the file's existing fake fetch and in-memory token store, extended with `issuedAt`):
  - `refreshTokenIfDue` with `issuedAt = now − 4 days` → one `POST /token/refresh` with the Bearer, then `tokens.get()` is the new token and `issuedAt` is ~now.
  - `issuedAt = now − 2 days` → no request. `issuedAt = null` with a token → refreshes. No token → no request.
  - two calls at once → one request.
  - refresh answers JSON 401 → token cleared, rejects `ApiError('auth.expired')`; answers 503 → token kept, rejects.
  - Review Focus 1: request A reads token `old`, refresh stores `new`, then A's fake response is a JSON 401 → `tokens.get()` is still `new`; A rejects `auth.expired`.
  - `tokenStore.test.ts`: `set` writes both keys, `clear` deletes both, `issuedAt` parses the stored number and gives null for a missing or non-numeric value (expo-secure-store is mocked in `jest.setup.ts`; read it first).
  - `rootLayout.test.tsx`: logged in → `refreshTokenIfDue` called once on mount and again after `AppState` `'change'` to `'active'`; a rejection with `auth.expired` shows the login screen.
- [ ] **Step 2: Run the three test files — expect FAIL** (missing `issuedAt`, `refreshTokenIfDue`).
- [ ] **Step 3: Implement** as in Interfaces; mount `useTokenRefresh()` in the root layout's logged-in branch next to `useRefetchOnAppFocus`. Log `info` „token refreshed” (area `auth.refresh`) on success; nothing else new.
- [ ] **Step 4: Run the three files — PASS; then the full checks from Global Constraints.**
- [ ] **Step 5: Commit** — `feat(auth): refresh the token every 3 days; a late 401 keeps a newer token`.

### Task 2: Two-factor sign-in in the API

**Files:**
- Modify: `src/api/types.ts`, `src/api/Api.ts`, `src/api/http/HttpApi.ts`, `src/api/mock/MockApi.ts`, `src/app/login.tsx` (only to compile against the new return type)
- Test: `src/api/__tests__/HttpApi.test.ts`, `src/api/__tests__/MockApi.test.ts`

**Interfaces:**
- Produces in `types.ts`: `type LoginResult = { kind: 'signed_in'; driver: Driver } | { kind: 'two_factor'; challenge: string }` and `type TwoFactorAnswer = { code: string } | { recovery_code: string }`.
- `Api.login(email, password): Promise<LoginResult>` — HttpApi: a 422 `auth.two_factor_required` with a non-empty `params.challenge` resolves `{ kind: 'two_factor', challenge }` (no token stored); without a challenge it rejects `ApiError('unknown')`. Everything else as today, wrapped as `{ kind: 'signed_in', driver }`.
- `Api.loginTwoFactor(challenge: string, answer: TwoFactorAnswer): Promise<Driver>` — HttpApi: `POST /login/two-factor` (area `auth.two_factor`) with `{ challenge, ...answer, device_name }` (the same `deviceName()` as login); stores the token like login, sets the log user, logs `info` „logged in”. A 401 there is not a session end: treat `/login/two-factor` like `/login` in `interpret` (`LOGIN_PATH` becomes a set of both paths).
- MockApi: password `'two-factor'` → `{ kind: 'two_factor', challenge: 'mock-challenge' }`; `loginTwoFactor('mock-challenge', { code: '123456' } | { recovery_code: 'ABCDE-12345' })` → signs in; anything else → `ApiError('auth.two_factor_invalid')`. Password `'wrong'` stays `auth.invalid`.
- `login.tsx` in this task: on `two_factor` it does nothing yet beyond compiling (Task 3 builds the step); on `signed_in` stores `driver` as today.

- [ ] **Step 1: Write the failing tests** — HttpApi: 422 body `{code:'auth.two_factor_required', params:{challenge:'c40'}}` → resolves `{kind:'two_factor', challenge:'c40'}` and `tokens.set` not called; the same with `params: []` → rejects `unknown`; `loginTwoFactor('c40', {code:'123456'})` sends exactly `{challenge:'c40', code:'123456', device_name:<name>}` and stores the token; `{recovery_code:'R'}` sends `recovery_code` and no `code`; a 422 `auth.two_factor_invalid` rejects with that code and stores nothing; a JSON 401 at `/login/two-factor` rejects `auth.invalid` and never calls `tokens.clear`; the logged events of both calls contain neither `'c40'` nor `'123456'` (scan `JSON.stringify(events)`). MockApi: the three cases above.
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Implement** as in Interfaces; update existing `login` callers and tests to the new return type.
- [ ] **Step 4: Run — PASS; full checks.**
- [ ] **Step 5: Commit** — `feat(auth): two-factor sign-in in the API`.

### Task 3: The two-factor step on the login screen

**Files:**
- Modify: `src/app/login.tsx`, `src/i18n/sr.json`, `API.md`
- Create: `src/features/auth/TwoFactorStep.tsx`
- Test: `src/__tests__/app/login.test.tsx`

**Interfaces:**
- Consumes: Task 2's `LoginResult`, `TwoFactorAnswer`, `api.loginTwoFactor`.
- The challenge lives only in `LoginScreen` state (never in a route param, never logged). Step 2 replaces the email/password fields on the same screen; the logo stays.
- `TwoFactorStep` props: `{ onSubmit(answer: TwoFactorAnswer): void; onBack(): void; pending: boolean; error: unknown }`. Default mode: field `testID="two-factor-code"`, `keyboardType="number-pad"`, `textContentType="oneTimeCode"`, `autoComplete="one-time-code"`, `maxLength={6}`, submits by itself when 6 digits are typed. A text button „Use a recovery code” switches to `testID="two-factor-recovery"` (plain text, `autoCapitalize="none"`, `autoCorrect={false}`); „Use the authenticator code” switches back. „Back” (`testID="two-factor-back"`) returns to step 1 with the email kept and the password cleared.
- Strings (English key → Serbian): „Two-factor code” → „Kod za dvostruku potvrdu”; „Enter the 6-digit code from your authenticator app.” → „Unesite šestocifreni kod iz aplikacije za autentifikaciju.”; „Use a recovery code” → „Koristi rezervni kod”; „Use the authenticator code” → „Koristi kod iz aplikacije”; „Recovery code” → „Rezervni kod”; „Confirm” → „Potvrdi”; „Back” → „Nazad” (none of these exist in `sr.json` yet; „Try again” does). Error texts come from `errorText` (task 16 has `auth.two_factor_invalid`, `auth.throttled`).
- `API.md`: `POST /login/two-factor` and `POST /token/refresh` move into the main table with their bodies; the login row documents the `two_factor_required` answer.

- [ ] **Step 1: Write the failing tests** — password `'two-factor'` (MockApi) → the code field appears, email/password fields gone, `me` not set; typing `123456` signs in (`me` = DRIVER) without pressing a button; `000000` → alert with the `auth.two_factor_invalid` text, field cleared; „Use a recovery code” → `ABCDE-12345` + Confirm signs in; Review Focus 2: an `auth.two_factor_invalid` answer then „Back” → email field still holds the address, password empty, the next login call sends a fresh password and no old challenge; `loginTwoFactor` rejecting `auth.throttled {seconds:'60'}` → the throttle text with 60; Serbian: header „Kod za dvostruku potvrdu”.
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run — PASS; full checks.**
- [ ] **Step 5: Commit** — `feat(login): two-factor code or recovery code after the password`.

---

## Part B — the CMR inside the app (18), branch `feature/cmr-viewer` (from Part A's head)

### Task 4: Fetching the CMR file

**Files:**
- Modify: `src/api/types.ts`, `src/api/Api.ts`, `src/api/http/HttpApi.ts`, `src/api/mock/MockApi.ts`, `src/api/queries.ts`
- Create: `src/api/mock/cmrSample.ts` (a tiny valid PNG and a tiny valid one-page PDF, as base64 constants)
- Test: `src/api/__tests__/HttpApi.test.ts`, `src/api/__tests__/MockApi.test.ts`

**Interfaces:**
- Produces: `type CmrMime = 'application/pdf' | 'image/jpeg' | 'image/png'`; `interface CmrFile { mime: CmrMime; base64: string }`; `Api.cmrFile(tripUlid: Ulid): Promise<CmrFile>`; `queryKeys.cmr(tripUlid)`; `useCmrFile(tripUlid: Ulid)` — `useQuery` with `gcTime: 0`, `staleTime: 0`, `retry: false`, so the bytes leave memory when the screen closes.
- HttpApi: `GET /trips/{trip}/cmr` (area `cmr.load`) with `Accept: application/pdf, image/jpeg, image/png, application/json`. A 2xx whose `Content-Type` (parameters stripped) is one of `CmrMime` → `arrayBuffer()` → base64 (chunked `String.fromCharCode` over 32 KiB slices, then `btoa`). Any other 2xx content type → `ApiError('unknown')`, logged `error` „unexpected file type” with the content type only. Non-2xx → the existing rules (`interpret`). The body is never summarized into the log.
- MockApi: the active trip's `cmr` set → the PNG when `cmr.mime` is an image, the PDF when `application/pdf`; `cmr` null → `ApiError('not_found')`.

- [ ] **Step 1: Write the failing tests** — 200 `application/pdf` body bytes `[0x25,0x50,0x44,0x46]` → `{mime:'application/pdf', base64:'JVBERg=='}`; `image/jpeg; charset=binary` → mime `image/jpeg`; Review Focus 3: 200 `text/html` → rejects `unknown`, and a 403 HTML page → `access.denied` (existing rule), 404 JSON `not_found` → `not_found`; base64 of 100 000 bytes equals Node's `Buffer.from(bytes).toString('base64')`; no logged event contains the base64. MockApi: pdf/png/not_found.
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run — PASS; full checks.**
- [ ] **Step 5: Commit** — `feat(cmr): load the CMR file into memory`.

### Task 5: The CMR screen (images, PDF on iPhone)

**Files:**
- Create: `src/app/(tabs)/trip/cmr.tsx`, `src/features/cmr/CmrViewer.tsx`
- Modify: `src/app/(tabs)/trip/_layout.tsx` (modal presentation, header with `CloseButton`), `src/app/(tabs)/trip/index.tsx:124-127` and `src/app/(tabs)/trip/complete.tsx:83` (the „CMR uploaded.” row gets `onPress={() => router.push('/trip/cmr')}` and a chevron), `package.json` (react-native-webview via `npx expo install react-native-webview`), `jest.setup.ts` (mock `react-native-webview`: `WebView` renders a `View` with `testID="webview"` that keeps `source`, `originWhitelist`, `javaScriptEnabled`, `onShouldStartLoadWithRequest` as props), `src/i18n/sr.json`
- Test: `src/__tests__/app/cmr.test.tsx`; update the cabin/complete tests that pressed the handler-less CMR row (ledger note from task 16)

**Interfaces:**
- Consumes: `useCmrFile`, `CmrFile`, `useCabin` (for `pdfjs`, used in Task 6), `CloseButton`.
- `CmrViewer({ file, pdfjs }: { file: CmrFile; pdfjs: Pdfjs })`: image → RN `Image` with `data:<mime>;base64,…`, `resizeMode="contain"`, pinch zoom via `ScrollView` `maximumZoomScale={4}` (iOS); PDF on iOS → `WebView` with `source={{ uri: 'data:application/pdf;base64,…' }}`, `originWhitelist={['data:*']}`, `javaScriptEnabled={false}`, `onShouldStartLoadWithRequest` allowing only the initial `data:` URL, `allowsLinkPreview={false}`, `dataDetectorTypes="none"`, `incognito`; PDF on Android → `null` placeholder until Task 6 (renders the CMR error state in this task; Task 6 replaces it).
- Screen: loading spinner; error → `errorText` + „Try again” (`refetch`); title „CMR”; X closes. No share, no save, no „open in browser”.
- Strings: „CMR” exists; add „The CMR could not be opened.” → „CMR nije moguće otvoriti.” (shown under `errorText` only for `unknown`).

- [ ] **Step 1: Write the failing tests** — trip with an image CMR: pressing „CMR uploaded.” opens the screen, an `Image` whose `source.uri` starts with `data:image/png;base64,`; PDF CMR on iOS (`Platform.OS` is ios in jest-expo's default preset — check `jest.config.js`): `webview` with `javaScriptEnabled` false and `source.uri` starting `data:application/pdf;base64,`, and `onShouldStartLoadWithRequest({url:'https://evil.example'})` returns false; `cmrFile` rejecting `unknown` → error text and „Try again” that calls `cmrFile` again; X → back; after closing, `queryClient.getQueryData(queryKeys.cmr(ulid))` is undefined (gcTime 0; advance timers if needed).
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Install the package, add the mock, implement.**
- [ ] **Step 4: Run — PASS; full checks.**
- [ ] **Step 5: Commit** — `feat(cmr): view the CMR in the app`.

### Task 6: PDF on Android through the server's pdf.js

**Files:**
- Create: `src/features/cmr/pdfjsPage.ts`
- Modify: `src/features/cmr/CmrViewer.tsx`, `API.md`
- Test: `src/features/cmr/__tests__/pdfjsPage.test.ts`, `src/__tests__/app/cmr.test.tsx`

**Interfaces:**
- Produces: `pdfjsPage(pdfjs: Pdfjs): string` — one HTML document (no CMR bytes inside it) that: has a CSP `default-src 'none'; script-src <module origin> 'sha256-…of its own inline script'; worker-src blob:; connect-src <worker origin>; img-src blob: data:; style-src 'unsafe-inline'`; loads `<script type="module" src="{module_url}" integrity="sha384-{module_sha384}" crossorigin="anonymous">`; fetches `worker_url`, checks `crypto.subtle.digest('SHA-384', bytes)` (base64) equals `worker_sha384`, and only then sets `pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([bytes], {type:'text/javascript'})), {type:'module'})`; waits for one `message` from React Native with the base64 PDF, renders every page to a `<canvas>` fitted to the width, and posts back `{"type":"ready","pages":n}` or `{"type":"error"}` (no details). A hash mismatch posts `error` and renders nothing.
- Android branch of `CmrViewer`: `WebView` with `source={{ html: pdfjsPage(pdfjs), baseUrl: new URL(pdfjs.module_url).origin }}` (an https origin = secure context for `crypto.subtle`), `javaScriptEnabled`, `originWhitelist={[that origin]}`, `onShouldStartLoadWithRequest` allowing only the initial load, `setSupportMultipleWindows={false}`, `allowFileAccess={false}`, `incognito`, `cacheEnabled={false}`; on `onLoadEnd` it `postMessage`s the base64; an `error` message from the page shows the error state with „Try again”.
- Values that must be escaped into the HTML (`module_url`, hashes): reject anything that is not an `https:` URL or not base64 (`/^[A-Za-z0-9+/]+={0,2}$/`) — then show the error state instead of building the page.
- `API.md`: `GET /trips/{trip}/cmr` into the main table; the CMR note says how Android verifies pdf.js.

- [ ] **Step 1: Write the failing tests** — `pdfjsPage` contains `integrity="sha384-<module_sha384>"` and the worker hash check, contains no `data:application/pdf`; an `http:` module URL or a hash with `"` → `CmrViewer` shows the error state (Platform mocked to android for that test); Android PDF: `webview` gets `source.baseUrl` = the module origin and `javaScriptEnabled` true; simulated `onMessage` `{"type":"error"}` → error text + „Try again”.
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run — PASS; full checks.** (The real render is checked on an Android phone later; the tests check the page and the wiring.)
- [ ] **Step 5: Commit** — `feat(cmr): Android shows the PDF with the server's verified pdf.js`.

---

## Part C — pause location and movement tracking (19), branch `feature/pause-tracking` (from Part B's head)

### Task 7: Where a pause started and ended (19a)

**Files:**
- Modify: `src/api/types.ts` (`type PausePoint = 'start' | 'end'`), `src/api/Api.ts`, `src/api/http/HttpApi.ts`, `src/api/mock/MockApi.ts`, `src/app/(tabs)/pause/index.tsx` (`onPauseStarted`), `src/features/pause/RunningPause.tsx` (`onPauseEnded`)
- Create: `src/features/pause/reportPausePosition.ts`
- Test: `src/api/__tests__/HttpApi.test.ts`, `src/__tests__/app/pause.test.tsx`

**Interfaces:**
- Produces: `Api.sendPauseLocation(tripUlid: Ulid, pauseUlid: Ulid, point: PausePoint, coords: Coords): Promise<void>` → `PUT /trips/{trip}/pauses/{pause}/location` body `{ point, lat, lng }`, area `pause.location`. `reportPausePosition(api, tripUlid, pauseUlid, point): Promise<Coords | null>` — `getQuickPosition()`; null → nothing, resolves null; then send and resolve the coords read (Task 9 keeps the start point as the pause's zone center, even when the send failed); never throws (failure logged `warn` area `pause.location`, as the status position does). Called without `await` after start (with the returned `pause.ulid`) and after end (with the `pause.ulid` the screen showed). MockApi: records the last call, resolves.

- [ ] **Step 1: Write the failing tests** — HttpApi route/body; pause screen: starting a pause sends `('start', pause.ulid)` with the mocked position; ending sends `('end', <running pause ulid>)` after the end call resolved (order checked); position null → no call; `sendPauseLocation` rejecting → the toast still says „Pause started.” and nothing else shows.
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run — PASS; full checks.**
- [ ] **Step 5: Commit** — `feat(pause): send where a pause started and ended`.

### Task 8: The tracking rules (pure)

**Files:**
- Create: `src/features/tracking/rules.ts`
- Test: `src/features/tracking/__tests__/rules.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface TrackingTarget {           // what to watch, from the cabin
    tripUlid: Ulid;
    pause: { ulid: Ulid; startedAt: Iso; center: Coords | null } | null;  // only a pause whose kind has alerts_on_movement; center = where it started
    fence: { statusUlid: Ulid; center: Coords } | null;  // only a standing status with a recorded point
    tracking: Tracking;
  }
  export interface Sample { at: number; coords: Coords; speedMps: number | null }
  export interface TrackingState {
    targetKey: string;                // `${tripUlid}|${pause?.ulid}|${fence?.statusUlid}`; a new key resets the rest
    pauseLeftZone: boolean;           // the phone left the pause's zone: location updates run from then on
    last: Sample | null;
    movingSince: number | null;
    lastDriverAlertAt: number | null;
    movement: { detectedAt: number; coords: Coords; speedKmh: number } | null;  // the report to send
    movementSent: boolean;
    fenceReminded: boolean;
  }
  export interface Region { identifier: string; latitude: number; longitude: number; radius: number; notifyOnEnter: false; notifyOnExit: true }
  export type Action = { type: 'alert_driver'; loud: boolean } | { type: 'report_movement' } | { type: 'fence_reminder' } | { type: 'start_location' };
  export const STANDING_STATUSES: StatusKindCode[] = ['awaiting_loading', 'loading', 'at_border', 'awaiting_unloading', 'unloading'];
  /** The pause zone's radius: large enough for the system to see a crossing reliably, small enough to notice a truck that drives off. */
  export const PAUSE_ZONE_M = 300;
  export function initialState(target: TrackingTarget): TrackingState;
  /** `pause:<ulid>` (PAUSE_ZONE_M around pause.center, when there is one) and `status:<ulid>` (static_fence_m around fence.center). */
  export function regionsFor(target: TrackingTarget): Region[];
  /** The system saw the phone leave a zone. */
  export function onZoneExit(target: TrackingTarget, state: TrackingState, identifier: string): { state: TrackingState; actions: Action[] };
  /** Location updates run only for a pause target whose zone was left, or that has no center to draw a zone around. */
  export function needsLocationUpdates(target: TrackingTarget, state: TrackingState): boolean;
  export function evaluateSample(target: TrackingTarget, state: TrackingState, sample: Sample): { state: TrackingState; actions: Action[] };
  export function distanceMeters(a: Coords, b: Coords): number;   // haversine
  ```
- Rules: speed km/h = `speedMps × 3.6` when `speedMps ≥ 0`; otherwise derived from `last` when `sample.at − last.at ≥ 10 000` ms (distance / time), else unknown (= not moving). Moving = speed > `pause_speed_kmh`. Pause target: first moving sample sets `movingSince`; a not-moving sample clears it. When moving and `at − movingSince ≥ pause_sustain_min` min: if `lastDriverAlertAt` null → `alert_driver {loud:false}` and set `movement` (detectedAt = movingSince, coords and rounded speed of this sample) and, unless `movementSent`, `report_movement`; else if `at − lastDriverAlertAt ≥ driver_repeat_min` min → `alert_driver {loud:true}`. `report_movement` is emitted on every sample while `movement` is set and `movementSent` false (Review Focus 5). Zones: `onZoneExit` for `status:<fence.statusUlid>` and not `fenceReminded` → `fence_reminder`, set `fenceReminded`; for `pause:<pause.ulid>` → `start_location`, set `pauseLeftZone`; an identifier of another target (a stale zone) → no action. Samples never trigger the fence (the status zone is the system's job), and `evaluateSample` without a pause target returns no actions.
- `movementSent` is set by the caller (Task 9) when the server answered 204 or a refusal code; the rules never set it.

- [ ] **Step 1: Write the failing tests** (thresholds 30 km/h, 3 min, 5 min, fence 500 m) — 2 min at 50 km/h → no action; 3 min → `alert_driver{loud:false}` + `report_movement`; 8 min → `alert_driver{loud:true}`; a stop at 2 min resets the sustain; Review Focus 4: `speedMps: null` with two samples 1 km apart 60 s → 60 km/h counts as moving; one sample at 200 km/h then stopped → no alert; samples 5 s apart with null speed → unknown; `movementSent: true` → no `report_movement`; a new pause ulid resets state; no pause target → speed never alerts; `regionsFor`: pause with center → `pause:<ulid>` radius 300, status → `status:<ulid>` radius 500, pause without center → no pause region; `onZoneExit('status:…')` → one `fence_reminder`, the second exit → nothing; `onZoneExit('pause:…')` → `start_location` and `needsLocationUpdates` becomes true (false before); `onZoneExit('pause:<old ulid>')` → nothing; pause without center → `needsLocationUpdates` true from the start; `distanceMeters` Belgrade→Novi Sad ≈ 70 km (±2 km).
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run — PASS; full checks.**
- [ ] **Step 5: Commit** — `feat(tracking): rules for movement during a pause and leaving a standing status`.

### Task 9: Background tracking (19b)

**Files:**
- Create: `src/features/tracking/task.ts` (defineTask at module scope), `src/features/tracking/store.ts`, `src/features/tracking/controller.ts`, `src/features/tracking/useTracking.ts`, `src/features/tracking/alerts.ts`
- Modify: `src/app/_layout.tsx` (first import: `@/features/tracking/task`; mount `useTracking()` in the logged-in branch), `src/app/(tabs)/trip/index.tsx` (`reportPosition` also saves the fence point), `src/app/(tabs)/pause/index.tsx` (the start point from `reportPausePosition` is saved as the pause point), `src/api/session.ts` (`signOutLocally` calls `stopTracking()`), `src/api/Api.ts`, `src/api/http/HttpApi.ts`, `src/api/mock/MockApi.ts`, `app.json` (expo-location plugin), `package.json` (`npx expo install expo-task-manager`), `jest.setup.ts` (mock expo-task-manager: `defineTask` stores each executor by name for tests; extend the expo-location mock with `startGeofencingAsync`, `stopGeofencingAsync`, `hasStartedGeofencingAsync`, `startLocationUpdatesAsync`, `stopLocationUpdatesAsync`, `hasStartedLocationUpdatesAsync`, `getBackgroundPermissionsAsync`, `requestBackgroundPermissionsAsync`, and `GeofencingEventType { Enter: 1, Exit: 2 }`), `src/i18n/sr.json`, `API.md`
- Test: `src/features/tracking/__tests__/task.test.ts`, `src/features/tracking/__tests__/controller.test.ts`, `src/__tests__/appConfig.test.ts`

**Interfaces:**
- Consumes: Task 8's rules; `getQuickPosition`; `api` from `src/api/index.ts`.
- `Api.reportMovement(tripUlid: Ulid, pauseUlid: Ulid, report: { detectedAt: Iso; coords: Coords; speedKmh: number }): Promise<void>` → `POST /trips/{trip}/pauses/{pause}/movement` body `{ detected_at, lat, lng, speed_kmh }`, area `pause.movement`. MockApi records it.
- `store.ts` (AsyncStorage key `tracking`): `saveTarget(target | null)`, `loadTarget()`, `saveState(state)`, `loadState()`, `saveFencePoint(statusUlid, coords)`, `loadFencePoint()`, `savePausePoint(pauseUlid, coords)`, `loadPausePoint()`; JSON, never logged; cleared by `stopTracking()`.
- Two tasks, both defined at module scope in `task.ts`: `ZONE_TASK = 'toura-zones'` (geofencing) and `LOCATION_TASK = 'toura-location'` (location updates). Zone handler: only `eventType === GeofencingEventType.Exit` counts (Enter and the initial-state report are ignored) → `onZoneExit(target, state, region.identifier)` → `fence_reminder` → `alerts.fenceReminder()`; `start_location` → `startLocationUpdates()` (below). Location handler: for each `data.locations[i]` → `Sample` → `evaluateSample` → run actions: `alert_driver` → `alerts.movementAlert(loud)`; `report_movement` → `api.reportMovement(...)`: resolves → `movementSent = true`; rejects with an ApiError whose code is a server refusal (`pause.none_running`, `pause.no_movement_alerts`, `validation.invalid`, `forbidden`, `not_found`) → `movementSent = true` (nothing to retry); `network`/`unknown`/`server.error`/`auth.throttled` → keep for the next sample. Errors in the handler are logged (`source: 'os'`, area `tracking.task`) and never thrown.
- `alerts.ts`: immediate local notifications (trigger `null`), fixed ids `movement-alert` and `fence-reminder`; Android channels `movement` (importance HIGH, sound) and `tracking-quiet` (DEFAULT, no sound); quiet alert → no sound; loud → `sound: 'default'`, `interruptionLevel: 'timeSensitive'` on iOS. Texts: movement „The truck is moving during the pause” / „End the pause if you are driving.” → „Kamion se kreće tokom pauze” / „Završite pauzu ako vozite.”; fence „Still at the stop?” / „You have moved away. Mark the next status if it is done.” → „Još ste na mestu?” / „Udaljili ste se. Označite sledeći status ako je gotov.”
- `controller.ts`: `targetFromCabin(cabin: Cabin, kinds: PauseKind[] | undefined, fencePoint, pausePoint): TrackingTarget | null` (pause target only when the open pause's kind has `alerts_on_movement`, its center the saved pause point of that pause or null; fence only when the current status's `kind_code` is in `STANDING_STATUSES` and the saved fence point is that status's); `syncTracking(target): Promise<void>` — target null → `stopTracking()`; a new target key → `saveTarget`, `saveState(initialState)`; then permission (below); then `Location.startGeofencingAsync(ZONE_TASK, regionsFor(target))` (again whenever the regions change; no regions → `stopGeofencingAsync` when started); then `needsLocationUpdates` → `startLocationUpdates()`, else stop them when started. `startLocationUpdates()` = `Location.startLocationUpdatesAsync(LOCATION_TASK, { accuracy: Balanced, distanceInterval: 50, timeInterval: 30_000, deferredUpdatesInterval: 60_000, activityType: AutomotiveNavigation, pausesUpdatesAutomatically: false, showsBackgroundLocationIndicator: true, foregroundService: { notificationTitle: t('Toura watches the truck during the pause'), notificationBody: t('The truck has left the pause spot.'), killServiceOnDestroy: false } })` when not already started. `stopTracking()` → stop both when started, clear the store; never throws. So while the truck stands, only the system's zones run; location updates (and Android's foreground-service notification) start only after the truck left the pause zone.
- Permission: background permission is asked only from `syncTracking` with a non-null target, only once per app run, and only after an `Alert` (title „Location while the app is closed” → „Lokacija dok je aplikacija zatvorena”; body: „During a pause and at a stop, Toura checks whether the truck moves, also when the app is closed. Your route is not sent — only where the truck started to drive during a pause.” → „Tokom pauze i na mestu utovara ili istovara Toura proverava da li se kamion kreće, i kad je aplikacija zatvorena. Putanja se ne šalje — samo mesto gde je kamion krenuo tokom pauze.”; buttons „Not now” → „Ne sada” / „Continue” → „Nastavi”; the two foreground-service texts → „Toura prati kamion tokom pauze” / „Kamion je napustio mesto pauze.”). Foreground first, then `requestBackgroundPermissionsAsync`. Refused → tracking stays off for this run, logged `warn` `tracking.permission`; nothing blocks the driver.
- `useTracking()`: watches `useCabin()` data, `usePauseKinds(active?.ulid ?? null)` and the saved points; calls `syncTracking(targetFromCabin(...))` when the computed target or its regions change.
- `trip/index.tsx` `reportPosition`: after a successful `sendStatusLocation`, `saveFencePoint(statusUlid, coords)`. `pause/index.tsx` `onPauseStarted`: the coords `reportPausePosition` resolves → `savePausePoint(pause.ulid, coords)`.
- `app.json` `expo-location` options: `isIosBackgroundLocationEnabled: true`, `isAndroidBackgroundLocationEnabled: true`, `isAndroidForegroundServiceEnabled: true`, `locationAlwaysAndWhenInUsePermission`: „Toura checks whether the truck moves during a pause or at a stop, also when the app is closed. Your route is not sent.”; `locationWhenInUsePermission` stays.
- `API.md`: location and movement routes into the main table.

- [ ] **Step 1: Write the failing tests** — `task.test.ts` (drive the stored executors with fake events and `data.locations`, fake timers): zone handler — `Exit` of `status:<ulid>` → one fence reminder, a second `Exit` → none, `Enter` → nothing; `Exit` of `pause:<ulid>` → `startLocationUpdatesAsync(LOCATION_TASK, …)` called once; location handler — 3 min of 50 km/h during an alerting pause → one quiet notification and one `reportMovement` with `speed_kmh` 50 and `detected_at` = the first moving sample; `reportMovement` rejecting `network` → sent again with the next location; then 204 → not sent again (Review Focus 5); rejecting `pause.none_running` → not sent again; 8 min → a loud notification; a handler called with `error` set → logs, no throw; no logged event contains a coordinate (scan for the test's lat value). `controller.test.ts`: `targetFromCabin` — pause of kind `towed` (no alerts) → no pause target; `break` with alerts and a saved point → target with center; status `loading` with a saved point → fence; `in_transit` → none; `syncTracking(null)` stops both; a pause target with a center → `startGeofencingAsync(ZONE_TASK, [pause region])` and no `startLocationUpdatesAsync`; a pause target without a center → location updates start at once; permission refused at the Alert („Not now”) → neither starts, no system prompt; „Continue” → foreground then background request, then start; called twice with the same target → started once; `signOutLocally` → both stopped. `pause.test.tsx`: starting a pause saves the start point for that pause. `appConfig.test.ts`: the three background flags and the always-text are set.
- [ ] **Step 2: Run — FAIL.**
- [ ] **Step 3: Install expo-task-manager, add the mocks, implement.**
- [ ] **Step 4: Run — PASS; full checks.** (Background behavior is checked on the phone in a new development build; tests cover the rules, the handler and the wiring.)
- [ ] **Step 5: Commit** — `feat(tracking): watch the truck during a pause and at a standing status`.

---

## Decisions in this plan (for the owner to confirm)

1. 2FA is a second step on the same login screen; the challenge stays only in memory.
2. Token refresh on app start and on return to the app, when the token is 3 days old (owner, 05.12.) or its age is unknown (tokens from before this change refresh once). A failed refresh never signs out, except the server's JSON 401.
3. A 401 clears the stored token only when it is still the token that request sent (a refresh may have replaced it).
4. CMR: images natively, PDF on iPhone natively in a WebView without JavaScript, PDF on Android with pdf.js bundled in the app (owner 06.12.); nothing written to disk; the bytes leave memory when the screen closes.
5. Zones first on iOS; on Android location updates run from the pause start with the service notification (owner 06.12., Android forbids starting them from the background); at the first such pause Android offers to turn off battery optimization. Zones first (owner, 05.12.; iOS since 06.12.): while the truck stands, only the system's zones run — 300 m around where the pause started, `static_fence_m` around where a standing status was marked. Leaving the status zone gives one reminder; leaving the pause zone starts location updates, which measure the speed. A zone is drawn only around a position at most 60 s old and 100 m vague (owner 07.12.): a pause without one (no permission, no fix, only a vague one) uses location updates from the start; a standing status without one gets its zone when the app, back in front, reads a good one. The system may report a zone exit a few minutes late; Android does not restart a closed app on a zone event, iOS does.
5a. Movement (owner 07.12.): speeds count only beyond both fixes' errors; first warning quiet, repeats every `driver_repeat_min` with sound. Before the first warning (and on Android every 10 min) the phone asks the server whether the pause still runs; a pause ended elsewhere stops being watched without a warning, no answer warns anyway. The report and the status and pause positions go through an outbox on the phone and are resent with their original body until the server answers (at most 24 h).
6. The „Always” location permission is asked only at the first pause with movement alerts or the first standing status, after our own explanation; refused → no tracking, nothing blocks. The explanation and permission texts are drafts — the lawyer review in `notes/later.md` („Tekst o praćenju i privatnost”) still applies before publishing.
7. Tracking needs a new development build (expo-task-manager, background modes); it does not run in Expo Go.
