# Truck Log driver API (`/api/v1`) — contract for Laravel

The mobile app talks to this API through `src/api/http/HttpApi.ts`. Response shapes are the TypeScript types in `src/api/types.ts` (summarised below). The app holds **no business rules**: whatever the server decides (start blocks, next status, Schengen numbers and level, place names, which crossing can be undone, whether a CMR is needed) comes from the responses.

## Request headers

| Header | Value |
|---|---|
| `Accept` | `application/json` |
| `Accept-Language` | app locale: `sr` or `en` |
| `X-Timezone` | device IANA zone, e.g. `Europe/Belgrade` |
| `Authorization` | `Bearer <token>` once logged in (Sanctum personal access token) |
| `Content-Type` | `application/json` for JSON bodies; multipart (set by the client) for `complete` |

All timestamps are ISO-8601 UTC. All identifiers are ULIDs (26 letters or digits); the app sends them as one URL-encoded path segment and refuses route params of any other shape.

## Server notes (security)

- Serve `/api/v1` over `https://` at the exact `EXPO_PUBLIC_API_URL`, with no redirects (no http→https or trailing-slash redirects): a redirect could forward the `Authorization` header.
- Sanctum tokens for the app should expire (`expiration` for mobile tokens) and there should be one token per `device_name` (the phone model): delete the driver's older token of that device on login. The app also revokes a token it still holds (`POST /logout`) before logging in again.
- `cmr.url` is a short-lived signed URL (`URL::temporarySignedRoute`) on the API host, opened in the phone's browser without the Bearer token; the token never goes into a URL. The app opens only `https://` links.
- The CMR upload: ignore the client's file name and mime type and check the content (JPG, JPEG or PDF, up to 10 MB). The app re-encodes photos as JPEG (no EXIF) and refuses PDFs over 10 MB before uploading.

## Errors

| Status | Body | App behaviour |
|---|---|---|
| 422 | `{ "code": "<ErrorCode>", "params": { ... }, "message": "..." }` | `ApiError(code, params)`; the app shows its own translation of `code` |
| 401 on `POST /login` | any | `ApiError('auth.invalid')` (wrong email or password) |
| 401 anywhere else | any | token cleared, `ApiError('auth.expired')`; the app signs out on the phone (empty cache, no pause reminder) and shows login with „Your session has ended. Log in again.” |
| other non-2xx | any | `ApiError('unknown')` |
| (no response, or none within 20 s — 90 s for `complete`) | — | `ApiError('network')` |

A `code` (in a 422 body or in `start_block`) that the app version does not know is shown as the generic „Something went wrong. Try again.”, never the server's `message`. Keep codes stable; add new ones together with an app release. `params` must be a flat object of strings or numbers.

Error codes (`ErrorCode` in `src/api/errors.ts`): `trip.not_planned`, `trip.already_active`, `trip.truck_busy`, `trip.not_behind_truck` (params `plate`), `trip.not_active`, `trip.all_statuses_done`, `trip.status_already_reached`, `trip.cmr_required`, `trip.pause_running`, `trip.statuses_pending`, `validation.reason_length`, `pause.not_allowed`, `pause.none_running`, `crossing.in_future`, `crossing.before_also_exit`, `crossing.before_also_entry`, `crossing.after_also_exit`, `crossing.after_also_entry`, `crossing.exit_before_entry`, `crossing.stay_overlaps`, `crossing.undo_expired`, `request.unavailable`, `request.leave_company_first`, `auth.invalid`, `auth.expired`. A failed login (wrong credentials) may be 401 or 422 with `auth.invalid`; both give the same result in the app.

"204" below means an empty success response.

## Endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/login` | `{ email, password, device_name }` | `{ token: string, driver: Driver }` |
| POST | `/logout` | — | 204 |
| GET | `/me` | — | `Driver` |
| PATCH | `/me` | `{ name, locale: 'sr' \| 'en' \| null }` | `Driver` |
| GET | `/cabin` | — | `Cabin` |
| GET | `/trips/planned` | — | `Trip[]` |
| GET | `/trips/{ulid}` | — | `Trip` |
| POST | `/trips/{ulid}/accept` | — | 204 |
| POST | `/trips/{ulid}/reject` | `{ reason }` (3–500 chars) | 204 |
| POST | `/trips/{ulid}/start` | — | 204 (422 with `trip.*` code when blocked) |
| POST | `/trips/{ulid}/advance-status` | `{ expected_status_ulid }` | `TripStatus` (422 `trip.status_already_reached` if it is not the trip's `next_status_ulid`; `trip.pause_running` while a pause runs) |
| PUT | `/trips/{ulid}/statuses/{status}/location` | `{ lat, lng }` | 204 |
| POST | `/trips/{ulid}/complete` | multipart, optional file field `cmr` | 204 (422 `trip.cmr_required`; for the trip's driver also `trip.pause_running` while a pause runs and `trip.statuses_pending` until every status is marked) |
| GET | `/pause-kinds` | — | `PauseKind[]` |
| POST | `/trips/{ulid}/pauses` | `{ kind: PauseKindCode }` | `TripPause` |
| POST | `/trips/{ulid}/pauses/end` | — | 204 |
| GET | `/schengen` | — | `Schengen` |
| POST | `/eu-crossings/border` | `{ direction: 'enter' \| 'exit' }` | 204 |
| POST | `/eu-crossings` | `NewCrossing` | 204 |
| GET | `/eu-crossings/{ulid}/removal-plan` | — | `EuCrossing[]` |
| DELETE | `/eu-crossings/{ulid}` | — | 204 |
| GET | `/company` | — | `Company` or `null` |
| GET | `/my-vehicles` | — | `MyVehicles` |
| GET | `/company-requests` | — | `CompanyRequest[]` |
| POST | `/company-requests/{ulid}/accept` | — | 204 |
| POST | `/company-requests/{ulid}/decline` | — | 204 |
| POST | `/company/leave` | — | 204 |
| GET | `/notifications` | — | `AppNotification[]` |
| POST | `/notifications/{ulid}/read` | — | 204 |
| GET | `/notification-prefs` | — | `NotificationPrefs` |
| PUT | `/notification-prefs` | `NotificationPrefs` | 204 |

## Response types

Source of truth: `src/api/types.ts`. Optional fields are `null`, never omitted.

```ts
Driver        { ulid, name, email, locale: 'sr' | 'en' | null }
Cabin         { active: Trip | null, planned_total, awaiting_answer, dispatcher_phone: string | null, in_eu, can_enter_eu }
Trip          { ulid, name, reference, vehicle: Vehicle, trailer: Vehicle | null, is_active, completed_at, accepted_at,
                statuses: TripStatus[], stops: TripStop[], cargo: Cargo, cmr: DocumentFile | null, open_pause: TripPause | null,
                next_status_ulid, current_status_ulid,          // computed by the server
                cmr_required_to_complete, start_block: { code, params } | null }   // computed by the server
TripStatus    { ulid, name, position, kind_code | null, reached_at, reached_timezone, place_name }
TripStop      { ulid, type: 'pickup' | 'waypoint' | 'dropoff', sequence, company, country, city, address, appointment_at, timezone, coords: { lat, lng } | null }
Vehicle       { ulid, name, registration_plate }
Cargo         { goods_description, package_count, package_type, gross_weight_kg, volume_m3, export_customs, import_customs, border_crossing, instructions }
DocumentFile  { ulid, type: 'cmr', file_name, url, mime, uploaded_at }
PauseKind     { code: 'break' | 'daily_rest' | 'weekly_rest' | 'fuel_food' | 'breakdown', name, limit_minutes: number | null }
TripPause     { ulid, kind_code, started_at, ended_at, limit_minutes }
Schengen      { days_used, days_remaining, limit_days, level: 'clear' | 'watch' | 'tight' | 'over', in_eu, window_start, window_end,
                crossings: EuCrossing[], add_options: Array<'stay' | 'enter' | 'exit'> }
EuCrossing    { ulid, direction: 'enter' | 'exit', occurred_at, occurred_timezone, can_undo }
NewCrossing   { kind: 'stay', entered_at, exited_at } | { kind: 'single', direction, at }
Company       { ulid, name, phone, address, city, country }
MyVehicles    { truck: Vehicle | null, trailer: Vehicle | null }
CompanyRequest{ ulid, company: Company, requested_at }
AppNotification { ulid, kind: 'trip_assigned' | 'trip_cancelled' | 'trip_completed' | 'vehicle_assigned' | 'status_check' | 'driver_requested' | 'bond_ended',
                title, body, target: { screen: 'trip' | 'planned' | 'requests' | 'vehicles', trip_ulid? } | null, created_at, read_at }
NotificationPrefs { trips, status_checks, company }   // booleans
```
