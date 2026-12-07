# Truck Log driver API (`/api/v1`) — contract with the server

The mobile app talks to this API through `src/api/http/HttpApi.ts`. Response shapes are the TypeScript types in `src/api/types.ts` (summarised below). The app holds **no business rules**: whatever the server decides (start blocks, next status, whether a trip can be completed, Schengen numbers and level, place names, which crossing can be undone, whether a CMR is needed) comes from the responses.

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
- Tokens: one Sanctum token per `device_name` (the phone model); the app replaces it with `POST /token/refresh` every 3 days (task 17), and the server revokes a token after 60 days without use. The app also revokes a token it still holds (`POST /logout`) before logging in again.
- The CMR is fetched with the token from `GET /trips/{trip}/cmr` (task 18) and shown only inside the app; there is no URL for it and the token never goes into a URL.
- A PDF CMR on Android is drawn by the server's pdf.js (`cabin.pdfjs`) in a WebView page at the module's origin. The app builds the page only from `https:` URLs and base64 hashes; the page's CSP allows scripts only from the module's origin plus its own inline script (by hash), and fetches only from the worker's origin. The module loads through `<script type="module" integrity="sha384-{module_sha384}">`, so the browser refuses it on a mismatch; the worker is fetched, its SHA-384 compared with `worker_sha384`, and only those checked bytes run as the worker. The file reaches the page only by message, never in the HTML or a URL. A mismatch, a failed load, 30 s without a drawn page, or pins that are not usable show „The CMR could not be opened.” with „Try again”. Usable pins: `https://` URLs on the default port (an explicit `:443` is fine) and hashes of exactly 64 base64 characters. Serve both files at stable URLs, without redirects, and change the hashes in the cabin together with the files. No viewer (iOS or Android) follows a link or opens anything outside the app.
  - **Public, outside Cloudflare Access.** The WebView loads `module_url` (a `<script>` tag) and `worker_url` (a `fetch` with `credentials: 'omit'`, `redirect: 'error'`) itself: it cannot send the service-token headers and sends no cookies. Both paths must answer `200` with the file to a plain request with no headers and no cookies — in Cloudflare Access, a **Bypass** policy for the pdf.js path (e.g. `/vendor/pdfjs/*`) on every host that serves it, staging included. A login page or a redirect from Access fails the integrity or `redirect: 'error'` check, and every Android PDF shows „The CMR could not be opened.”
  - **Content type.** `module_url` with a JavaScript type, `Content-Type: text/javascript` (a module script of any other type is refused). The worker's type does not matter: the page runs the checked bytes from its own `text/javascript` blob.
  - **CORS.** The page's origin is the module's origin (`https://host` of `module_url`), and both files are requested in CORS mode (`<script type="module" crossorigin="anonymous">`, and `fetch`). So:
    - `module_url`: same origin as the page, so no CORS header is required. Send `Access-Control-Allow-Origin: *` anyway: it is harmless for a public file and keeps the module loading if a WebView treats the page as cross-origin.
    - `worker_url` on the module's origin: same as above.
    - `worker_url` on another origin: it **must** send `Access-Control-Allow-Origin: *` (or exactly the module's origin, e.g. `https://api.example.com`, then also `Vary: Origin`). Not `Access-Control-Allow-Credentials` (no credentials are sent). The request is a simple `GET` with no custom headers, so there is no preflight (`OPTIONS`) to answer.
- The CMR upload: ignore the client's file name and mime type and check the content (JPG, JPEG or PDF, up to 10 MB). The app re-encodes photos as JPEG (no EXIF) and refuses PDFs over 10 MB before uploading.

## Errors

Every non-2xx under `/api/v1` is JSON `{ "code": "<code>", "params": { ... } }`. The app reads the code on every status, with the exceptions below.

| Status | `code` | App behaviour |
|---|---|---|
| JSON 401 | `auth.expired` | token cleared, `ApiError('auth.expired')`; the app signs out on the phone (empty cache, no pause reminder) and shows login with „Your session has ended. Log in again.” |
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

Server codes the app knows (43, `SERVER_ERROR_CODES` in `src/api/errors.ts`):

- `auth.*`: `auth.email_unverified`, `auth.expired`, `auth.invalid`, `auth.not_driver`, `auth.throttled` (params `seconds`), `auth.two_factor_invalid`, `auth.two_factor_required`, `auth.two_factor_setup_required`
- `crossing.*`: `crossing.after_also_entry`, `crossing.after_also_exit`, `crossing.before_also_entry`, `crossing.before_also_exit`, `crossing.direction_not_offered`, `crossing.exit_before_entry`, `crossing.in_future`, `crossing.not_allowed`, `crossing.stay_overlaps`, `crossing.undo_expired`
- generic: `forbidden`, `not_found`, `request.invalid`, `server.error`, `validation.invalid`, `validation.reason_length`
- `pause.*`: `pause.no_movement_alerts`, `pause.none_running`, `pause.not_allowed`, `pause.still_running`, `pause.unknown_kind`
- `request.*`: `request.leave_company_first`, `request.unavailable`
- `trip.*`: `trip.all_statuses_done`, `trip.already_active`, `trip.already_answered`, `trip.cmr_required`, `trip.not_accepted`, `trip.not_active`, `trip.not_behind_truck` (params `plate`), `trip.not_planned`, `trip.pause_running`, `trip.status_already_reached`, `trip.statuses_pending`, `trip.truck_busy`

App-only codes (never sent by the server): `access.denied`, `network`, `unknown`.

"204" below means an empty success response.

## Endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/login` | `{ email, password, device_name }` | `{ token: string, driver: Driver }`; an account with two-factor sign-in answers 422 `auth.two_factor_required` with `params.challenge` (random, valid 5 min): the app then shows the code step and never logs or stores the challenge |
| POST | `/login/two-factor` | `{ challenge, code? \| recovery_code?, device_name }` | `{ token: string, driver: Driver }` (422 `auth.two_factor_invalid` for a wrong or expired challenge or code; 429 `auth.throttled`; 422 `auth.not_driver` / `auth.email_unverified` / `auth.two_factor_setup_required` if the account changed since the password) |
| POST | `/token/refresh` | — (Bearer) | `{ token: string }`; the call's own token is deleted and the new one replaces it |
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
| PUT | `/trips/{trip}/statuses/{status}/location` | `{ lat, lng }` | 204 |
| POST | `/trips/{trip}/complete` | multipart, optional file field `cmr` | 204 (422 `trip.cmr_required`; for the trip's driver also `trip.pause_running` while a pause runs and `trip.statuses_pending` until every status is marked) |
| GET | `/trips/{trip}/cmr` | — | the file itself: `Content-Type` `application/pdf`, `image/jpeg` or `image/png`, `Content-Disposition` inline, `Cache-Control: no-store` (404 `not_found` without a CMR; 403 `forbidden`); any other answer is shown as „The CMR could not be opened.” |
| GET | `/pause-kinds?trip={ulid}` | — | `PauseKind[]` (the trip's limits; another driver's trip → 403 `forbidden`) |
| POST | `/trips/{trip}/pauses` | `{ kind: PauseKindCode }` | `TripPause` |
| POST | `/trips/{trip}/pauses/end` | — | 204 |
| GET | `/schengen` | — | `Schengen` |
| POST | `/eu-crossings/border` | `{ direction: 'enter' \| 'exit' }` | 204 |
| POST | `/eu-crossings` | `NewCrossing` | 204 |
| GET | `/eu-crossings/{crossing}/removal-plan` | — | `EuCrossing[]` |
| DELETE | `/eu-crossings/{crossing}` | — | 204 |
| GET | `/company` | — | `Company` or `null` |
| GET | `/my-vehicles` | — | `MyVehicles` |
| GET | `/company-requests` | — | `CompanyRequest[]` |
| POST | `/company-requests/{request}/accept` | — | 204 |
| POST | `/company-requests/{request}/decline` | — | 204 |
| POST | `/company/leave` | — | 204 |
| GET | `/notifications` | — | `AppNotification[]` |
| POST | `/notifications/{notification}/read` | — | 204 (`{notification}` is the UUID) |

There is no `/notification-prefs`.

Routes the server has that the app does not call yet — used from task 19 (not yet in the app):

| Method | Path | Task |
|---|---|---|
| PUT | `/trips/{trip}/pauses/{pause}/location` | 19 |
| POST | `/trips/{trip}/pauses/{pause}/movement` | 19 |

## Response types

Source of truth: `src/api/types.ts`. `| null` means the value may be null; a key ending in `?` (e.g. `trip_ulid?`) may be absent; `[]` is a list.

```ts
Driver        { ulid, name, email, locale: 'sr' | 'en' | null }
Cabin         { active: Trip | null, planned_total, awaiting_answer, dispatcher_phone: string | null, in_eu, can_enter_eu, can_exit_eu,
                pdfjs: Pdfjs, tracking: Tracking }
Pdfjs         { module_url, worker_url, module_sha384, worker_sha384 }   // strings
Tracking      { pause_speed_kmh, pause_sustain_min, driver_repeat_min, owner_after_min, static_fence_m }   // ints
Trip          { ulid, name, reference, vehicle: Vehicle | null, trailer: Vehicle | null, is_active, completed_at, accepted_at,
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
Schengen      { days_used, days_remaining, limit_days, level: 'clear' | 'watch' | 'tight' | 'over', in_eu, window_start, window_end,
                crossings: EuCrossing[], add_options: Array<'stay' | 'enter' | 'exit'> }
EuCrossing    { ulid, direction: 'enter' | 'exit', occurred_at, occurred_timezone, can_undo }
NewCrossing   { kind: 'stay', entered_at, exited_at } | { kind: 'single', direction, at }
Company       { ulid, name, phone, address, city, country }
MyVehicles    { truck: Vehicle | null, trailer: Vehicle | null }
CompanyRequest{ ulid, company: Company, requested_at }
AppNotification { ulid: uuid, kind: 'trip_assigned' | 'trip_cancelled' | 'trip_completed' | 'vehicle_assigned' | 'status_check' | 'driver_requested' | 'bond_ended',
                title, body, target: { screen: 'trip' | 'planned' | 'requests' | 'vehicles', trip_ulid? } | null, created_at, read_at: string | null }
```
