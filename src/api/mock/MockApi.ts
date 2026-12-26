import type { Api } from '../Api';
import { ApiError } from '../errors';
import type {
  AppNotification, Cabin, CmrFile, Company, CompanyRequest, Coords, CrossingDirection, Driver, EuCrossing, LocalFile,
  Day, EuStay, LoginResult, MovementReport, MyVehicles, NewCrossing, PauseKind, PauseKindCode, PausePoint, Schengen, StayInput, Trip, TripPause, TripStatus, TwoFactorAnswer, Ulid, Uuid,
} from '../types';
import { CMR_SAMPLE_PDF_BASE64, CMR_SAMPLE_PNG_BASE64 } from './cmrSample';
import { SCENARIOS, type ScenarioData, type ScenarioId } from './scenarios';
import { homeDay, homeTime, MOCK_PDFJS, MOCK_TRACKING, stayDays } from './scenarios/base';

export interface MockApiOptions {
  scenario: ScenarioId;
  now?: () => Date;
  latencyMs?: number;
}

const DEFAULT_LATENCY_MS = 300;
/** How long the driver may change or remove their own stay (the server's undo window). */
const STAY_UNDO_MS = 15 * 60_000;
/** The end of a stay that is still open, for comparing days. */
const OPEN_END = '9999-12-31';

/** The mock's two-factor step: password `two-factor` asks for this challenge, which these answers satisfy. */
const MOCK_CHALLENGE = 'mock-challenge';
const MOCK_CODE = '123456';
const MOCK_RECOVERY_CODE = 'ABCDE-12345';

export class MockApi implements Api {
  private data: ScenarioData;
  private loggedIn = true;
  private counter = 0;
  private readonly now: () => Date;
  private readonly latencyMs: number;

  constructor(options: MockApiOptions) {
    this.now = options.now ?? (() => new Date());
    this.latencyMs = options.latencyMs ?? DEFAULT_LATENCY_MS;
    this.data = SCENARIOS[options.scenario].build(this.now());
  }

  reset(scenario: ScenarioId): void {
    this.data = SCENARIOS[scenario].build(this.now());
    this.loggedIn = true;
    this.counter = 0;
  }

  private async wait(): Promise<void> {
    if (this.latencyMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.latencyMs));
    }
  }

  private async read<T>(get: () => T): Promise<T> {
    await this.wait();
    return structuredClone(get());
  }

  private async act<T = void>(run: () => T): Promise<T> {
    await this.wait();
    return structuredClone(run());
  }

  private iso(): string {
    return this.now().toISOString();
  }

  private nextUlid(tag: string): Ulid {
    this.counter += 1;
    return `01K${tag}${String(this.counter).padStart(2, '0')}`.padEnd(26, '0').slice(0, 26);
  }

  private findTrip(ulid: Ulid): Trip {
    const trip = [this.data.active, ...this.data.planned].find((t) => t?.ulid === ulid);
    if (!trip) {
      throw new ApiError('unknown');
    }
    return trip;
  }

  private activeTripOrFail(ulid: Ulid): Trip {
    if (!this.data.active || this.data.active.ulid !== ulid) {
      throw new ApiError('trip.not_active');
    }
    return this.data.active;
  }

  refreshTokenIfDue(): Promise<void> {
    return Promise.resolve();
  }

  login(_email: string, password: string): Promise<LoginResult> {
    return this.act(() => {
      if (password === 'wrong') {
        throw new ApiError('auth.invalid');
      }
      if (password === 'two-factor') {
        return { kind: 'two_factor', challenge: MOCK_CHALLENGE } as const;
      }
      this.loggedIn = true;
      return { kind: 'signed_in', driver: this.data.driver } as const;
    });
  }

  loginTwoFactor(challenge: string, answer: TwoFactorAnswer): Promise<Driver> {
    return this.act(() => {
      const right = 'code' in answer ? answer.code === MOCK_CODE : answer.recovery_code === MOCK_RECOVERY_CODE;
      if (challenge !== MOCK_CHALLENGE || !right) {
        throw new ApiError('auth.two_factor_invalid');
      }
      this.loggedIn = true;
      return this.data.driver;
    });
  }

  logout(): Promise<void> {
    return this.act(() => {
      this.loggedIn = false;
    });
  }

  me(): Promise<Driver | null> {
    return this.read(() => (this.loggedIn ? this.data.driver : null));
  }

  updateMe(input: { name: string }): Promise<Driver> {
    return this.act(() => {
      this.data.driver = { ...this.data.driver, name: input.name };
      return this.data.driver;
    });
  }

  /** The trip as the server answers it: `can_complete` is worked out now, never read from what is stored. */
  private answer(trip: Trip): Trip {
    const canComplete = trip.is_active && trip.open_pause === null && trip.statuses.every((s) => s.reached_at !== null);
    return { ...trip, can_complete: canComplete };
  }

  cabin(): Promise<Cabin> {
    return this.read(() => {
      const pauseRuns = this.data.active?.open_pause != null;
      return {
        active: this.data.active ? this.answer(this.data.active) : null,
        planned_total: this.data.planned.length,
        awaiting_answer: this.data.planned.filter((t) => !t.accepted_at).length,
        dispatcher_phone: this.data.cabin.dispatcher_phone,
        in_eu: this.data.cabin.in_eu,
        can_enter_eu: this.data.cabin.can_enter_eu && !pauseRuns,
        can_exit_eu: this.data.cabin.in_eu && !pauseRuns,
        pdfjs: MOCK_PDFJS,
        tracking: MOCK_TRACKING,
      };
    });
  }

  plannedTrips(): Promise<Trip[]> {
    return this.read(() => this.data.planned.map((t) => this.answer(t)));
  }

  trip(ulid: Ulid): Promise<Trip> {
    return this.read(() => this.answer(this.findTrip(ulid)));
  }

  acceptTrip(ulid: Ulid): Promise<void> {
    return this.act(() => {
      this.findTrip(ulid).accepted_at = this.iso();
    });
  }

  rejectTrip(ulid: Ulid, _reason: string): Promise<void> {
    return this.act(() => {
      this.data.planned = this.data.planned.filter((t) => t.ulid !== ulid);
    });
  }

  startTrip(ulid: Ulid): Promise<void> {
    return this.act(() => {
      const trip = this.data.planned.find((t) => t.ulid === ulid);
      if (!trip) {
        throw new ApiError('trip.not_planned');
      }
      if (trip.start_block) {
        throw new ApiError(trip.start_block.code, trip.start_block.params);
      }
      this.data.planned = this.data.planned.filter((t) => t.ulid !== ulid);
      trip.is_active = true;
      trip.start_block = null;
      trip.current_status_ulid = null;
      trip.next_status_ulid = trip.statuses[0]?.ulid ?? null;
      trip.cmr_required_to_complete = true;
      this.data.active = trip;
      // The server's start check, played back: with a trip on the road, no other one can start.
      for (const other of this.data.planned) {
        other.start_block ??= { code: 'trip.already_active', params: {} };
      }
      this.syncEuPosition();
    });
  }

  advanceStatus(tripUlid: Ulid, expectedStatusUlid: Ulid): Promise<TripStatus> {
    return this.act(() => {
      const trip = this.activeTripOrFail(tripUlid);
      // The server's rule, played back: no status while a pause runs (decided 28.11.).
      if (trip.open_pause) {
        throw new ApiError('trip.pause_running');
      }
      if (trip.next_status_ulid !== expectedStatusUlid) {
        throw new ApiError('trip.status_already_reached');
      }
      const index = trip.statuses.findIndex((s) => s.ulid === expectedStatusUlid);
      const status = trip.statuses[index];
      status.reached_at = this.iso();
      status.reached_timezone = 'Europe/Belgrade';
      status.place_name = this.data.places[status.ulid] ?? null;
      trip.current_status_ulid = status.ulid;
      trip.next_status_ulid = trip.statuses[index + 1]?.ulid ?? null;
      return status;
    });
  }

  sendStatusLocation(_tripUlid: Ulid, _statusUlid: Ulid, _coords: Coords): Promise<void> {
    return this.act(() => undefined);
  }

  sendPauseLocation(_tripUlid: Ulid, _pauseUlid: Ulid, _point: PausePoint, _coords: Coords): Promise<void> {
    return this.act(() => undefined);
  }

  /** Movement reports received, in order (the server keeps only a pause's first; the mock keeps all, for tests). */
  readonly movementReports: ({ tripUlid: Ulid; pauseUlid: Ulid } & MovementReport)[] = [];

  reportMovement(tripUlid: Ulid, pauseUlid: Ulid, report: MovementReport): Promise<void> {
    return this.act(() => {
      if (this.data.active?.ulid !== tripUlid || this.data.active.open_pause?.ulid !== pauseUlid) {
        throw new ApiError('pause.none_running');
      }
      this.movementReports.push({ tripUlid, pauseUlid, ...report });
    });
  }

  completeTrip(ulid: Ulid, _cmr: LocalFile | null): Promise<void> {
    return this.act(() => {
      const trip = this.activeTripOrFail(ulid);
      if (trip.open_pause) {
        throw new ApiError('trip.pause_running');
      }
      // The server's rule, played back: the driver completes only once every status is marked (decided 28.11.).
      if (trip.statuses.some((status) => status.reached_at === null)) {
        throw new ApiError('trip.statuses_pending');
      }
      this.data.active = null;
      for (const other of this.data.planned) {
        if (other.start_block?.code === 'trip.already_active') {
          other.start_block = null;
        }
      }
      this.syncEuPosition();
    });
  }

  cmrFile(tripUlid: Ulid): Promise<CmrFile> {
    return this.read(() => {
      const { cmr } = this.findTrip(tripUlid);
      if (cmr === null) {
        throw new ApiError('not_found');
      }
      return cmr.mime === 'application/pdf'
        ? { mime: 'application/pdf', base64: CMR_SAMPLE_PDF_BASE64 }
        : { mime: 'image/png', base64: CMR_SAMPLE_PNG_BASE64 };
    });
  }

  pauseKinds(_tripUlid: Ulid): Promise<PauseKind[]> {
    return this.read(() => this.data.pauseKinds);
  }

  startPause(tripUlid: Ulid, kind: PauseKindCode): Promise<TripPause> {
    return this.act(() => {
      const trip = this.activeTripOrFail(tripUlid);
      const pause: TripPause = {
        ulid: this.nextUlid('PAUS'), kind_code: kind, started_at: this.iso(), ended_at: null,
        limit_minutes: this.data.pauseKinds.find((k) => k.code === kind)?.limit_minutes ?? null,
      };
      trip.open_pause = pause;
      return pause;
    });
  }

  endPause(tripUlid: Ulid): Promise<void> {
    return this.act(() => {
      this.activeTripOrFail(tripUlid).open_pause = null;
    });
  }

  schengen(): Promise<Schengen> {
    return this.read(() => ({ ...this.data.schengen, stays: this.staysNow() }));
  }

  /** Today on the home clock: the server's last day of the window, whatever the phone says. */
  private today(): Day {
    return homeDay(this.now());
  }

  /**
   * The stays with what the driver may still change, decided at answer time as the server does: their own entry or
   * change for 15 minutes, and the missing exit of the newest stay always. Days run to today for an open stay.
   */
  private staysNow(): EuStay[] {
    const now = this.now().getTime();
    const { stays, window_start } = this.data.schengen;
    return stays.map((stay, i) => {
      const added = this.data.stayAdded[stay.ulid];
      const fresh = added !== undefined && now - new Date(added).getTime() <= STAY_UNDO_MS;
      const until = stay.exited_on ?? this.today();
      return {
        ...stay,
        days: stay.entered_on === null ? null : stayDays(stay.entered_on, until),
        past_window: until < window_start,
        can_change_entry: fresh,
        can_change_exit: fresh || (i === 0 && stay.exited_on === null),
        can_remove: fresh,
      };
    });
  }

  /**
   * The server's checks on a typed-in stay, in its order: no future day, the exit not before the entry, an open stay
   * only after every other, and no overlap beyond a shared boundary day (`except`: the stay being changed).
   */
  private checkStay(input: StayInput, except: Ulid | null): void {
    const today = this.today();
    if (input.entered_on > today || (input.exited_on !== null && input.exited_on > today)) {
      throw new ApiError('crossing.in_future');
    }
    if (input.exited_on !== null && input.exited_on < input.entered_on) {
      throw new ApiError('crossing.exit_before_entry');
    }
    const others = this.data.schengen.stays.filter((s) => s.ulid !== except);
    const startOf = (s: EuStay): Day => s.entered_on ?? s.exited_on ?? today;
    if (input.exited_on === null && others.some((s) => startOf(s) > input.entered_on)) {
      throw new ApiError('crossing.after_also_entry');
    }
    const end = input.exited_on ?? OPEN_END;
    const hit = others.find((s) => {
      const sEnd = s.exited_on ?? OPEN_END;
      const latestStart = input.entered_on > startOf(s) ? input.entered_on : startOf(s);
      return latestStart < (end < sEnd ? end : sEnd);
    });
    if (hit) {
      throw new ApiError('crossing.stay_overlaps', { entered: hit.entered_on ?? '', exited: hit.exited_on ?? '' });
    }
  }

  /** Stays newest first, an open one first; inside the EU follows an open stay, and with it the cabin's EU button. */
  private syncStays(): void {
    const startOf = (s: EuStay): Day => s.entered_on ?? s.exited_on ?? '';
    this.data.schengen.stays.sort((a, b) => Number(b.open) - Number(a.open) || startOf(b).localeCompare(startOf(a)));
    const inEu = this.data.schengen.stays.some((s) => s.open);
    this.data.schengen.in_eu = inEu;
    this.data.cabin.in_eu = inEu;
    this.data.cabin.can_enter_eu = !inEu && this.data.active !== null;
  }

  /** The border button as the server keeps it in stays: an entry opens one, an exit closes the open one, with `H:i`. */
  private borderStay(direction: CrossingDirection): void {
    const at = this.now();
    if (direction === 'enter') {
      const ulid = this.nextUlid('EUSN');
      this.data.schengen.stays.push({
        ulid, entered_on: homeDay(at), exited_on: null, entered_time: homeTime(at), exited_time: null,
        open: true, days: 1, past_window: false, can_change_entry: false, can_change_exit: false, can_remove: false,
      });
      this.data.stayAdded[ulid] = at.toISOString();
    } else {
      const open = this.data.schengen.stays.find((s) => s.open);
      if (open) {
        Object.assign(open, { exited_on: homeDay(at), exited_time: homeTime(at), open: false });
      }
    }
    this.syncStays();
  }

  /**
   * A crossing the driver just recorded: undoable (the server allows its own fresh crossings). The border button
   * stamps the phone's zone; a typed-in crossing has none (as on the web).
   */
  private pushCrossing(direction: CrossingDirection, at: string, timezone: string | null): Ulid {
    const crossing: EuCrossing = { ulid: this.nextUlid('EUCX'), direction, occurred_at: at, occurred_timezone: timezone, can_undo: true };
    this.data.schengen.crossings = [...this.data.schengen.crossings, crossing].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
    return crossing.ulid;
  }

  /**
   * Bookkeeping the server does after any crossing change: inside or outside the EU follows the newest crossing,
   * and with it the add options and the cabin's EU button (shown only with a trip on the road). `days_used`
   * stays as it was — the mock does not count days.
   */
  private syncEuPosition(): void {
    const newest = this.data.schengen.crossings.reduce<EuCrossing | null>((latest, c) => (latest === null || c.occurred_at > latest.occurred_at ? c : latest), null);
    const inEu = newest?.direction === 'enter';
    this.data.schengen.in_eu = inEu;
    this.data.schengen.add_options = inEu ? ['stay', 'exit'] : ['stay', 'enter'];
    this.data.cabin.in_eu = inEu;
    this.data.cabin.can_enter_eu = !inEu && this.data.active !== null;
  }

  recordBorderCrossing(direction: CrossingDirection): Promise<void> {
    return this.act(() => {
      this.pushCrossing(direction, this.iso(), 'Europe/Belgrade');
      this.syncEuPosition();
      this.borderStay(direction);
    });
  }

  addCrossing(input: NewCrossing): Promise<void> {
    return this.act(() => {
      if (input.kind === 'stay') {
        const entry = this.pushCrossing('enter', input.entered_at, null);
        const exit = this.pushCrossing('exit', input.exited_at, null);
        this.data.stays = [...this.data.stays, [entry, exit]];
      } else {
        this.pushCrossing(input.direction, input.at, null);
      }
      this.syncEuPosition();
    });
  }

  /** The crossings an undo removes: both halves of a stay added together, otherwise the one crossing. */
  private removalPlan(ulid: Ulid): EuCrossing[] {
    const stay = this.data.stays.find((pair) => pair.includes(ulid));
    const ulids = stay ?? [ulid];
    return this.data.schengen.crossings.filter((c) => ulids.includes(c.ulid));
  }

  crossingRemovalPlan(ulid: Ulid): Promise<EuCrossing[]> {
    return this.read(() => this.removalPlan(ulid));
  }

  undoCrossing(ulid: Ulid): Promise<void> {
    return this.act(() => {
      const plan = this.removalPlan(ulid);
      if (plan.length === 0) {
        throw new ApiError('unknown');
      }
      if (plan.some((c) => !c.can_undo)) {
        throw new ApiError('crossing.undo_expired');
      }
      const removed = plan.map((c) => c.ulid);
      this.data.schengen.crossings = this.data.schengen.crossings.filter((c) => !removed.includes(c.ulid));
      this.data.stays = this.data.stays.filter((pair) => !pair.some((id) => removed.includes(id)));
      this.syncEuPosition();
    });
  }

  addStay(input: StayInput): Promise<void> {
    return this.act(() => {
      this.checkStay(input, null);
      const ulid = this.nextUlid('EUSN');
      this.data.schengen.stays.push({
        ulid, entered_on: input.entered_on, exited_on: input.exited_on, entered_time: null, exited_time: null,
        open: input.exited_on === null, days: null, past_window: false, can_change_entry: false, can_change_exit: false, can_remove: false,
      });
      this.data.stayAdded[ulid] = this.iso();
      this.syncStays();
    });
  }

  /** The stay as the driver sees it now, with its rights; `not_found` for an unknown one (another driver's: 404). */
  private stayOrFail(ulid: Ulid): EuStay {
    const stay = this.staysNow().find((s) => s.ulid === ulid);
    if (!stay) {
      throw new ApiError('not_found');
    }
    return stay;
  }

  changeStay(ulid: Ulid, input: StayInput): Promise<void> {
    return this.act(() => {
      const now = this.stayOrFail(ulid);
      const entryChanged = input.entered_on !== now.entered_on;
      const exitChanged = input.exited_on !== now.exited_on;
      if ((entryChanged && !now.can_change_entry) || (exitChanged && !now.can_change_exit)) {
        throw new ApiError('crossing.undo_expired');
      }
      this.checkStay(input, ulid);
      const stay = this.data.schengen.stays.find((s) => s.ulid === ulid);
      Object.assign(stay!, {
        entered_on: input.entered_on, exited_on: input.exited_on, open: input.exited_on === null,
        entered_time: entryChanged ? null : now.entered_time, exited_time: exitChanged ? null : now.exited_time,
      });
      this.syncStays();
    });
  }

  removeStay(ulid: Ulid): Promise<void> {
    return this.act(() => {
      if (!this.stayOrFail(ulid).can_remove) {
        throw new ApiError('crossing.undo_expired');
      }
      this.data.schengen.stays = this.data.schengen.stays.filter((s) => s.ulid !== ulid);
      this.syncStays();
    });
  }

  company(): Promise<Company | null> {
    return this.read(() => this.data.company);
  }

  myVehicles(): Promise<MyVehicles> {
    return this.read(() => this.data.vehicles);
  }

  companyRequests(): Promise<CompanyRequest[]> {
    return this.read(() => this.data.requests);
  }

  acceptRequest(ulid: Ulid): Promise<void> {
    return this.act(() => {
      const request = this.data.requests.find((r) => r.ulid === ulid);
      if (!request) {
        throw new ApiError('request.unavailable');
      }
      if (this.data.company) {
        throw new ApiError('request.leave_company_first');
      }
      this.data.company = request.company;
      this.data.cabin.dispatcher_phone = request.company.phone;
      this.data.requests = this.data.requests.filter((r) => r.ulid !== ulid);
    });
  }

  declineRequest(ulid: Ulid): Promise<void> {
    return this.act(() => {
      this.data.requests = this.data.requests.filter((r) => r.ulid !== ulid);
    });
  }

  /** Leaving unassigns the driver's vehicles and takes the dispatcher's phone with the company. */
  leaveCompany(): Promise<void> {
    return this.act(() => {
      this.data.company = null;
      this.data.vehicles = { truck: null, trailer: null };
      this.data.cabin.dispatcher_phone = null;
    });
  }

  notifications(): Promise<AppNotification[]> {
    return this.read(() => this.data.notifications);
  }

  markNotificationRead(id: Uuid): Promise<void> {
    return this.act(() => {
      const notification = this.data.notifications.find((n) => n.ulid === id);
      if (notification) {
        notification.read_at = this.iso();
      }
    });
  }
}
