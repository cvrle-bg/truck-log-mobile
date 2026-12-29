# Truck Log driver API (`/api/v1`) — contract with the server

The mobile app talks to this API through `src/api/http/HttpApi.ts`. Response shapes are the TypeScript types in `src/api/types.ts` (summarised below). The app holds **no business rules**: whatever the server decides (start blocks, next status, whether a trip can be completed, Schengen numbers and level, place names, which stay may be changed or removed, whether a CMR is needed) comes from the responses.

## Request headers

| Header | Value |
|---|---|
| `Accept` | `application/json` |
| `Accept-Language` | app locale: `sr` or `en` |
| `X-Timezone` | device IANA zone, e.g. `Europe/Belgrade` |
| `traceparent` | W3C trace context, a new one per request (links the app's log to the server's) |
| `Authorization` | `Bearer <token>` once logged in (Sanctum personal access token) |
| `CF-Access-Client-Id`, `CF-Access-Client-Secret` | Cloudflare Access service token; sent on every request only when the app is configured with one (a build setting, never in this repo) |
| `Content-Type` | `application/json` for JSON bodies; multipart (set by the client) for `complete` |

All timestamps are ISO-8601 UTC. All identifiers are ULIDs (26 letters or digits) except the notification's, which is a UUID (kept under the key `ulid`). The app sends an id as one URL-encoded path segment and refuses route params of any other shape.

## Server notes (security)

- Serve `/api/v1` over `https://` at the exact `EXPO_PUBLIC_API_URL`, with no redirects (no http→https or trailing-slash redirects): a redirect could forward the `Authorization` header.
- Tokens: one Sanctum token per `device_name` (signing in deletes the user's other tokens with that name; a refresh keeps the old one for a repeated refresh only, see `/token/refresh`). The app sends `<phone model> · <install id>` (e.g. `iPhone 15 · k3x9q2`, at most 100 characters): the install id is six random letters or digits made once per install and kept on the phone (not a secret, not the token), so two phones of the same model keep their own tokens. The app replaces it with `POST /token/refresh` every 3 days (task 17), and the server revokes a token after 60 days without use. The app also revokes a token it still holds (`POST /logout`) before logging in again.
- The CMR is fetched with the token from `GET /trips/{trip}/cmr` (task 18) and shown only inside the app; there is no URL for it and the token never goes into a URL.
- A PDF CMR on Android is drawn by the pdf.js that ships inside the app (pdfjs-dist legacy build, owner 06.12.), in a WebView page that makes no request at all: pdf.js, its worker and its image decoders are inside the page, and the page's CSP allows no fetch and runs only those scripts (by hash). The server's pdf.js is not used, so the viewer needs no pdf.js files on the server, no Cloudflare Access bypass and no CORS headers. The app **ignores `cabin.pdfjs`**; the server may keep sending it or drop it. The file reaches the page only by message, never in the HTML or a URL, in pieces of 512 KB of base64 (the next only when the page asks), so no message holds the whole file. The first page shows as soon as it is drawn; the others are drawn while they are near the screen, at most at 2x pixels. A failure (also of a later page), 30 s of silence while the file goes in, or 60 s after it without the first page (owner 10.12.) shows „The CMR could not be opened.” with „Try again”. No viewer (iOS or Android) follows a link or opens anything outside the app.
- The CMR upload: ignore the client's file name and mime type and check the content (JPG, JPEG or PDF, up to 10 MB). The app re-encodes photos as JPEG (no EXIF) and refuses PDFs over 10 MB before uploading.

## Errors

Every non-2xx under `/api/v1` is JSON `{ "code": "<code>", "params": { ... } }`. The app reads the code on every status, with the exceptions below.

| Status | `code` | App behaviour |
|---|---|---|
| JSON 401 | `auth.expired` | For the stored token: one `POST /token/refresh` with it first (a refresh answer lost before the app restarted, TM-010). Its new token → the call is re-sent once with it; no answer, or a busy or blocked server (429, 5xx, a Cloudflare page) → the call fails as `network` and the token stays (no answer: the next call repeats the refresh; a refresh of that token that went unanswered while the call was in flight is not tried again at once); the refresh refused with another code (403, 422, …) → this 401 stands; 401 → token cleared, `ApiError('auth.expired')`: the app signs out on the phone (empty cache, no pause reminder) and shows login with „Your session has ended. Log in again.” For a token no longer stored (the refresh's own 401 included): re-sent once with the token our own refresh swapped it for; another stored token (another driver signed in) → `ApiError('unknown')`, that session stays; an empty store → `auth.expired` |
| JSON 401 at `POST /login` | any | `ApiError('auth.invalid')` (the body is not read; the server answers a wrong password with 422 `auth.invalid`, see below) |
| 403 | `forbidden` | `ApiError(code)` |
| 404 | `not_found` | `ApiError(code)` |
| 422 | a domain code, or `validation.invalid` | `ApiError(code, params)`; the app shows its own translation of the code |
| 429 | `auth.throttled`, `params.seconds` (int, from `Retry-After`, default 60) | `ApiError('auth.throttled', { seconds })`: „Too many attempts. Try again in N s.” |
| 5xx | `server.error` | `ApiError('server.error')` |
| any other 4xx | `request.invalid` | `ApiError('request.invalid')` |
| non-JSON answer (Cloudflare's own page) | — | 5xx → `unknown`; 429 → `auth.throttled` with `seconds: '60'`; anything else, a non-JSON 401 included → `access.denied` („Update the app.”). Never a session verdict, so the token is kept (only a JSON 401 ends the session) |
| no response, or none within 20 s (90 s for `complete` and for `GET /trips/{trip}/cmr`, body included); a CMR body that stops arriving | — | `ApiError('network')` |

Rules the app applies to every error body:

- The server's own `message` is never shown. The app shows its own translation of `code` (and of `start_block.code`); a code the app version does not know is `unknown`, shown as „Something went wrong. Try again.”.
- Keep codes stable; new codes ship together with an app release.
- `params` is always an object. An empty one that arrives as `[]` (an older server build) is read as `{}`. The app keeps only string and number values, as strings.
- Wrong email or password is 422 `auth.invalid` (not 401).

Server codes the app knows (45, `SERVER_ERROR_CODES` in `src/api/errors.ts`):

- `auth.*`: `auth.email_unverified`, `auth.expired`, `auth.invalid`, `auth.not_driver`, `auth.throttled` (params `seconds`), `auth.two_factor_invalid`, `auth.two_factor_required`, `auth.two_factor_setup_required`
- `crossing.*`: `crossing.after_also_entry`, `crossing.after_also_exit`, `crossing.before_also_entry`, `crossing.before_also_exit`, `crossing.direction_not_offered`, `crossing.exit_before_entry`, `crossing.in_future`, `crossing.not_allowed`, `crossing.stay_overlaps` (params `entered`, `exited`: the overlapped stay's days `'YYYY-MM-DD'`, `exited` empty for an open stay), `crossing.undo_expired`
- generic: `forbidden`, `not_found`, `request.invalid`, `server.error`, `validation.invalid`, `validation.reason_length`
- `pause.*`: `pause.no_movement_alerts`, `pause.none_running`, `pause.not_allowed`, `pause.still_running`, `pause.unknown_kind`
- `request.*`: `request.leave_company_first`, `request.unavailable`
- `trip.*`: `trip.all_statuses_done`, `trip.already_active`, `trip.already_answered`, `trip.cmr_required`, `trip.not_accepted`, `trip.not_active`, `trip.not_behind_truck` (params `plate`), `trip.not_planned`, `trip.pause_running`, `trip.status_already_reached`, `trip.status_no_movement_alerts`, `trip.status_not_current`, `trip.statuses_pending`, `trip.truck_busy`

App-only codes (never sent by the server): `access.denied`, `network`, `unknown`.

"204" below means an empty success response.

## Endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/login` | `{ email, password, device_name }` | `{ token: string, driver: Driver }`; an account with two-factor sign-in answers 422 `auth.two_factor_required` with `params.challenge` (random, valid 5 min): the app then shows the code step and never logs or stores the challenge |
| POST | `/login/two-factor` | `{ challenge, code? \| recovery_code?, device_name }` | `{ token: string, driver: Driver }` (422 `auth.two_factor_invalid` for a wrong or expired challenge or code; 429 `auth.throttled`; 422 `auth.not_driver` / `auth.email_unverified` / `auth.two_factor_setup_required` if the account changed since the password) |
| POST | `/token/refresh` | — (Bearer) | `{ token: string }`; the new token replaces the call's own. The old one stays for a repeated refresh only (at most 24 h and 3 times; every other call with it → 401), and is deleted when the new one is first used (server TL-004). A refresh with no answer (no response, a timeout, a gateway page, an answer without a token, or a new token the phone could not store) is repeated before the app's next call, except the logout. While it fails, that call is not sent: no answer → `network`, 401 → `auth.expired`, any other answer → `unknown` (never the refresh's own code, so the outbox keeps its item). A first refresh answered with a code (429, 422, …) swapped nothing and is not repeated; while an earlier one is still unfinished, it stays unfinished (TM-010) |
| POST | `/logout` | — | 204 |
| GET | `/me` | — | `Driver` |
| PATCH | `/me` | `{ name }` | `Driver` |
| GET | `/cabin` | — | `Cabin` |
| GET | `/trips/planned` | — | `Trip[]` |
| GET | `/trips/{trip}` | — | `Trip` |
| POST | `/trips/{trip}/accept` | — | 204 |
| POST | `/trips/{trip}/reject` | `{ reason }` (3–500 chars) | 204 |
| POST | `/trips/{trip}/start` | — | 204 (422 with a `trip.*` code when blocked) |
| POST | `/trips/{trip}/advance-status` | `{ expected_status_ulid }` | `TripStatus` (422 `trip.status_already_reached` if it is not the trip's `next_status_ulid`; `trip.pause_running` while a pause runs) |
| PUT | `/trips/{trip}/statuses/{status}/location` | `{ lat, lng }` | 204. Sent once after the status is marked, through the outbox (below), with the position as read; the phone keeps its own zone centre apart (below) |
| POST | `/trips/{trip}/statuses/{status}/movement` | `{ detected_at, lat, lng, speed_kmh }` (`speed_kmh` int, 0 ≤ x ≤ 1000) | 204, also for a repeated report (TL-019; standing statuses only). 422, never sent again: `trip.status_not_current`, `trip.status_no_movement_alerts`, `trip.pause_running`, `trip.not_active`, `validation.invalid`; also never sent again: 403 `forbidden`, 404 `not_found`. The app sends it once per watch of the status, from the background, through the outbox (below), like a pause's report; after a pause the same status starts a fresh watch, so a new drive sends a new report with a later `detected_at`. Before the next status, a pause start and the trip's completion the app first sends the trip's status reports still waiting (at most 5 s), as it does for a pause before its end (TM-012) |
| POST | `/trips/{trip}/complete` | multipart, optional file field `cmr` | 204 (422 `trip.cmr_required`; for the trip's driver also `trip.pause_running` while a pause runs and `trip.statuses_pending` until every status is marked) |
| GET | `/trips/{trip}/cmr` | — | the file itself: `Content-Type` `application/pdf`, `image/jpeg` or `image/png`, `Content-Disposition` inline, `Cache-Control: no-store` (404 `not_found` without a CMR; 403 `forbidden`); any other answer is shown as „The CMR could not be opened.” The app's request also carries `Cache-Control: no-store`, so the phone's HTTP cache never stores the file whatever the answer says. |
| GET | `/pause-kinds?trip={ulid}` | — | `PauseKind[]` (the trip's limits; another driver's trip → 403 `forbidden`) |
| POST | `/trips/{trip}/pauses` | `{ kind: PauseKindCode }` | `TripPause` |
| POST | `/trips/{trip}/pauses/end` | — | 204 |
| PUT | `/trips/{trip}/pauses/{pause}/location` | `{ point: 'start' \| 'end', lat, lng }` | 204, also when the point is not kept (422 `pause.still_running` for `end` while the pause runs; another trip's pause → 404). Sent once at the start and once after the end (the end only after the end call answered), through the outbox (below); the start point is also the center of the pause's 300 m tracking zone on the phone, when it is fresh and precise (below) |
| POST | `/trips/{trip}/pauses/{pause}/movement` | `{ detected_at, lat, lng, speed_kmh }` (`speed_kmh` int, 0 ≤ x ≤ 1000, TL-019) | 204; the server keeps the first report of a pause (422 `pause.none_running` after the pause ended, `pause.no_movement_alerts` for a kind without alerts, `validation.invalid` outside the range). The app sends it once per pause, from the background, through the outbox (below): `detected_at` stays the moment the movement started, and the speed is rounded and capped at 1000 |
| GET | `/schengen` | — | `Schengen` |
| POST | `/eu-crossings/border` | `{ direction: 'enter' \| 'exit' }` | 204 |
| POST | `/eu-crossings` | `NewCrossing` | 204. Older app versions only (before TM-011); the server keeps it while they are in use |
| GET | `/eu-crossings/{crossing}/removal-plan` | — | `EuCrossing[]`. Older app versions only (before TM-011) |
| DELETE | `/eu-crossings/{crossing}` | — | 204. Older app versions only (before TM-011) |
| POST | `/eu-stays` | `StayInput` | 204 (TL-015; `exited_on` must be sent, `null` = still in the EU); 422 `crossing.in_future`, `exit_before_entry`, `stay_overlaps`, `after_also_entry` |
| PUT | `/eu-stays/{stay}` | `StayInput` | 204; `{stay}` is the `ulid` from `Schengen.stays`; another driver's or a missing stay → 404; 422 as for POST, plus `crossing.undo_expired` (past the driver's 15 minutes) and `crossing.not_allowed` (the stay changed meanwhile) |
| DELETE | `/eu-stays/{stay}` | — | 204; removes the whole stay (entry and exit); another driver's or a missing stay → 404; 422 `crossing.undo_expired`, `crossing.not_allowed`. After any answer the app reads `/schengen` again |
| GET | `/company` | — | `Company` or `null` |
| GET | `/my-vehicles` | — | `MyVehicles` |
| GET | `/company-requests` | — | `CompanyRequest[]` |
| POST | `/company-requests/{request}/accept` | — | 204 |
| POST | `/company-requests/{request}/decline` | — | 204 |
| POST | `/company/leave` | — | 204 |
| GET | `/notifications` | — | `AppNotification[]` |
| POST | `/notifications/{notification}/read` | — | 204 (`{notification}` is the UUID) |

There is no `/notification-prefs`. The location and movement routes share the server's `api-tracking` throttle (30/min per driver).

**Outbox (owner 07.12.).** The status position, the pause start and end points and the movement reports go through an outbox on the phone (its own storage key): each is tried at once, and after no answer, a 5xx (`server.error`), a 429 (`auth.throttled`) or an unknown failure it is kept with its original body and time and sent again when the app comes to the front, when a tracking task wakes (at most every 30 s) and after a background check of the server (below). A 204 or a final answer removes it: `pause.none_running`, `pause.no_movement_alerts`, `validation.invalid`, `forbidden`, `not_found`, and `pause.still_running` for an `end` point (the app sends that one only after the end call answered); for a status movement report the final answers are its own (above). A status report refused because the status is over (`trip.status_not_current`, `trip.status_no_movement_alerts`) also stops watching that status; `trip.not_active` and `forbidden` stop watching anything of the trip, a pause included. After `trip.pause_running`, `validation.invalid` or `not_found` (a server without the route) the status stays watched; after `trip.pause_running` the check before the next alert then stops the watch, and the app picks up the pause when it opens. 401 (`auth.expired`) ends the session. At most one item per kind, ids and point (a status movement report also per `detected_at`), at most 20 items; an item older than 24 h is dropped unsent. The outbox is cleared with the rest of the tracking data when the session ends.

**What is watched (TM-009).** One thing at a time, by the same distance rule: a pause whose kind has movement alerts, or, when no pause is open, a standing status (`awaiting_loading`, `loading`, `at_border`, `awaiting_unloading`, `unloading`) with its saved point. While any pause is open its status is never watched (a towed pause leaves nothing watched). A pause and a status never mix: each has its own alert and its own movement report route (a status's since TM-012), and switching from one to the other starts fresh. On Android the location updates run from the start of either; on iOS from leaving its zone.

**Background check (owner 07.12., 20.12.).** Before every movement alert (the first and each repeat, so about every `driver_repeat_min` while the truck drives), and on Android also at most every 10 min while the location updates run, the location task asks `GET /cabin` (10 s at most). A pause that is no longer the trip's `open_pause` stops being watched without an alert (its standing status, if still current, is then watched from fresh); a status that is no longer `current_status_ulid` stops being watched; a trip that is no longer `active` stops all tracking. No answer or an error: the alert goes out anyway. 401 ends the session.

**Zone centres (owner 07.12.).** The zone is 300 m around where the pause started or the status was marked; leaving it only starts the location updates, the distance rule decides. The phone draws a zone only around a position at most 60 s old and at most 100 m vague: the quick reading when it is good enough, otherwise one fresh precise reading (15 s at most, never a permission prompt). Without one, a pause has no zone (its location updates run from the start), and a standing status has none until the app, back in front, reads a good one while that status is still the current one. The positions sent to the server are the ones read, unchanged.

## Response types

Source of truth: `src/api/types.ts`. `| null` means the value may be null; a key ending in `?` (e.g. `trip_ulid?`) may be absent; `[]` is a list.

```ts
Driver        { ulid, name, email, locale: 'sr' | 'en' | null }
Cabin         { active: Trip | null, planned_total, awaiting_answer, dispatcher_phone: string | null, in_eu, can_enter_eu, can_exit_eu,
                pdfjs?: Pdfjs, tracking: Tracking }
Pdfjs         { module_url, worker_url, module_sha384, worker_sha384 }   // strings; ignored by the app (it ships its own pdf.js)
Tracking      { pause_speed_kmh, pause_sustain_min, driver_repeat_min, owner_after_min, static_fence_m? }   // ints; the app no longer reads static_fence_m (TM-009: a standing status uses the pause's distance rule); older versions still do, so the server keeps sending it
Trip          { ulid, name, reference, client_reference?: string | null,   // the forwarder's order number, always a string; null without an order (own transport). The app shows it first when present and reads a missing field (servers before TL-009) or a non-string as none
                vehicle: Vehicle | null, trailer: Vehicle | null, is_active, completed_at, accepted_at,
                statuses: TripStatus[], stops: TripStop[], cargo: Cargo, cmr: DocumentFile | null, open_pause: TripPause | null,
                next_status_ulid: Ulid | null, current_status_ulid: Ulid | null,       // computed by the server
                cmr_required_to_complete, can_complete, start_block: { code, params } | null }   // computed by the server
TripStatus    { ulid, name, position, kind_code | null, reached_at, reached_timezone, place_name }
TripStop      { ulid, type: 'pickup' | 'waypoint' | 'dropoff', sequence, company, country, city, address, appointment_at, timezone, coords: { lat, lng } | null }
Vehicle       { ulid, name, registration_plate }
Cargo         { goods_description, package_count, package_type, gross_weight_kg, volume_m3, export_customs, import_customs, border_crossing, instructions }
DocumentFile  { ulid, type: 'cmr', file_name, mime, uploaded_at }   // no `url`: the file comes from GET /trips/{trip}/cmr
PauseKindCode 'break' | 'daily_rest' | 'weekly_rest' | 'fuel_food' | 'breakdown' | 'towed'
PauseKind     { code: PauseKindCode, name, limit_minutes: number | null, alerts_on_movement: boolean }
TripPause     { ulid, kind_code: PauseKindCode, started_at, ended_at: string | null, limit_minutes: number | null }
Schengen      { days_used, days_remaining, limit_days, level: 'clear' | 'watch' | 'tight' | 'over', in_eu, window_start, window_end,   // days on the home clock; window_end is today there
                stays: EuStay[] }   // the server still sends crossings and add_options for older app versions; this one reads neither (TM-011)
EuStay        { ulid, entered_on: Day | null, exited_on: Day | null, entered_time: string | null, exited_time: string | null, open, days: number | null,
                past_window, can_change_entry, can_change_exit, can_remove }   // newest first, an open stay first. Days 'YYYY-MM-DD' on the home clock (never converted to the phone's zone); times the server's 'H:i' on the clock of the place where the border button was pressed, null for a typed-in day; entered_on null = an old exit without an entry
StayInput     { entered_on: Day, exited_on: Day | null }
EuCrossing    { ulid, direction: 'enter' | 'exit', occurred_at, occurred_timezone, can_undo }   // older app versions only (before TM-011)
NewCrossing   { kind: 'stay', entered_at, exited_at } | { kind: 'single', direction, at }   // older app versions only (before TM-011)
Company       { ulid, name, phone, address, city, country }
MyVehicles    { truck: Vehicle | null, trailer: Vehicle | null }
CompanyRequest{ ulid, company: Company, requested_at }
AppNotification { ulid: uuid, kind: 'trip_assigned' | 'trip_cancelled' | 'trip_completed' | 'vehicle_assigned' | 'status_check' | 'driver_requested' | 'bond_ended',
                title, body, target: { screen: 'trip' | 'planned' | 'requests' | 'vehicles', trip_ulid? } | null, created_at, read_at: string | null }
```
