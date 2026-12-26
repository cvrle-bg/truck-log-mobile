import type { ErrorCode } from './errors';

export type Ulid = string;
export type Uuid = string; // the notification id: a UUID, though the server keeps it under the key `ulid`
export type Iso = string; // ISO-8601 UTC
export type Coords = { lat: number; lng: number };
export type StatusKindCode = 'awaiting_loading' | 'loading' | 'loaded' | 'in_transit' | 'at_border' | 'awaiting_unloading' | 'unloading' | 'unloaded';
export interface TripStatus { ulid: Ulid; name: string; position: number; kind_code: StatusKindCode | null; reached_at: Iso | null; reached_timezone: string | null; place_name: string | null }
export interface TripStop { ulid: Ulid; type: 'pickup' | 'waypoint' | 'dropoff'; sequence: number; company: string; country: string; city: string; address: string; appointment_at: Iso | null; timezone: string | null; coords: Coords | null }
export interface Vehicle { ulid: Ulid; name: string; registration_plate: string }
export interface DocumentFile { ulid: Ulid; type: 'cmr'; file_name: string; mime: string; uploaded_at: Iso }
export type PauseKindCode = 'break' | 'daily_rest' | 'weekly_rest' | 'fuel_food' | 'breakdown' | 'towed';
/** Which end of a pause a position belongs to. */
export type PausePoint = 'start' | 'end';
export interface PauseKind { code: PauseKindCode; name: string; limit_minutes: number | null; alerts_on_movement: boolean }
export interface TripPause { ulid: Ulid; kind_code: PauseKindCode; started_at: Iso; ended_at: Iso | null; limit_minutes: number | null }
/** Where and when the truck started to drive during a pause (speed in whole km/h). */
export interface MovementReport { detectedAt: Iso; coords: Coords; speedKmh: number }
export interface Cargo { goods_description: string | null; package_count: number | null; package_type: string | null; gross_weight_kg: number | null; volume_m3: number | null; export_customs: string | null; import_customs: string | null; border_crossing: string | null; instructions: string | null }
export interface ApiErrorBody { code: ErrorCode; params: Record<string, string> }
export interface Trip {
  ulid: Ulid; name: string; reference: string; vehicle: Vehicle | null; trailer: Vehicle | null;
  /** The forwarder's order number; null without an order. Optional: a server before TL-009 does not send it. */
  client_reference?: string | null;
  is_active: boolean; completed_at: Iso | null; accepted_at: Iso | null;
  statuses: TripStatus[]; stops: TripStop[]; cargo: Cargo; cmr: DocumentFile | null; open_pause: TripPause | null;
  next_status_ulid: Ulid | null; current_status_ulid: Ulid | null; // computed by the server
  cmr_required_to_complete: boolean; can_complete: boolean; start_block: ApiErrorBody | null; // computed by the server
}
/** `static_fence_m`: the server still sends it for older app versions; this one no longer uses it (TM-009), so it may go. */
export interface Tracking { pause_speed_kmh: number; pause_sustain_min: number; driver_repeat_min: number; owner_after_min: number; static_fence_m?: number }
/** The server's pdf.js pins. The app ships its own pdf.js and ignores them; the server may send them or not. */
export interface Pdfjs { module_url: string; worker_url: string; module_sha384: string; worker_sha384: string }
export interface Cabin {
  active: Trip | null; planned_total: number; awaiting_answer: number; dispatcher_phone: string | null;
  in_eu: boolean; can_enter_eu: boolean; can_exit_eu: boolean; pdfjs?: Pdfjs; tracking: Tracking;
}
export type CrossingDirection = 'enter' | 'exit';
export interface EuCrossing { ulid: Ulid; direction: CrossingDirection; occurred_at: Iso; occurred_timezone: string | null; can_undo: boolean }
export type SchengenLevel = 'clear' | 'watch' | 'tight' | 'over';
/** A calendar day `YYYY-MM-DD` on the home clock (Europe/Belgrade). Never parsed into a `Date` in the phone's zone. */
export type Day = string;
/**
 * A stay in the EU as the web lists it (TL-015). `entered_on` is null for an old exit without an entry, `exited_on`
 * while still in the EU (`open`, always first). The times are the server's ready `H:i`, on the clock of the place where
 * the border button was pressed; null for a typed-in day. `days` is the server's count (null: not shown).
 */
export interface EuStay {
  ulid: Ulid; entered_on: Day | null; exited_on: Day | null; entered_time: string | null; exited_time: string | null;
  open: boolean; days: number | null; past_window: boolean; can_change_entry: boolean; can_change_exit: boolean; can_remove: boolean;
}
/** A stay to add or the new days of one; `exited_on` is always sent (null: still in the EU). */
export interface StayInput { entered_on: Day; exited_on: Day | null }
export interface Schengen { days_used: number; days_remaining: number; limit_days: number; level: SchengenLevel; in_eu: boolean; window_start: Day; window_end: Day; stays: EuStay[]; crossings: EuCrossing[]; add_options: ('stay' | CrossingDirection)[] }
export type NewCrossing = { kind: 'stay'; entered_at: Iso; exited_at: Iso } | { kind: 'single'; direction: CrossingDirection; at: Iso };
export interface Company { ulid: Ulid; name: string; phone: string; address: string; city: string; country: string }
export interface MyVehicles { truck: Vehicle | null; trailer: Vehicle | null }
export interface Driver { ulid: Ulid; name: string; email: string; locale: 'sr' | 'en' | null }
export interface CompanyRequest { ulid: Ulid; company: Company; requested_at: Iso }
export type NotificationKind = 'trip_assigned' | 'trip_cancelled' | 'trip_completed' | 'vehicle_assigned' | 'status_check' | 'driver_requested' | 'bond_ended';
export interface AppNotification { ulid: Uuid; kind: NotificationKind; title: string; body: string; target: { screen: 'trip' | 'planned' | 'requests' | 'vehicles'; trip_ulid?: Ulid } | null; created_at: Iso; read_at: Iso | null }
/** The types the server serves a CMR as; the viewer shows exactly these. */
export type CmrMime = 'application/pdf' | 'image/jpeg' | 'image/png';
/** The CMR file held in memory only (never written to disk). */
export interface CmrFile { mime: CmrMime; base64: string }
export interface LocalFile { uri: string; name: string; mime: string }

/** What the first sign-in step returns: a session, or a challenge to answer with an authenticator or recovery code. */
export type LoginResult = { kind: 'signed_in'; driver: Driver } | { kind: 'two_factor'; challenge: string };

/** The second sign-in step: a code from the authenticator app, or a recovery code. */
export type TwoFactorAnswer = { code: string } | { recovery_code: string };
