# Real API contract (task 16) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app reads and sends exactly what the real truck-log driver API (`/api/v1`) does today, so nothing breaks on the real server: no crash on a trip without a truck, every server error code shown with the app's own text, completion and EU crossing decided by the server's flags.

**Architecture:** `src/api/types.ts` mirrors the server's contract (copied below, so no one needs the truck-log repo). `HttpApi` reads the JSON `{code, params}` of every non-2xx answer, not only 422. `MockApi` plays the same contract back. Screens read the server's flags (`can_complete`, `can_exit_eu`) instead of deciding.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript, Expo Router, TanStack Query v5, Jest + @testing-library/react-native.

**Spec:** `notes/plans/real_server.md` → „16. Ugovor kao na serveru”, and the server contract `truck-log/tests/Support/ApiContract.php` (read 03.12.2026 18:52, copied into „Server contract” below — the plan is the only source the executor needs).

## Server contract (copied, 03.12.2026)

Tokens: `?` = may be null; `[]` = list; a key ending in `?` may be absent. All ids are ULIDs except the notification's (UUID, still under the key `ulid`). Error `params` is always an object; an empty one may still arrive as `[]` from an older server build (seen on staging 03.12. at `/login`).

```
Driver          { ulid, name, email, locale: ?'sr'|'en' }
Error           { code, params: object }                 // every non-2xx under /api/v1 is JSON with this shape
Vehicle         { ulid, name, registration_plate }
DocumentFile    { ulid, type: 'cmr', file_name, mime, uploaded_at }          // no `url` any more
PauseKind       { code: PauseKindCode, name, limit_minutes: ?int, alerts_on_movement: bool }
PauseKindCode   'break'|'daily_rest'|'weekly_rest'|'fuel_food'|'breakdown'|'towed'
TripPause       { ulid, kind_code: PauseKindCode, started_at, ended_at: ?iso, limit_minutes: ?int }
Trip            { ulid, name, reference, vehicle: ?Vehicle, trailer: ?Vehicle, is_active, completed_at, accepted_at,
                  statuses, stops, cargo, cmr: ?DocumentFile, open_pause: ?TripPause, next_status_ulid: ?ulid,
                  current_status_ulid: ?ulid, cmr_required_to_complete: bool, can_complete: bool, start_block: ?{code, params} }
Tracking        { pause_speed_kmh: int, pause_sustain_min: int, driver_repeat_min: int, owner_after_min: int, static_fence_m: int }
Pdfjs           { module_url, worker_url, module_sha384, worker_sha384 }   // strings
Cabin           { active: ?Trip, planned_total, awaiting_answer, dispatcher_phone: ?string, in_eu, can_enter_eu, can_exit_eu,
                  pdfjs: Pdfjs, tracking: Tracking }
AppNotification { ulid: uuid, kind, title, body, target: ?{ screen, trip_ulid? }, created_at, read_at: ?iso }
(TripStatus, TripStop, Cargo, EuCrossing, Schengen, Company, MyVehicles, CompanyRequest: unchanged from src/api/types.ts)
```

Status → body (truck-log `bootstrap/app.php`): 401 `auth.expired`; 403 `forbidden`; 404 `not_found`; 422 a domain code or `validation.invalid`; 429 `auth.throttled` with `params.seconds` (int, from `Retry-After`, default 60); 5xx `server.error`; any other 4xx `request.invalid`. Wrong password is 422 `auth.invalid` (not 401). A non-JSON answer is Cloudflare's (unchanged rule: 5xx → `unknown`, else `access.denied`), except a non-JSON 429 (a Cloudflare rate-limit rule, planned) → `auth.throttled` with `seconds: '60'`.

Routes that change for the app: `GET /pause-kinds?trip={ulid}` (the trip's limits; another driver's trip → 403); `PATCH /me` takes `{ name }` only; `/notification-prefs` does not exist; `POST /notifications/{id}/read` takes the UUID. Routes used by later tasks (17–19), only documented here: `POST /login/two-factor`, `POST /token/refresh`, `GET /trips/{trip}/cmr`, `PUT /trips/{trip}/pauses/{pause}/location`, `POST /trips/{trip}/pauses/{pause}/movement`.

Every server code (43): `auth.email_unverified`, `auth.expired`, `auth.invalid`, `auth.not_driver`, `auth.throttled`, `auth.two_factor_invalid`, `auth.two_factor_required`, `auth.two_factor_setup_required`, `crossing.after_also_entry`, `crossing.after_also_exit`, `crossing.before_also_entry`, `crossing.before_also_exit`, `crossing.direction_not_offered`, `crossing.exit_before_entry`, `crossing.in_future`, `crossing.not_allowed`, `crossing.stay_overlaps`, `crossing.undo_expired`, `forbidden`, `not_found`, `pause.no_movement_alerts`, `pause.none_running`, `pause.not_allowed`, `pause.still_running`, `pause.unknown_kind`, `request.invalid`, `request.leave_company_first`, `request.unavailable`, `server.error`, `trip.all_statuses_done`, `trip.already_active`, `trip.already_answered`, `trip.cmr_required`, `trip.not_accepted`, `trip.not_active`, `trip.not_behind_truck`, `trip.not_planned`, `trip.pause_running`, `trip.status_already_reached`, `trip.statuses_pending`, `trip.truck_busy`, `validation.invalid`, `validation.reason_length`. App-only codes stay: `access.denied`, `network`, `unknown`.

## Global Constraints

- Branch `feature/real-api` from `main`. One commit per task, files added by path (`git add a b`), never `git add -A` / `.`; commit messages in English, ending with the `Co-Authored-By` line the session gives.
- No new dependency in this plan.
- UI strings: the English text is the key (`t('…')`), Serbian goes into `src/i18n/sr.json`; formal „Vi” in error texts (as the existing ones). The server's own `message` is never shown.
- Never read or touch `.env*`; never read outside this repo (the truck-log repo included — the contract above is enough). Read files with the Read tool; one shell command per call with full paths, no `cd`, `;`, `&&`, `|`.
- Before each commit: `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile test -- --silent` (all pass), `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile run typecheck`, `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile run lint` (0 errors, 0 warnings).
- Single test file: `npm --prefix /Users/milosmarkovic/projects/www/truck-log-mobile test -- <path>`.

## Review Focus

1. A code this app version does not know, on any status (403/404/429/5xx too) → the generic „Something went wrong. Try again.”, logged as `error`, never a blank or a crash. Test in Task 1.
2. A non-JSON 429 (Cloudflare rate limit) → „Too many attempts…” with 60 s, not „Update the app”. Test in Task 1.
3. A trip without a truck (planned list, planned details, cabin) → „Vozilo: Nema”, no crash. Test in Task 2.
4. `can_complete` false while the last status is done (e.g. a pause runs, or the server says no for a reason the app does not know) → no „Complete trip” button and no hint that lies about statuses. Test in Task 3.
5. A notification whose id is a UUID → marking it read sends the UUID as one path segment. Test in Task 6.

---

### Task 1: Every server error code, from every status

**Files:**
- Modify: `src/api/errors.ts` (ErrorCode, ERROR_KEYS, NON_DOMAIN_CODES)
- Modify: `src/api/http/HttpApi.ts:212-254` (`interpret`, `validationError` → reads every non-2xx JSON), `:114-122` (`logFailure`)
- Modify: `src/i18n/sr.json`
- Test: `src/api/__tests__/HttpApi.test.ts`, `src/api/__tests__/errors.test.tsx`

**Interfaces:**
- Produces: `ErrorCode` = the 43 server codes + `'access.denied' | 'network' | 'unknown'`; `SERVER_ERROR_CODES: readonly ErrorCode[]` exported from `errors.ts` (the 43, sorted as above) for tests and API.md.

- [ ] **Step 1: Write the failing tests**

`errors.test.tsx`:
- `it('knows every server code, each with a Serbian text')` — for each of the 43 codes (literal list in the test): `isErrorCode(code)` is true, `ERROR_KEYS[code]` is in `sr.json`, and with `setLocale('sr')` `codeText(code, {seconds: '30', plate: 'BG 1'}, t)` contains no `:` placeholder.
- `it('auth.throttled shows the seconds')` — `codeText('auth.throttled', { seconds: '30' }, t)` (sr) === `'Previše pokušaja. Pokušajte ponovo za 30 s.'`.

`HttpApi.test.ts` (`describe('error bodies on every status')`, use the file's `setup` + `json` helpers):
- `it.each([[403,'forbidden'],[404,'not_found'],[500,'server.error'],[405,'request.invalid'],[422,'validation.invalid']])` — `json(status, {code, params: {}})` on `api.trip('T1')` rejects with `{ code }`.
- `it('429 carries the seconds')` — `json(429, {code:'auth.throttled', params:{seconds:42}})` → rejects `{ code: 'auth.throttled', params: { seconds: '42' } }`.
- `it('a non-JSON 429 is too many attempts, 60 s')` — `new Response('<html>', {status: 429, headers: {'Content-Type':'text/html'}})` → `{ code: 'auth.throttled', params: { seconds: '60' } }`.
- `it('an unknown code on any status is unknown')` — `json(403, {code:'brand.new', params:{}})` → `{ code: 'unknown' }`.
- `it('params sent as [] are empty')` — `json(422, {code:'auth.invalid', params: []})` on `login` → `{ code: 'auth.invalid', params: {} }`.
- `it('401 still clears the token and is auth.expired')` — keep/extend the existing 401 test with a JSON body `{code:'auth.expired', params:{}}`.
- `it('server.error and request.invalid are logged as error, forbidden as warn')` — with `addSink`, the failure events' severities are `['error','error','warn']`.

- [ ] **Step 2: Run them, expect FAIL** — `npm --prefix … test -- src/api/__tests__/HttpApi.test.ts src/api/__tests__/errors.test.tsx`: unknown codes, 403 → `unknown`.

- [ ] **Step 3: Implement**

`interpret`: non-JSON keeps its rule, plus non-JSON 429 → `new ApiError('auth.throttled', { seconds: '60' })`. 401 unchanged (login → `auth.invalid`, else clear token → `auth.expired`). Every other non-2xx → `await this.errorFromBody(response)` (rename of `validationError`: known code → `ApiError(code, errorParams(params))`, otherwise `unknown`). `logFailure` and `NON_DOMAIN_CODES` treat `unknown`, `network`, `access.denied`, `server.error`, `request.invalid` as `error`; the rest `warn`.

New `ERROR_KEYS` entries (English key → `sr.json`); existing keys stay as they are:

| code | English key | sr.json |
|---|---|---|
| `auth.email_unverified` | Verify your email address on the web first. | Prvo potvrdite adresu e-pošte na webu. |
| `auth.not_driver` | This app is for drivers. | Ova aplikacija je za vozače. |
| `auth.throttled` | Too many attempts. Try again in :seconds s. | Previše pokušaja. Pokušajte ponovo za :seconds s. |
| `auth.two_factor_invalid` | The code is not valid. | Kod nije ispravan. |
| `auth.two_factor_required` | Enter the code from your authenticator app. | Unesite kod iz aplikacije za autentifikaciju. |
| `auth.two_factor_setup_required` | Turn on two-factor sign-in on the web to continue. | Uključite prijavu u dva koraka na webu da biste nastavili. |
| `crossing.direction_not_offered` | This kind of crossing cannot be added here. | Ova vrsta prelaska ne može da se doda ovde. |
| `crossing.not_allowed` | This crossing cannot be recorded now. | Ovaj prelazak sada ne može da se upiše. |
| `forbidden` | This action is not allowed. | Ova radnja nije dozvoljena. |
| `not_found` | This is no longer available. Pull down to refresh. | Ovo više nije dostupno. Povucite nadole da osvežite. |
| `pause.no_movement_alerts` | This pause does not watch for movement. | Ova pauza ne prati kretanje. |
| `pause.still_running` | The pause is still running. End it first. | Pauza još traje. Prvo je završite. |
| `pause.unknown_kind` | Unknown kind of pause. Pull down to refresh. | Nepoznata vrsta pauze. Povucite nadole da osvežite. |
| `request.invalid` | The request is not valid. Update the app. | Zahtev nije ispravan. Ažurirajte aplikaciju. |
| `server.error` | Something went wrong on the server. Try again later. | Greška na serveru. Pokušajte ponovo kasnije. |
| `trip.already_answered` | You have already answered this trip. | Na ovu turu ste već odgovorili. |
| `trip.not_accepted` | Accept the trip before starting it. | Prihvatite turu pre nego što je pokrenete. |
| `validation.invalid` | Check the entered data. | Proverite unete podatke. |

- [ ] **Step 4: Run the two files, expect PASS; then the full suite, typecheck, lint.**

- [ ] **Step 5: Commit** — `git add src/api/errors.ts src/api/http/HttpApi.ts src/i18n/sr.json src/api/__tests__/HttpApi.test.ts src/api/__tests__/errors.test.tsx`; `fix(api): read the server's error code on every status`.

### Task 2: A trip without a truck

**Files:**
- Modify: `src/api/types.ts:17` (`vehicle: Vehicle | null`)
- Create: `src/features/trip/vehicleLine.ts`
- Modify: `src/app/(tabs)/trip/index.tsx:124-127`, `src/app/(tabs)/planned/index.tsx:51`, `src/app/(tabs)/planned/[ulid].tsx:108-111`
- Modify: `src/api/mock/scenarios/base.ts` (one planned trip with `vehicle: null`)
- Test: `src/features/trip/__tests__/vehicleLine.test.ts`, `src/__tests__/app/cabin.test.tsx`, `src/__tests__/app/planned.test.tsx`

**Interfaces:**
- Produces: `vehicleLine(trip: Pick<Trip, 'vehicle' | 'trailer'>, t: T): string` → `"Vozilo: BG 1234-AB · Prikolica: BG 567-PR"`, `"Vozilo: BG 1234-AB"`, or `"Vozilo: Nema"` (existing keys `Vehicle`, `Trailer`, `None`); the planned list subtitle uses `trip.vehicle?.registration_plate ?? t('None')`.

- [ ] **Step 1: Failing tests** — `vehicleLine.test.ts`: the three outputs above (sr). `cabin.test.tsx`: active trip with `vehicle: null` renders `Vozilo: Nema` and the status timeline. Planned list and details: a trip with `vehicle: null` renders, subtitle ends with `· Nema`.
- [ ] **Step 2: Run, expect FAIL** (typecheck error / TypeError reading `registration_plate`).
- [ ] **Step 3: Implement** `vehicleLine` and use it in the three screens.
- [ ] **Step 4: Run, expect PASS; full suite, typecheck, lint.**
- [ ] **Step 5: Commit** — `fix(trip): a trip without a truck shows „None”, no crash`.

### Task 3: Completion and the EU button by the server's flags; cabin `pdfjs` and `tracking`

**Files:**
- Modify: `src/api/types.ts` (`Trip.can_complete: boolean`; `Cabin.can_exit_eu: boolean`, `pdfjs: Pdfjs`, `tracking: Tracking`; new `Pdfjs`, `Tracking` interfaces as in the contract)
- Modify: `src/api/mock/MockApi.ts` (`cabin()`, every trip it returns), `src/api/mock/scenarios/base.ts`, `src/api/mock/scenarios/index.ts`
- Modify: `src/app/(tabs)/trip/index.tsx:116-148`, `src/features/trip/EuCrossingButton.tsx`
- Test: `src/api/__tests__/MockApi.test.ts`, `src/__tests__/app/cabin.test.tsx`, `src/__tests__/app/completeTrip.test.tsx`

**Interfaces:**
- Produces: `EuCrossingButtonProps = { inEu: boolean; canEnterEu: boolean; canExitEu: boolean }`; mock constants `MOCK_TRACKING: Tracking = { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 1000 }` and `MOCK_PDFJS: Pdfjs` (empty strings; task 18 decides) in `scenarios/base.ts`.

- [ ] **Step 1: Failing tests**
  - MockApi: `can_complete` is true only when the trip is active, every status is reached and no pause runs (start → false; after the last `advanceStatus` → true; `startPause` → false; `endPause` → true). `can_exit_eu` is `in_eu && no running pause`; `can_enter_eu` is false while a pause runs. `cabin().tracking` equals `MOCK_TRACKING`.
  - Cabin screen: `can_complete: true` → `complete-trip` button; `can_complete: false` with `next_status_ulid` set → `complete-after-statuses` hint, no button; `can_complete: false` with `next_status_ulid: null` and no pause → neither button nor hint (Review Focus 4).
  - EU button: `in_eu: true, can_exit_eu: false` → no `eu-crossing`; `in_eu: true, can_exit_eu: true` → „Izašao iz EU”.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Mock: compute `can_complete`, `can_enter_eu`, `can_exit_eu` when it answers (a copy per answer, never stored stale): `can_enter_eu = stored flag && no running pause`, `can_exit_eu = in_eu && no running pause`. Cabin: button iff `!pause && trip.can_complete`; hint iff `!pause && !trip.can_complete && trip.next_status_ulid !== null`. EU button: `inEu ? (canExitEu ? 'exit' : null) : canEnterEu ? 'enter' : null`.
- [ ] **Step 4: Run, expect PASS; full suite, typecheck, lint.**
- [ ] **Step 5: Commit** — `feat(trip): completion and EU crossing follow the server's flags`.

### Task 4: The CMR has no link

**Files:**
- Modify: `src/api/types.ts:10` (`DocumentFile` without `url`)
- Modify: `src/app/(tabs)/trip/index.tsx:114,136-140`, `src/app/(tabs)/trip/complete.tsx:70-77,93`
- Modify: `src/device/links.ts` (remove `openLink` if nothing else uses it), `src/device/__tests__/links.test.ts`
- Modify: mock scenarios that build a `cmr`
- Test: `src/__tests__/app/completeTrip.test.tsx`, `src/__tests__/app/cabin.test.tsx`

**Interfaces:**
- Produces: the „CMR uploaded.” row shows when `trip.cmr !== null`, with `file_name`, and does nothing on press (task 18 adds the viewer from `GET /trips/{trip}/cmr`).

- [ ] **Step 1: Failing tests** — cabin and complete screen: a trip with `cmr: { ulid, type: 'cmr', file_name: 'cmr-0142.pdf', mime: 'application/pdf', uploaded_at }` (no `url`) shows `cmr-uploaded` with the file name; pressing it opens nothing (`Linking.openURL` not called). Replace the two tests that open `https://…` / refuse `sms:` (completeTrip.test.tsx ~205-230).
- [ ] **Step 2: Run, expect FAIL** (row hidden: it depends on `url` today).
- [ ] **Step 3: Implement**; drop `openLink` and its tests only if `grep -rn openLink src` shows no other user.
- [ ] **Step 4: Run, expect PASS; full suite, typecheck, lint.**
- [ ] **Step 5: Commit** — `fix(trip): the CMR row no longer needs a link`.

### Task 5: Pauses — „towed”, movement alerts, the trip's own limits

**Files:**
- Modify: `src/api/types.ts` (`PauseKindCode` + `'towed'`; `PauseKind.alerts_on_movement: boolean`)
- Modify: `src/api/Api.ts`, `src/api/http/HttpApi.ts` (`pauseKinds(tripUlid)`, query-string support), `src/api/mock/MockApi.ts`, `src/api/mock/scenarios/base.ts` (`PAUSE_KINDS` + `{ code: 'towed', name: 'Na šlepu', limit_minutes: null, alerts_on_movement: false }`; `alerts_on_movement: true` on `break`, `daily_rest`, `weekly_rest`, `fuel_food`; `false` on `breakdown`)
- Modify: `src/api/queries.ts` (`queryKeys.pauseKinds(tripUlid)`, `usePauseKinds(tripUlid)`), `src/app/(tabs)/pause/index.tsx`, `src/features/pause/RunningPause.tsx`, `src/features/pause/usePauseReminderSync.ts`
- Test: `src/api/__tests__/HttpApi.test.ts`, `src/api/__tests__/MockApi.test.ts`, `src/api/__tests__/queries.test.tsx`, `src/__tests__/app/pause.test.tsx`

**Interfaces:**
- Produces: `Api.pauseKinds(tripUlid: Ulid): Promise<PauseKind[]>`; `queryKeys.pauseKinds: (tripUlid: Ulid) => readonly ['pauseKinds', Ulid]`; `usePauseKinds(tripUlid: Ulid | null)` (disabled when `null`); `RequestOptions.query?: Record<string, string>` in `HttpApi` (appended as `?` + `URLSearchParams`; the logged `route` stays `/pause-kinds`, without the ulid).

- [ ] **Step 1: Failing tests** — HttpApi: `pauseKinds('01J…')` calls `https://x.test/api/v1/pause-kinds?trip=01J…`, log route `/pause-kinds`; a value with `&` or `/` is encoded. MockApi: the six kinds in order, `towed` last with `limit_minutes: null`. Pause tab: lists „Na šlepu” and starting it schedules no reminder (no limit). Queries: the key carries the trip ulid.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**; the three pause users pass `cabin.active?.ulid ?? null` / `trip.ulid`.
- [ ] **Step 4: Run, expect PASS; full suite, typecheck, lint.**
- [ ] **Step 5: Commit** — `feat(pause): towed pause, movement-alert flag, the trip's own pause limits`.

### Task 6: Notifications and profile as the server has them

**Files:**
- Modify: `src/api/types.ts` (`export type Uuid = string`; `AppNotification.ulid: Uuid`; remove `NotificationPrefs`)
- Modify: `src/api/Api.ts`, `src/api/http/HttpApi.ts`, `src/api/mock/MockApi.ts` (remove `notificationPrefs`, `setNotificationPrefs`; `markNotificationRead(id: Uuid)`; `updateMe(input: { name: string })`)
- Modify: `src/api/mock/scenarios/base.ts` (notification ids as UUIDs, e.g. `00000000-0000-4000-8000-00000000000N`; no `prefs`)
- Modify: `src/api/queries.ts` (remove `usePrefs`, `queryKeys.prefs`), `src/app/(tabs)/more/settings.tsx` (remove the „Notifications” section and `PREF_LABELS`), `src/i18n/sr.json` (drop keys no screen uses any more — check each with `grep -rn` first)
- Test: `src/api/__tests__/HttpApi.test.ts`, `src/api/__tests__/MockApi.test.ts`, `src/api/__tests__/queries.test.tsx`, `src/__tests__/app/more.test.tsx`

**Interfaces:**
- Produces: `Api.markNotificationRead(id: Uuid): Promise<void>`; `Api.updateMe(input: { name: string }): Promise<Driver>`; no prefs API.

- [ ] **Step 1: Failing tests** — HttpApi: `markNotificationRead('3f2c…-…')` calls `/notifications/3f2c…/read` (one segment); `updateMe({ name: 'M' })` sends exactly `{ name: 'M' }`; the endpoint table no longer lists the prefs. Settings: no `pref-*` switches, no „Obaveštenja” header; language and name rows unchanged. MockApi: notifications have UUID ids and `markNotificationRead` works with them.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS; full suite, typecheck, lint.**
- [ ] **Step 5: Commit** — `fix(api): notification UUIDs, no notification switches, profile name only`.

### Task 7: API.md from the server's contract

**Files:**
- Modify: `API.md`

- [ ] **Step 1: Rewrite** headers (unchanged), „Errors” (the status table from „Server contract” above, the app-only codes, the non-JSON rule), „Endpoints” (as `truck-log/routes/api.php`, with the 17–19 routes marked „used from task 17/18/19”), „Response types” (as the contract above), and drop the `cmr.url` note under „Server notes”. The code list is `SERVER_ERROR_CODES` from Task 1.
- [ ] **Step 2: Check** — every type name in API.md exists in `src/api/types.ts` and every route in API.md has a method in `src/api/Api.ts` or is marked for task 17–19 (by reading both files).
- [ ] **Step 3: Commit** — `docs(api): API.md follows the server's contract`.

---

After Task 7: whole-branch review (security, logic, code), fix round, then the owner's phone check on the real server (a trip without a truck, a 2nd login attempt burst → „Previše pokušaja…”, completing after the last status, „Na šlepu”).
