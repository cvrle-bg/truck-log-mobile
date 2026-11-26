import type { Api } from '../Api';
import { ApiError } from '../errors';
import type {
  AppNotification, Cabin, Company, CompanyRequest, Coords, CrossingDirection, Driver, EuCrossing, LocalFile,
  MyVehicles, NewCrossing, NotificationPrefs, PauseKind, PauseKindCode, Schengen, Trip, TripPause, TripStatus, Ulid,
} from '../types';
import { SCENARIOS, type ScenarioData, type ScenarioId } from './scenarios';

export interface MockApiOptions {
  scenario: ScenarioId;
  now?: () => Date;
  latencyMs?: number;
}

const DEFAULT_LATENCY_MS = 300;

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

  login(_email: string, password: string): Promise<Driver> {
    return this.act(() => {
      if (password === 'wrong') {
        throw new ApiError('auth.invalid');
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

  updateMe(input: { name: string; locale: 'sr' | 'en' | null }): Promise<Driver> {
    return this.act(() => {
      this.data.driver = { ...this.data.driver, name: input.name, locale: input.locale };
      return this.data.driver;
    });
  }

  cabin(): Promise<Cabin> {
    return this.read(() => ({
      active: this.data.active,
      planned_total: this.data.planned.length,
      awaiting_answer: this.data.planned.filter((t) => !t.accepted_at).length,
      dispatcher_phone: this.data.cabin.dispatcher_phone,
      in_eu: this.data.cabin.in_eu,
      can_enter_eu: this.data.cabin.can_enter_eu,
    }));
  }

  plannedTrips(): Promise<Trip[]> {
    return this.read(() => this.data.planned);
  }

  trip(ulid: Ulid): Promise<Trip> {
    return this.read(() => this.findTrip(ulid));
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
      trip.current_status_ulid = null;
      trip.next_status_ulid = trip.statuses[0]?.ulid ?? null;
      trip.cmr_required_to_complete = true;
      this.data.active = trip;
    });
  }

  advanceStatus(tripUlid: Ulid, expectedStatusUlid: Ulid): Promise<TripStatus> {
    return this.act(() => {
      const trip = this.activeTripOrFail(tripUlid);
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
      trip.open_pause = null;
      return status;
    });
  }

  sendStatusLocation(_tripUlid: Ulid, _statusUlid: Ulid, _coords: Coords): Promise<void> {
    return this.act(() => undefined);
  }

  completeTrip(ulid: Ulid, _cmr: LocalFile | null): Promise<void> {
    return this.act(() => {
      this.activeTripOrFail(ulid);
      this.data.active = null;
    });
  }

  pauseKinds(): Promise<PauseKind[]> {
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
    return this.read(() => this.data.schengen);
  }

  private pushCrossing(direction: CrossingDirection, at: string, canUndo: boolean): void {
    const crossing: EuCrossing = {
      ulid: this.nextUlid('EUCX'), direction, occurred_at: at, occurred_timezone: 'Europe/Belgrade', can_undo: canUndo,
    };
    this.data.schengen.crossings = [...this.data.schengen.crossings, crossing].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  }

  recordBorderCrossing(direction: CrossingDirection): Promise<void> {
    return this.act(() => {
      this.pushCrossing(direction, this.iso(), true);
      const inEu = direction === 'enter';
      this.data.schengen.in_eu = inEu;
      this.data.schengen.add_options = inEu ? ['stay', 'exit'] : ['stay', 'enter'];
      this.data.cabin.in_eu = inEu;
      this.data.cabin.can_enter_eu = !inEu;
    });
  }

  addCrossing(input: NewCrossing): Promise<void> {
    return this.act(() => {
      if (input.kind === 'stay') {
        this.pushCrossing('enter', input.entered_at, false);
        this.pushCrossing('exit', input.exited_at, false);
      } else {
        this.pushCrossing(input.direction, input.at, false);
      }
    });
  }

  crossingRemovalPlan(ulid: Ulid): Promise<EuCrossing[]> {
    return this.read(() => this.data.schengen.crossings.filter((c) => c.ulid === ulid));
  }

  undoCrossing(ulid: Ulid): Promise<void> {
    return this.act(() => {
      this.data.schengen.crossings = this.data.schengen.crossings.filter((c) => c.ulid !== ulid);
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
      this.data.company = request.company;
      this.data.requests = this.data.requests.filter((r) => r.ulid !== ulid);
    });
  }

  declineRequest(ulid: Ulid): Promise<void> {
    return this.act(() => {
      this.data.requests = this.data.requests.filter((r) => r.ulid !== ulid);
    });
  }

  leaveCompany(): Promise<void> {
    return this.act(() => {
      this.data.company = null;
    });
  }

  notifications(): Promise<AppNotification[]> {
    return this.read(() => this.data.notifications);
  }

  markNotificationRead(ulid: Ulid): Promise<void> {
    return this.act(() => {
      const notification = this.data.notifications.find((n) => n.ulid === ulid);
      if (notification) {
        notification.read_at = this.iso();
      }
    });
  }

  notificationPrefs(): Promise<NotificationPrefs> {
    return this.read(() => this.data.prefs);
  }

  setNotificationPrefs(p: NotificationPrefs): Promise<void> {
    return this.act(() => {
      this.data.prefs = { ...p };
    });
  }
}
