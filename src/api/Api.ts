import type {
  AppNotification, Cabin, CmrFile, Company, CompanyRequest, Coords, CrossingDirection, Driver, LocalFile,
  LoginResult, MovementReport, MyVehicles, PauseKind, PauseKindCode, PausePoint, Schengen, StayInput, Trip, TripPause, TripStatus, TwoFactorAnswer, Ulid, Uuid,
} from './types';

export interface Api {
  login(email: string, password: string): Promise<LoginResult>;
  /** The second step after a `two_factor` login result; `challenge` is the one it returned. */
  loginTwoFactor(challenge: string, answer: TwoFactorAnswer): Promise<Driver>;
  logout(): Promise<void>;
  /** Swaps the stored token for a fresh one when it is older than 3 days; rejects `auth.expired` when the server no longer accepts it. */
  refreshTokenIfDue(): Promise<void>;
  me(): Promise<Driver | null>;
  updateMe(input: { name: string }): Promise<Driver>;
  cabin(): Promise<Cabin>;
  plannedTrips(): Promise<Trip[]>;
  trip(ulid: Ulid): Promise<Trip>;
  acceptTrip(ulid: Ulid): Promise<void>;
  rejectTrip(ulid: Ulid, reason: string): Promise<void>;
  startTrip(ulid: Ulid): Promise<void>;
  advanceStatus(tripUlid: Ulid, expectedStatusUlid: Ulid): Promise<TripStatus>;
  sendStatusLocation(tripUlid: Ulid, statusUlid: Ulid, coords: Coords): Promise<void>;
  completeTrip(ulid: Ulid, cmr: LocalFile | null): Promise<void>;
  /** The trip's CMR file; rejects `not_found` when it has none, `unknown` when the answer is not a PDF or image. */
  cmrFile(tripUlid: Ulid): Promise<CmrFile>;
  /** Every kind of pause, with the limits of that trip. */
  pauseKinds(tripUlid: Ulid): Promise<PauseKind[]>;
  startPause(tripUlid: Ulid, kind: PauseKindCode): Promise<TripPause>;
  endPause(tripUlid: Ulid): Promise<void>;
  /** Where the pause started or ended; `end` is accepted only after the pause was ended. */
  sendPauseLocation(tripUlid: Ulid, pauseUlid: Ulid, point: PausePoint, coords: Coords): Promise<void>;
  /** The truck drove during the pause; the server keeps the first report of a pause and alerts the owner later. */
  reportMovement(tripUlid: Ulid, pauseUlid: Ulid, report: MovementReport): Promise<void>;
  /** The truck drove during a standing status (TL-019); a repeated report is accepted too. */
  reportStatusMovement(tripUlid: Ulid, statusUlid: Ulid, report: MovementReport): Promise<void>;
  schengen(): Promise<Schengen>;
  recordBorderCrossing(direction: CrossingDirection): Promise<void>;
  addStay(input: StayInput): Promise<void>;
  /** New days for a stay; `ulid` comes from `Schengen.stays`. */
  changeStay(ulid: Ulid, input: StayInput): Promise<void>;
  /** Removes the whole stay, entry and exit. */
  removeStay(ulid: Ulid): Promise<void>;
  company(): Promise<Company | null>;
  myVehicles(): Promise<MyVehicles>;
  companyRequests(): Promise<CompanyRequest[]>;
  acceptRequest(ulid: Ulid): Promise<void>;
  declineRequest(ulid: Ulid): Promise<void>;
  leaveCompany(): Promise<void>;
  notifications(): Promise<AppNotification[]>;
  markNotificationRead(id: Uuid): Promise<void>;
}
