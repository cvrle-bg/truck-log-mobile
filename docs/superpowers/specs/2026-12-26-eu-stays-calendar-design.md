# EU stays: back-filling a stay through one calendar (TM-011)

Ticket: `notes/proba/tiketi/TM-011.md` (the owner's spec, in Serbian; it wins where this file is silent). Server side: TL-015, in truck-log's `main`; tested against the owner's local truck-log.

## Intent

Drivers start the app at 0/90 although many have been on the road for weeks (feedback from TEU). They need to type in past EU stays quickly. A stay is "from–to", dates only, not a crossing with a direction and a clock time. The web already does this with one calendar; the app must look and behave the same. The border button (`POST /eu-crossings/border`) does not change. This is only for back-filling, when the driver forgot.

Counting rule (Regulation 2016/399, art. 6), applied by the server: the date counts; the entry day and exit day count whole; in and out on the same day = 1 day. The app never counts days. It shows `days` and the 90/180 card from the server.

## Goals

- The crossings modal lists **stays**, newest first, instead of single crossings.
- One "Stay in the EU" field opens a month calendar; one tap = one day, two taps = from–to (either order), "Still in the EU" = entry only.
- An open stay (`open: true`) turns the form into "In the EU since …" with an exit-only calendar and an "Add an older stay" link.
- Pencil edits a stay, trash removes it, as the server's `can_change_entry`, `can_change_exit`, `can_remove` allow.
- Every server refusal shows its own translated text.

## Non-goals

- No change to the border button, the Schengen badge or the 90/180 card.
- No day counting, overlap check or 15-minute rule enforced as truth in the app: the server decides; the calendar only stops obvious mistakes (comfort).
- No support for a server without `stays` (owner 26.12.: the new app needs the new server).

## Anti-goals

- A date shifted by the phone's time zone. Dates stay `Y-m-d` strings on the home clock (Europe/Belgrade) from the server to the screen and back. They are never parsed into a `Date` in the phone's zone. Today is `window_end`, never the phone's clock.
- A calendar that looks foreign to the app: it uses the app's colors in light and dark mode and the app's language (sr / en).

## Approaches

1. **`react-native-calendars` (Wix, MIT)** — picked by the owner (26.12.: "use what has proven itself in practice, mind the versions"). Pure JavaScript, no native build. Gives the month grid, month arrows, `markingType="period"`, `minDate` / `maxDate`, `firstDay={1}`, disabled days and `LocaleConfig`. Costs 7 transitive packages.
2. Own month grid (7 columns, arrows) — about 150 lines, no dependency. Rejected by the owner.
3. `@expo/ui` `DatePicker` — iOS only, one date, no per-day disabling. Not viable.

### Versions and advisories (checked 26.12.2026)

`react-native-calendars` 1.1314.0 (npm, modified 2026-03-04). Dependencies and what they resolve to:

| Package | Range | Latest | Advisories (GitHub Advisory DB) |
|---|---|---|---|
| lodash | ^4.17.15 | 4.18.1 (already in the tree via jest-expo) | three fixed advisories; **4.18.1 is patched for all** (GHSA-r5fr-rjxr-66jc ≤ 4.17.23, GHSA-f23m-r3pf-42rh = 4.17.23, GHSA-xxjr-mmjv-4gpg ≤ 4.17.22) |
| xdate | ^0.8.0 | 0.8.3 (2024-07) | none |
| recyclerlistview | ^4.0.0 | 4.2.3 (2025-03) | none |
| react-native-swipe-gestures | ^1.0.5 | 1.0.5 (2022-06) | none |
| memoize-one | ^5.2.1 | in the tree (5.2.1 via react-native) | none |
| prop-types | ^15.5.10 | in the tree (15.8.1) | none |
| hoist-non-react-statics | ^3.3.1 | 3.3.x | none |

Install with `npx expo install react-native-calendars` (pinned exact version in `package.json`, as the project does). After install: `npm ls lodash` must show only 4.18.1 or newer, and `npm audit` must show nothing new. If lodash ever resolves below 4.18.1, add an `overrides` entry. "No advisory found" is not proof of safety; the check is repeated at review.

## How it works (decided)

### Data (`src/api/types.ts`, `API.md`)

```ts
type Day = string; // 'YYYY-MM-DD', home clock
interface EuStay {
  ulid: Ulid;
  entered_on: Day | null;   // null: an old exit without an entry
  exited_on: Day | null;    // null: still in the EU
  entered_time: string | null; exited_time: string | null; // 'HH:MM' on the clock of the place where the border button was pressed; null for a typed-in day
  open: boolean;            // always first in the list when true
  days: number | null;      // null: shown without "· N days"
  past_window: boolean;
  can_change_entry: boolean; can_change_exit: boolean; can_remove: boolean;
}
interface StayInput { entered_on: Day; exited_on: Day | null } // exited_on always sent
```

Checked in truck-log (26.12., `EuStayResource.php`, `DriverEuCrossing::borderTime()`): the time is the server's ready text `H:i` in the crossing's own zone, so the app shows it as is, with no conversion. A stay's `ulid` is its first crossing's ulid.

`Schengen` gains `stays: EuStay[]` and loses `crossings` and `add_options` (the app no longer reads them; the server keeps sending them for old app versions).

### API (`Api.ts`, `HttpApi.ts`, `MockApi.ts`)

- `addStay(input)` → `POST /eu-stays`; `changeStay(ulid, input)` → `PUT /eu-stays/{stay}`; `removeStay(ulid)` → `DELETE /eu-stays/{stay}`. All 204; on success invalidate `schengen` and `cabin`.
- Removed: `addCrossing`, `crossingRemovalPlan`, `undoCrossing`, `NewCrossing`, `EuCrossing`, `CrossingDirection` stays (the border button uses it).
- `MockApi` implements stays with the server's rules (future, exit before entry, overlap with `params`, a later stay requires an exit, 15-minute window for the driver's own entries, `not_allowed`, 404), so the screen tests run through every refusal. Base scenario data becomes stays (the same three old stays as today, plus one open stay in a scenario).

### Errors (`errors.ts`, `sr.json`)

New or changed texts (English keys, Serbian in `sr.json`):

- `crossing.in_future`: "The date cannot be in the future."
- `crossing.exit_before_entry`: "The exit has to come after the entry." (unchanged)
- `crossing.stay_overlaps`: "This overlaps the stay :entered – :exited." / with an empty `exited`: "You are still in the EU since :entered. Add the exit of that stay first." Dates in `params` are formatted `dd.mm.yyyy` before `t()`.
- `crossing.after_also_entry`: "A later stay exists, so this one needs an exit." Shown under the exit.
- `crossing.undo_expired`: "This stay can no longer be changed. Ask your carrier to correct it."
- `crossing.not_allowed`: "This stay changed in the meantime." The list is reloaded.
- `not_found` (404): the existing text; the list is reloaded.

Old crossing codes stay in `SERVER_ERROR_CODES` (the server can still send them for the border button).

The border button shares these codes (`EuCrossingButton.tsx`, `codeText`). Its texts do not change: the stay texts above live in their own map in `src/features/stays/` (e.g. `STAY_ERROR_KEYS`), used only by the stays form and rows, falling back to `errorText` for any other code. *(Builder's call, 26.12.)*

### Rules without a screen (`src/features/stays/rules.ts`, unit-tested)

- `lockedDays(stays, mode)`: days strictly inside a recorded stay are locked; a stay's own entry and exit days are free for a neighbour (boundary day); nothing after `window_end`; nothing after an open stay's entry (unless editing that stay).
- `limitAfterFirstTap(first, stays)`: after the first tap the second may not cross a recorded stay, in either direction (first tap 20.11. → the exit at most the day the next stay starts).
- `tap(selection, day, options)`: the selection state machine — first tap = that day in and out; second tap = from–to, earlier day first; "Still in the EU" on = one tap = entry only; a fixed end (pencil with only one side changeable) = one tap moves the free end.
- `stillInEuOffered(stays, entered)`: only for an entry after every recorded stay.
- A stay with `entered_on: null` (an old exit without an entry) occupies only its exit day, which is a boundary day, so it locks nothing; the server refuses a real overlap. Its pencil asks for an entry on or before the exit (the exit stays fixed when `can_change_exit` is false) and always sends both dates, so `StayInput.entered_on` stays non-null. *(Builder's call, 26.12.)*

### Screen (`src/app/crossings.tsx`, new `src/features/stays/`)

```
┌ EU crossings ─────────────────── ✕ ┐
│  Days in the EU   42/90  Plenty…    │
│ ┌ Stay in the EU ────────────────┐  │
│ │ 12.12.2026 – 16.12.2026      ▾ │  │  ← tap opens the calendar below
│ └────────────────────────────────┘  │
│   ‹   decembar 2026   ›             │
│   po ut sr če pe su ne              │
│   …  ▁▁▁ recorded stays underlined  │
│   [ ] Still in the EU               │
│ [          Add          ]           │
│ Stays                               │
│ 12.10. – 18.10. · 7 days      ✎ 🗑  │
│ 02.11. – still in the EU      ✎     │
└─────────────────────────────────────┘
```

- The form sits at the top of the modal, as on the web; the calendar opens inline under the field and closes after a complete choice. Nothing is saved before "Add" / "Save".
- Open stay: the top reads "In the EU since 12.12.2026", the calendar picks the exit (one tap; days before the entry locked), "Save exit", and an "Add an older stay" link (then nothing after 12.12. and no "Still in the EU"). After the exit is saved the form offers a new stay from the exit day onwards.
- Row: "12.10. – 18.10. · 7 days", "02.11. – still in the EU", "— – 18.10." when `entered_on` is null; the clock time only when `entered_time` / `exited_time` is set (the border button). The year shows when the stay is not in the current year.
- A `past_window: true` row stays in the list, dimmed (secondary color: those days no longer count), with "· N days" exactly as the server sends `days`. The calendar goes back without a limit (no `minDate`). *(Owner 26.12.)*
- Pencil (also on the open stay, for a wrong entry): the same form switches to edit — the stay colored in the calendar, a new from–to, "Save" and "Cancel". One end fixed when only one is changeable. A wrong exit is undone by turning on "Still in the EU". No pencil when both `can_change_*` are false; no trash when `can_remove` is false.
- Trash: no calendar; a confirm "Remove the whole stay 12.10. – 18.10.?"; removes entry and exit.
- Calendar: `LocaleConfig` for `sr` (Latin) and `en`, chosen from the app language; theme from `useColors()`; `maxDate = window_end`; `firstDay={1}`; one month at a time with arrows.
- Removed: `src/app/add-crossing.tsx`, `src/features/crossings/AddCrossingSheet.tsx`, `DateTimeField.tsx`, the `add-crossing` route in `_layout.tsx`, the crossing row and Undo.

## Testing

Unit tests for every rule above. Screen tests (RNTL, the mock as the server) for each line of the ticket: one tap, two taps and two taps backwards, "Still in the EU", open stay → exit → new stay, "Add an older stay", pencil with one fixed end, trash with confirm and cancel, each refusal with its text, 404 and `not_allowed` reload the list, Serbian texts. Then typecheck, lint, the full suite, and the eight review kinds. Phone test against the owner's local truck-log (owner).

## Left to the builder

- Exact component split inside `src/features/stays/` and test IDs (the library's day test IDs, if usable; else the library's `dayComponent` with our own `testID`).
- Whether `recyclerlistview` and `react-native-swipe-gestures` need jest transforms or mocks (jest-expo transforms `react-native*` already).
- The `@react-native-community/datetimepicker` package and its app.json plugin become unused; they stay in this ticket (removing a native module is a separate cleanup with the next native build).
