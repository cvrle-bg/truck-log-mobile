# EU stays calendar (TM-011) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The EU crossings modal lists stays and back-fills or corrects a stay through one month calendar, as the web does.

**Architecture:** New types and three API calls for stays; the mock behaves as the server (its rules and refusals); pure rule functions decide locked days, the tap state machine and the calendar markings; a form and a row component in `src/features/stays/` render them; the old single-crossing add/undo is removed.

**Tech Stack:** Expo SDK 58, React Native 0.88, TanStack Query, `react-native-calendars` 1.1314.0, Jest + RNTL (`await render`).

**Spec:** `docs/superpowers/specs/2026-12-26-eu-stays-calendar-design.md` (owner's ticket: `notes/proba/tiketi/TM-011.md`).

## Global Constraints

- Dates are `Day` strings `YYYY-MM-DD` on the home clock, from server to screen and back; never `new Date(day)` in the phone's zone. Today = `schengen.window_end`, never the phone's clock.
- Times `entered_time` / `exited_time` are the server's ready `H:i` text; shown as is.
- The app never counts days: `days` comes from the server (`null` → no "· N days").
- `react-native-calendars` pinned to exactly `1.1314.0`; after install `npm ls lodash` shows only ≥ 4.18.1 and `npm audit` reports nothing new.
- Code, comments and English UI keys in English; every new UI key has a Serbian (Latin) entry in `src/i18n/sr.json`.
- The border button (`recordBorderCrossing`, `EuCrossingButton.tsx`) and its error texts do not change.
- Commits on `feature/TM-011-eu-stays-calendar`, message ending `(TM-011)` and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; `git add` by path; never `notes/`.
- Shell: one command per call, full paths, no `cd`/`;`/`&&`/`|`; read files with the Read tool; never `.env*`.
- Run tests as `npx --prefix /Users/milosmarkovic/projects/www/truck-log-mobile jest --rootDir /Users/milosmarkovic/projects/www/truck-log-mobile --forceExit <path>`.

## Review Focus

1. **Phone clock past midnight, home clock not** (driver in Portugal at 23:30 local, Belgrade already the next day, or the reverse): the calendar's last selectable day is `window_end`, whatever the phone says. Test in Task 6.
2. **Double tap on Add / Save / Save exit / trash confirm:** exactly one request. Test in Task 6 and Task 7.
3. **The stay changed meanwhile (404 or `crossing.not_allowed`):** the list is reloaded, the form leaves edit mode, the text is shown. Test in Task 7.
4. **Language switch while the modal is open:** month and day names follow (`sr` Latin ↔ `en`). Test in Task 1 (locale helper) and Task 7 (screen).
5. **A new driver with no stays at all (0/90):** an empty-list text, the form works, "Still in the EU" is offered. Test in Task 6.

---

### Task 1: Calendar library, locale and theme

**Files:**
- Modify: `package.json`, `package-lock.json` (via `npx expo install`)
- Create: `src/features/stays/calendarSetup.ts`
- Test: `src/features/stays/__tests__/calendarSetup.test.tsx`

**Interfaces:**
- Produces: `useCalendarLocale(): string` (registers `sr` and `en` in `LocaleConfig` once, sets `LocaleConfig.defaultLocale` to `useT().locale`, returns the locale so the caller can use it as the `<Calendar key>` to re-render on a switch); `calendarTheme(colors: Colors): Theme` (from `useColors()`: background, text, disabled = secondary text, today = accent, arrows = text). Records the library's day test ID format (expected `${testID}.day_${dateString}`) in a comment in `calendarSetup.ts` for Tasks 6–7.

- [ ] **Step 1:** `npx expo install react-native-calendars@1.1314.0`; check `package.json` holds exactly `"1.1314.0"` (pin it by hand if a caret was written).
- [ ] **Step 2:** `npm ls lodash --prefix /Users/milosmarkovic/projects/www/truck-log-mobile` → every lodash is 4.18.1 or newer. `npm audit --prefix /Users/milosmarkovic/projects/www/truck-log-mobile` → no advisory for react-native-calendars or its dependencies. If lodash < 4.18.1 appears, add `"overrides": { "lodash": "4.18.1" }` and repeat.
- [ ] **Step 3: Failing test** `calendarSetup.test.tsx`:
  - `renders December 2026 in Serbian Latin, Monday first`: `setLocale('sr')`; render a tiny host using `useCalendarLocale()` and `<Calendar current="2026-12-01" firstDay={1} testID="cal" />`; expect text `decembar 2026` and the first weekday header `po`.
  - `follows a language switch`: then `setLocale('en')` → `December 2026`, `Mon`.
  - `day test IDs`: `screen.getByTestId('cal.day_2026-12-12')` exists (adjust the expected format to what the library really renders and record it).
- [ ] **Step 4:** Run → FAIL (module missing).
- [ ] **Step 5:** Implement `calendarSetup.ts`. Serbian names: months `januar … decembar`, short `jan … dec`, days `nedelja, ponedeljak, utorak, sreda, četvrtak, petak, subota`, short `ne po ut sr če pe su`, today `danas`. If Jest cannot transform `recyclerlistview` or `xdate`, add only those names to `transformIgnorePatterns` in `jest.config.js` (keep jest-expo's list).
- [ ] **Step 6:** Run → PASS. Typecheck `npm --prefix … run typecheck`.
- [ ] **Step 7: Commit** design doc + plan + these files: `build(stays): react-native-calendars 1.1314.0 with Serbian and English names (TM-011)`.

### Task 2: Stay types and API calls

**Files:**
- Modify: `src/api/types.ts`, `src/api/Api.ts`, `src/api/http/HttpApi.ts`, `API.md`
- Test: `src/api/__tests__/HttpApi.test.ts`

**Interfaces:**
- Produces (`types.ts`): `type Day = string`; `interface EuStay { ulid: Ulid; entered_on: Day | null; exited_on: Day | null; entered_time: string | null; exited_time: string | null; open: boolean; days: number | null; past_window: boolean; can_change_entry: boolean; can_change_exit: boolean; can_remove: boolean }`; `interface StayInput { entered_on: Day; exited_on: Day | null }`; `Schengen` gains `stays: EuStay[]` (old fields removed in Task 7).
- Produces (`Api`): `addStay(input: StayInput): Promise<void>`, `changeStay(ulid: Ulid, input: StayInput): Promise<void>`, `removeStay(ulid: Ulid): Promise<void>`.

- [ ] **Step 1: Failing tests** in `HttpApi.test.ts`, next to the crossing tests:
  - `addStay posts both dates, exited_on null included`: body `{"entered_on":"2026-12-12","exited_on":null}` to `POST /api/v1/eu-stays`.
  - `changeStay puts to the stay`: `PUT /api/v1/eu-stays/01KSTAY…` with both dates.
  - `removeStay deletes the stay`: `DELETE /api/v1/eu-stays/01KSTAY…`.
  - `a stay_overlaps refusal keeps its params`: 422 `{code:'crossing.stay_overlaps', params:{entered:'2026-11-02', exited:''}}` → `ApiError` with those params.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with areas `stay.add`, `stay.change`, `stay.remove`; path param `{stay}`. `API.md`: endpoint table rows, the `EuStay` / `StayInput` shapes, the note that dates are home-clock days and times are the server's `H:i` in the place's zone.
- [ ] **Step 4:** Run → PASS; typecheck (MockApi will fail to compile until Task 3 — add the three methods there as `throw new ApiError('unknown')` stubs in this task to keep typecheck green).
- [ ] **Step 5: Commit** `feat(stays): stay types and the add, change and remove calls (TM-011)`.

### Task 3: The mock behaves as the server for stays

**Files:**
- Modify: `src/api/mock/MockApi.ts`, `src/api/mock/scenarios/base.ts`, `src/api/mock/scenarios/index.ts`
- Test: `src/api/__tests__/MockApi.test.ts`

**Interfaces:**
- Consumes: Task 2 types.
- Produces: `base.ts` `stays(now: Date, pairs?: [entered: number, exited: number | null][]): EuStay[]` (newest first; default the same three stays `[[150,131],[100,81],[47,10]]`, `can_*` false, `days` = inclusive day count, no times); `schengen.stays` filled; `schengen_tight` has an open stay entered 9 days ago by the border button (`entered_time` set, `open: true`, first). Mock's stays live in `data.schengen.stays`; the `stays` pair bookkeeping goes.

- [ ] **Step 1: Failing tests** (`MockApi.test.ts`, `describe('stays as the server')`), today fixed to 2026-11-26:
  - `adds a stay newest first, open first, own entries changeable for 15 minutes`: after `addStay`, the new stay has all three `can_*` true; after advancing 16 min, `can_change_*`/`can_remove` false except `can_change_exit` on the last stay without an exit.
  - refusals, one test each with the exact code: future day → `crossing.in_future`; exit before entry → `crossing.exit_before_entry`; overlap → `crossing.stay_overlaps` with `params.entered`/`params.exited` of the stay hit (`exited: ''` for an open one); an open entry before a later stay → `crossing.after_also_entry`; change after 15 min → `crossing.undo_expired`; unknown ulid → `not_found`.
  - boundary day is allowed: a stay ending on another's entry day is accepted.
  - `the border button opens and closes a stay with H:i times`: enter → open stay with `entered_time` `'13:00'`; exit → closed, `exited_time` set; `in_eu` and the cabin follow.
  - `removeStay removes the whole stay`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Overlap rule: two stays overlap when one starts before the other ends and they share more than a boundary day (an open stay ends at +∞). `days` = inclusive count of the stay's days (the mock does not keep `days_used` in sync, as today).
- [ ] **Step 4:** Run → PASS; run `src/api` and `src/__tests__/app/crossings.test.tsx` (old screen still compiles on `crossings`, which stays until Task 7).
- [ ] **Step 5: Commit** `feat(stays): the mock adds, changes and removes stays with the server's rules (TM-011)`.

### Task 4: Calendar rules without a screen

**Files:**
- Create: `src/features/stays/rules.ts`
- Test: `src/features/stays/__tests__/rules.test.ts`

**Interfaces:**
- Consumes: `EuStay`, `Day`.
- Produces:
  - `type Selection = { from: Day; to: Day | null } | null` (`to: null` with `stillInEu` = entry only; `from === to` = one day).
  - `type FormMode = { kind: 'add'; older: boolean } | { kind: 'exit'; open: EuStay } | { kind: 'edit'; stay: EuStay }`.
  - `isLocked(day: Day, stays: EuStay[], mode: FormMode, today: Day): boolean` — after `today`; strictly inside another stay (boundary days free; the stay being edited ignored); in `exit` mode before the open entry; in `add` with `older: true` after the open stay's entry (plain `add` happens only when no stay is open); a null-entry stay locks nothing.
  - `secondTapLimit(first: Day, stays: EuStay[], mode: FormMode): { min: Day | null; max: Day | null }` — nearest recorded stay boundary on each side of `first` (its exit day below, its entry day above).
  - `tap(selection: Selection, day: Day, ctx: { stillInEu: boolean; fixed: 'entry' | 'exit' | null; stay?: EuStay }): Selection` — `stillInEu` → `{from: day, to: null}`; `fixed: 'entry'` → `{from: stay.entered_on, to: day}`; `fixed: 'exit'` → `{from: day, to: stay.exited_on}`; no selection or a complete one → `{from: day, to: day}`; else the two days ordered.
  - `stillInEuOffered(stays: EuStay[], mode: FormMode, from: Day | null): boolean` — `add` (not older) or `edit` of the newest stay, and `from` after every other stay's last day.
  - `markings(stays: EuStay[], selection: Selection, mode: FormMode, today: Day, month: Day): MarkedDates` (library type) for the 6 visible weeks of `month`: recorded stays `customStyles.text.textDecorationLine: 'underline'`; the selection a filled period (`customStyles.container.backgroundColor` accent, ends rounded); locked days `disabled: true, disableTouchEvent: true`. Uses `markingType="custom"` (period marking cannot underline; deviation from the spec's `period`, same look).
  - `dayLabel(day: Day): string` → `'12.12.2026'`; `stayLabel(stay: EuStay, currentYear: string): string` → `'12.10. – 18.10.'`, `'02.11. 14:32 – …'`, year added when not the current year, `'—'` for a null entry.
- [ ] **Step 1: Failing tests**, one per rule line above with the ticket's examples: one tap 12.12. → `{from:'2026-12-12', to:'2026-12-12'}`; 16.12. then 12.12. → `{from:'…-12', to:'…-16'}`; first tap 20.11. with a stay starting 25.11. → `max '2026-11-25'`; boundary day 18.10. (exit of one stay) is not locked; 19.10.–… inside another stay is locked; days after `today` locked; `older: true` locks days after the open entry; null-entry stay locks nothing; `stillInEuOffered` false for an entry before a recorded stay; labels.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement with string comparison of `Day` and a UTC-only `addDays(day, n)` helper (no local `Date`). **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(stays): calendar rules for locked days, taps and markings (TM-011)`.

### Task 5: Stay error texts

**Files:**
- Create: `src/features/stays/stayErrors.ts`
- Modify: `src/i18n/sr.json`
- Test: `src/features/stays/__tests__/stayErrors.test.ts`

**Interfaces:**
- Produces: `stayErrorText(e: unknown, t: T): { text: string; reload: boolean; underExit: boolean }`; logs like `errorText` (calls it for codes it does not own).

- [ ] **Step 1: Failing tests** (English and Serbian for each):
  - `crossing.in_future` → "The date cannot be in the future." / „Datum ne može biti u budućnosti.”
  - `crossing.exit_before_entry` → existing text.
  - `crossing.stay_overlaps` `{entered:'2026-10-12', exited:'2026-10-18'}` → "This overlaps the stay 12.10.2026 – 18.10.2026." / „Preklapa se sa boravkom 12.10.2026 – 18.10.2026.”; `exited: ''` → "You are still in the EU since 02.11.2026. Add the exit of that stay first." / „U EU ste od 02.11.2026. Prvo upišite izlazak tog boravka.”
  - `crossing.after_also_entry` → "A later stay exists, so this one needs an exit." / „Postoji kasniji boravak, pa ovaj mora imati izlazak.”, `underExit: true`.
  - `crossing.undo_expired` → "This stay can no longer be changed. Ask your carrier to correct it." / „Ovaj boravak više ne možete da menjate. Zamolite prevoznika da ga ispravi.”
  - `crossing.not_allowed` → "This stay changed in the meantime." / „Boravak se u međuvremenu promenio.”, `reload: true`; `not_found` → existing text, `reload: true`.
  - `network` → `errorText`'s text, `reload: false`.
- [ ] **Step 2–4:** FAIL → implement → PASS. Check `EuCrossingButton` tests still pass unchanged.
- [ ] **Step 5: Commit** `feat(stays): own texts for stay refusals, border texts unchanged (TM-011)`.

### Task 6: The stays form and calendar

**Files:**
- Create: `src/features/stays/StayForm.tsx`, `src/features/stays/StayCalendar.tsx`
- Modify: `src/i18n/sr.json`
- Test: `src/features/stays/__tests__/StayForm.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 5.
- Produces: `<StayForm schengen={Schengen} editing={EuStay | null} onDone={() => void} />` (`onDone` clears `editing` in the screen); `<StayCalendar marked month onDayPress onMonthChange today />` wrapping `<Calendar markingType="custom" firstDay={1} maxDate={today} theme key={locale} testID="stay-calendar">`.
- UI keys (sr): "Stay in the EU" „Boravak u EU”, "Still in the EU" „Još je u EU”, "Add" „Dodaj”, "Save" „Sačuvaj”, "Cancel" „Otkaži”, "In the EU since :day" „U EU od :day”, "Save exit" „Sačuvaj izlazak”, "Add an older stay" „Dodaj stariji boravak”, "Choose the days" „Izaberite dane”, "Stay added." „Boravak dodat.”, "Stay saved." „Boravak sačuvan.”, "Exit saved." „Izlazak sačuvan.”.

- [ ] **Step 1: Failing tests** (mock as the server, `renderCrossingRoutes` or a small host with `QueryClient`; fixed now 2026-11-26T12:00Z):
  - one tap → field reads `26.11.2026 – 26.11.2026`, nothing sent until Add; Add sends `{entered_on:'2026-11-26', exited_on:'2026-11-26'}`.
  - two taps backwards (20.11. then 15.11.) → `15.11.2026 – 20.11.2026`.
  - "Still in the EU" on → one tap → `{entered_on, exited_on: null}`; the box is absent when the chosen entry is before a recorded stay.
  - open stay (schengen_tight) → "In the EU since …", days before the entry disabled, one tap + "Save exit" → `changeStay(open.ulid, {entered_on: open.entered_on, exited_on})`; then the form offers a new stay with days before the exit locked.
  - "Add an older stay" → no days after the open entry, no "Still in the EU".
  - edit with only `can_change_exit` → the entry stays fixed, one tap moves the exit.
  - **Review Focus 1:** now `2026-11-26T23:30:00Z` (00:30 on 27.11. in Belgrade) and `window_end '2026-11-26'` → `stay-calendar.day_2026-11-27` disabled; the same phone time with `window_end '2026-11-27'` → 27.11. enabled and 28.11. disabled.
  - **Review Focus 2:** Add pressed twice quickly → `addStay` called once.
  - **Review Focus 5:** `stays: []` → the form works and "Still in the EU" is offered.
  - each refusal from the mock shows its Task 5 text inside the form (under the exit for `after_also_entry`).
- [ ] **Step 2–4:** FAIL → implement → PASS. The calendar opens inline on a tap on the field and closes once a selection is complete; a `useRef` guard plus the mutation's `isPending` stops double sends; mutations invalidate `schengen` and `cabin`, `toastError: false`, areas `stay.add` / `stay.change`.
- [ ] **Step 5: Commit** `feat(stays): one calendar for adding, closing and editing a stay (TM-011)`.

### Task 7: The crossings modal lists stays; the old add and undo go

**Files:**
- Create: `src/features/stays/StayRow.tsx`
- Modify: `src/app/crossings.tsx`, `src/app/_layout.tsx` (drop the `add-crossing` screen), `src/api/types.ts` (drop `EuCrossing`, `NewCrossing`, `crossings`, `add_options`), `src/api/Api.ts`, `src/api/http/HttpApi.ts`, `src/api/mock/MockApi.ts`, `src/api/mock/scenarios/*`, `src/test/renderCrossingRoutes.tsx` and other test routes that list `add-crossing`, `src/i18n/sr.json` (drop unused keys), `API.md`
- Delete: `src/app/add-crossing.tsx`, `src/features/crossings/AddCrossingSheet.tsx`, `src/features/crossings/DateTimeField.tsx`
- Test: rewrite `src/__tests__/app/crossings.test.tsx`; update `HttpApi.test.ts`, `MockApi.test.ts`, `rootLayout.test.tsx`, `tabs.test.tsx` where they name the removed parts

**Interfaces:**
- Consumes: Tasks 2–6.
- Produces: `<StayRow stay={EuStay} currentYear={string} busy={boolean} onEdit={(s) => void} onRemove={(s) => void} />`, test IDs `stay-${ulid}`, `edit-${ulid}`, `remove-${ulid}`.
- UI keys (sr): ":days days" „:days dana” (and the one-day form "1 day" „1 dan”), "still in the EU" „još u EU”, "Stays" „Boravci”, "No stays yet." „Još nema boravaka.”, "Remove the whole stay :stay?" „Obrisati ceo boravak :stay?”, "Remove" „Obriši”, "Stay removed." „Boravak obrisan.”.

- [ ] **Step 1: Failing tests** (`crossings.test.tsx`, keep the usage-card and close tests):
  - rows newest first: `12.10. – 18.10. · 7 dana`, open stay `02.11. 14:32 – još u EU`, null-entry `— – 18.10.`, year shown for an earlier year, `days: null` without "· N".
  - `past_window` row in secondary color.
  - pencil only when a `can_change_*` is true; trash only when `can_remove`.
  - trash: confirm text, Cancel removes nothing, Remove calls `removeStay` once (**Review Focus 2**).
  - **Review Focus 3:** `changeStay` answering `not_found` / `crossing.not_allowed` → text shown, `schengen` refetched, form back to add mode.
  - **Review Focus 4:** `setLocale('en')` while open → `November 2026`; back to `sr` → `novembar 2026`.
  - Serbian: every text of the modal in Serbian.
  - the old "Add a crossing" button, sheet and Undo are gone.
- [ ] **Step 2–4:** FAIL → implement → PASS. Remove the old code paths and keys; keep `recordBorderCrossing` and `CrossingDirection`.
- [ ] **Step 5:** Full suite `npm --prefix … test -- --silent --forceExit`, `npm --prefix … run typecheck`, `npm --prefix … run lint` → all green.
- [ ] **Step 6: Commit** `feat(stays): the EU modal lists stays; single-crossing add and undo removed (TM-011)`.
