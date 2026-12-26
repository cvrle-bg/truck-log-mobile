import type {
  AppNotification, Cargo, Company, CompanyRequest, Day, Driver, EuCrossing, EuStay, MyVehicles, PauseKind,
  Pdfjs, Schengen, Tracking, Trip, TripStatus, TripStop, Ulid, Uuid, Vehicle,
} from '../../types';

export interface ScenarioData {
  driver: Driver;
  cabin: { dispatcher_phone: string | null; in_eu: boolean; can_enter_eu: boolean };
  active: Trip | null;
  planned: Trip[];
  /** place_name a status gets when it is reached, by status ulid */
  places: Record<Ulid, string | null>;
  /** Entry and exit of a stay added together: undoing either removes both (the server's removal plan). */
  stays: [entry: Ulid, exit: Ulid][];
  /** When the driver added or last changed a stay (`schengen.stays`, TL-015): the 15 minutes they may undo it. */
  stayAdded: Record<Ulid, string>;
  pauseKinds: PauseKind[];
  schengen: Schengen;
  company: Company | null;
  vehicles: MyVehicles;
  requests: CompanyRequest[];
  notifications: AppNotification[];
}

/** The tracking settings the server sends with the cabin (task 18 uses them), played back. */
export const MOCK_TRACKING: Tracking = { pause_speed_kmh: 30, pause_sustain_min: 3, driver_repeat_min: 5, owner_after_min: 10, static_fence_m: 1000 };
/** The pdf.js pins the server sends with the cabin; empty until task 18 decides. */
export const MOCK_PDFJS: Pdfjs = { module_url: '', worker_url: '', module_sha384: '', worker_sha384: '' };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const ago = (now: Date, ms: number): string => new Date(now.getTime() - ms).toISOString();
export const minutesAgo = (now: Date, minutes: number): string => ago(now, minutes * MINUTE);
export const hoursAgo = (now: Date, hours: number): string => ago(now, hours * HOUR);
export const daysAgo = (now: Date, days: number): string => ago(now, days * DAY);

/** Deterministic 26-character ULID-shaped id, readable in tests. */
export function uid(tag: string, n = 0): Ulid {
  return `01K${tag.toUpperCase()}${String(n).padStart(2, '0')}`.padEnd(26, '0').slice(0, 26);
}

/** Deterministic UUID for the n-th mock notification (the server's notification ids are UUIDs). */
export function notificationId(n: number): Uuid {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function zoneOffsetMs(at: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(at))
      .map((p) => [p.type, Number(p.value)]),
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(at / 1000) * 1000;
}

/** Tomorrow at the given local hour in the given IANA zone, as an ISO instant. */
export function tomorrowAt(now: Date, timeZone: string, hour: number): string {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now)
    .split('-')
    .map(Number);
  const guess = Date.UTC(y, m - 1, d + 1, hour, 0, 0);
  return new Date(guess - zoneOffsetMs(guess, timeZone)).toISOString();
}

const dateOnly = (iso: string): string => iso.slice(0, 10);

const HOME_ZONE = 'Europe/Belgrade';

/** The calendar day of an instant on the home clock, `YYYY-MM-DD` (the server counts EU days there). */
export function homeDay(at: Date): Day {
  return new Intl.DateTimeFormat('en-CA', { timeZone: HOME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The border button's clock time `H:i` on the home clock (the mock's phones are all in Belgrade). */
export function homeTime(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: HOME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
}

/** Days from `from` to `to`, both counted (in and out on one day = 1), as the server counts a stay. */
export function stayDays(from: Day, to: Day): number {
  const utc = (day: Day) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return Math.round((utc(to) - utc(from)) / DAY) + 1;
}

/** Old stays typed in long ago, newest first: one `[enteredDaysAgo, exitedDaysAgo]` pair each, nothing changeable. */
export function stays(now: Date, pairs: [entered: number, exited: number][] = [[150, 131], [100, 81], [47, 10]]): EuStay[] {
  return pairs
    .map(([entered, exited], i): EuStay => {
      const entered_on = homeDay(new Date(daysAgo(now, entered)));
      const exited_on = homeDay(new Date(daysAgo(now, exited)));
      return {
        ulid: uid('EUST', i + 1), entered_on, exited_on, entered_time: null, exited_time: null, open: false,
        days: stayDays(entered_on, exited_on), past_window: false, can_change_entry: false, can_change_exit: false, can_remove: false,
      };
    })
    .reverse();
}

export const COMPANY: Company = {
  ulid: uid('COMP', 1), name: 'Petrović Transport d.o.o.', phone: '+381 11 123 4567',
  address: 'Bulevar Oslobođenja 120', city: 'Beograd', country: 'Srbija',
};

export const OTHER_COMPANIES: Company[] = [
  { ulid: uid('COMP', 2), name: 'Jovanović Logistika d.o.o.', phone: '+381 21 555 0182', address: 'Futoška 45', city: 'Novi Sad', country: 'Srbija' },
  { ulid: uid('COMP', 3), name: 'Balkan Cargo d.o.o.', phone: '+381 24 600 411', address: 'Segedinski put 18', city: 'Subotica', country: 'Srbija' },
];

export const DRIVER: Driver = { ulid: uid('DRVR', 1), name: 'Marko Petrović', email: 'marko.petrovic@petrovic-transport.rs', locale: 'sr' };

const TRUCK: Vehicle = { ulid: uid('VEHC', 1), name: 'MAN TGX 18.510', registration_plate: 'BG 1234-AB' };
const TRAILER: Vehicle = { ulid: uid('VEHC', 2), name: 'Schmitz Cargobull', registration_plate: 'BG 567-PR' };
const OTHER_TRUCK: Vehicle = { ulid: uid('VEHC', 3), name: 'Volvo FH 500', registration_plate: 'BG 9876-CD' };

export const STATUS_TEMPLATE: { name: string; kind_code: TripStatus['kind_code'] }[] = [
  { name: 'Utovar', kind_code: 'loading' },
  { name: 'U tranzitu', kind_code: 'in_transit' },
  { name: 'Na granici', kind_code: 'at_border' },
  { name: 'Prošao granicu', kind_code: 'in_transit' },
  { name: 'Istovar', kind_code: 'unloading' },
  { name: 'Isporučeno', kind_code: 'unloaded' },
];

/** Statuses of a trip; `reachedMinutesAgo[i]` marks the first statuses reached, with the place they were reached in. */
function buildStatuses(key: string, reached: { minutesAgo: number; place: string | null }[], now: Date): TripStatus[] {
  return STATUS_TEMPLATE.map((s, i) => ({
    ulid: uid(`${key}S`, i + 1),
    name: s.name,
    position: i + 1,
    kind_code: s.kind_code,
    reached_at: reached[i] ? minutesAgo(now, reached[i].minutesAgo) : null,
    reached_timezone: reached[i] ? 'Europe/Belgrade' : null,
    place_name: reached[i]?.place ?? null,
  }));
}

function stop(key: string, n: number, type: TripStop['type'], s: Omit<TripStop, 'ulid' | 'type' | 'sequence'>): TripStop {
  return { ulid: uid(`${key}P`, n), type, sequence: n, ...s };
}

interface TripInput {
  key: string; n: number; name: string; reference: string; clientReference?: string; vehicle: Vehicle; trailer: Vehicle | null;
  stops: TripStop[]; cargo: Cargo; accepted: boolean; startBlock: Trip['start_block']; now: Date;
}

function plannedTrip(i: TripInput): Trip {
  const statuses = buildStatuses(i.key, [], i.now);
  return {
    ulid: uid(i.key, i.n), name: i.name, reference: i.reference, client_reference: i.clientReference ?? null, vehicle: i.vehicle, trailer: i.trailer,
    is_active: false, completed_at: null, accepted_at: i.accepted ? hoursAgo(i.now, 5) : null,
    statuses, stops: i.stops, cargo: i.cargo, cmr: null, open_pause: null,
    next_status_ulid: null, current_status_ulid: null, cmr_required_to_complete: false, can_complete: false, start_block: i.startBlock,
  };
}

export function noviSadBec(now: Date, startBlock: Trip['start_block'] = null): Trip {
  return plannedTrip({
    key: 'NSBC', n: 1, name: 'Novi Sad → Beč', reference: 'TR-2026-0151', vehicle: TRUCK, trailer: TRAILER, accepted: false, startBlock, now,
    stops: [
      stop('NSBC', 1, 'pickup', { company: 'Hemofarm a.d.', country: 'Srbija', city: 'Novi Sad', address: 'Industrijska zona bb', appointment_at: tomorrowAt(now, 'Europe/Belgrade', 14), timezone: 'Europe/Belgrade', coords: { lat: 45.2671, lng: 19.8335 } }),
      stop('NSBC', 2, 'dropoff', { company: 'Wiener Logistik GmbH', country: 'Austrija', city: 'Beč', address: 'Donau-City-Straße 7', appointment_at: tomorrowAt(new Date(now.getTime() + DAY), 'Europe/Vienna', 10), timezone: 'Europe/Vienna', coords: { lat: 48.2082, lng: 16.3738 } }),
    ],
    cargo: { goods_description: 'Farmaceutski proizvodi', package_count: 18, package_type: 'Euro palete', gross_weight_kg: 9600, volume_m3: 34, export_customs: 'Carinska ispostava Novi Sad', import_customs: 'Zollamt Wien', border_crossing: 'Horgoš – Röszke', instructions: 'Temperatura u prikolici 15–25 °C.' },
  });
}

export function suboticaBudimpesta(now: Date, startBlock: Trip['start_block']): Trip {
  return plannedTrip({
    key: 'SUBP', n: 1, name: 'Subotica → Budimpešta', reference: 'TR-2026-0153', vehicle: TRUCK, trailer: TRAILER, accepted: true, startBlock, now,
    stops: [
      stop('SUBP', 1, 'pickup', { company: 'Žitoprodukt d.o.o.', country: 'Srbija', city: 'Subotica', address: 'Segedinski put 94', appointment_at: tomorrowAt(now, 'Europe/Belgrade', 9), timezone: 'Europe/Belgrade', coords: { lat: 46.1, lng: 19.6676 } }),
      stop('SUBP', 2, 'dropoff', { company: 'Magyar Malom Kft.', country: 'Mađarska', city: 'Budimpešta', address: 'Soroksári út 158', appointment_at: tomorrowAt(now, 'Europe/Budapest', 15), timezone: 'Europe/Budapest', coords: { lat: 47.4979, lng: 19.0402 } }),
    ],
    cargo: { goods_description: 'Brašno u džakovima', package_count: 22, package_type: 'Palete', gross_weight_kg: 21000, volume_m3: 60, export_customs: 'Carinska ispostava Subotica', import_customs: 'NAV Budapest', border_crossing: 'Kelebija – Tompa', instructions: null },
  });
}

function nisSofija(now: Date): Trip {
  return plannedTrip({
    key: 'NISS', n: 1, name: 'Niš → Sofija', reference: 'TR-2026-0157', clientReference: '5931087', vehicle: OTHER_TRUCK, trailer: null, accepted: true,
    startBlock: { code: 'trip.not_behind_truck', params: { plate: 'BG 9876-CD' } }, now,
    stops: [
      stop('NISS', 1, 'pickup', { company: 'Gumins d.o.o.', country: 'Srbija', city: 'Niš', address: 'Bulevar Nikole Tesle 70', appointment_at: tomorrowAt(new Date(now.getTime() + DAY), 'Europe/Belgrade', 8), timezone: 'Europe/Belgrade', coords: { lat: 43.3209, lng: 21.8958 } }),
      stop('NISS', 2, 'dropoff', { company: 'Trakia Auto Parts EOOD', country: 'Bugarska', city: 'Sofija', address: 'bul. Tsarigradsko shose 115', appointment_at: tomorrowAt(new Date(now.getTime() + DAY), 'Europe/Sofia', 15), timezone: 'Europe/Sofia', coords: { lat: 42.6977, lng: 23.3219 } }),
    ],
    cargo: { goods_description: 'Gume za putnička vozila', package_count: 33, package_type: 'Palete', gross_weight_kg: 12500, volume_m3: 82, export_customs: 'Carinska ispostava Niš', import_customs: 'Agencija Mitnici Sofija', border_crossing: 'Gradina – Kalotina', instructions: 'Preuzimanje na rampi 2.' },
  });
}

/** The active Beograd → München trip; `reachedMinutesAgo` is one entry per status that is already reached. */
export function activeTrip(now: Date, reachedMinutesAgo: number[], places: (string | null)[]): Trip {
  const statuses = buildStatuses('BGMU', reachedMinutesAgo.map((m, i) => ({ minutesAgo: m, place: places[i] ?? null })), now);
  const reachedCount = reachedMinutesAgo.length;
  return {
    ulid: uid('BGMU', 1), name: 'Beograd → München', reference: 'TR-2026-0142', client_reference: '6046059', vehicle: TRUCK, trailer: TRAILER,
    is_active: true, completed_at: null, accepted_at: daysAgo(now, 2), statuses,
    stops: [
      stop('BGMU', 1, 'pickup', { company: 'Auto Delovi Srbija d.o.o.', country: 'Srbija', city: 'Beograd', address: 'Autoput za Zagreb 22', appointment_at: hoursAgo(now, 11), timezone: 'Europe/Belgrade', coords: { lat: 44.8125, lng: 20.4012 } }),
      stop('BGMU', 2, 'dropoff', { company: 'Bayerische Motoren Teile GmbH', country: 'Nemačka', city: 'München', address: 'Lilienthalallee 40', appointment_at: tomorrowAt(now, 'Europe/Berlin', 8), timezone: 'Europe/Berlin', coords: { lat: 48.19, lng: 11.59 } }),
    ],
    cargo: {
      goods_description: 'Auto delovi na paletama', package_count: 24, package_type: 'EUR palete', gross_weight_kg: 18400, volume_m3: 76,
      export_customs: 'Carinska ispostava Beograd – terminal Ostružnica', import_customs: 'Zollamt München', border_crossing: 'Batrovci – Bajakovo',
      instructions: 'Javiti se na rampu 4. Obavezni prsluk i cipele.',
    },
    cmr: null, open_pause: null,
    current_status_ulid: reachedCount > 0 ? statuses[reachedCount - 1].ulid : null,
    next_status_ulid: statuses[reachedCount]?.ulid ?? null,
    cmr_required_to_complete: true, can_complete: reachedCount === statuses.length, start_block: null,
  };
}

/**
 * Old crossings, one `[enteredDaysAgo, exitedDaysAgo]` pair per stay. Each stay counts every calendar day from
 * entry to exit, both included: (150→131) 20 + (100→81) 20 + (47→10) 38 = 78 days in the 180-day window.
 */
export function crossings(now: Date, stays: [entered: number, exited: number][] = [[150, 131], [100, 81], [47, 10]]): EuCrossing[] {
  const c = (n: number, direction: EuCrossing['direction'], days: number): EuCrossing => ({
    ulid: uid('EUCR', n), direction, occurred_at: daysAgo(now, days), occurred_timezone: 'Europe/Belgrade', can_undo: false,
  });
  return stays.flatMap(([entered, exited], i) => [c(i * 2 + 1, 'enter', entered), c(i * 2 + 2, 'exit', exited)]);
}

export function schengen(now: Date): Schengen {
  return {
    days_used: 78, days_remaining: 12, limit_days: 90, level: 'watch', in_eu: false,
    window_start: dateOnly(daysAgo(now, 179)), window_end: dateOnly(now.toISOString()),
    stays: stays(now), crossings: crossings(now), add_options: ['stay', 'enter'],
  };
}

export const PAUSE_KINDS: PauseKind[] = [
  { code: 'break', name: 'Pauza', limit_minutes: 45, alerts_on_movement: true },
  { code: 'daily_rest', name: 'Dnevni odmor', limit_minutes: 660, alerts_on_movement: true },
  { code: 'weekly_rest', name: 'Nedeljni odmor', limit_minutes: 2700, alerts_on_movement: true },
  { code: 'fuel_food', name: 'Gorivo / hrana', limit_minutes: 30, alerts_on_movement: true },
  { code: 'breakdown', name: 'Kvar', limit_minutes: null, alerts_on_movement: false },
  { code: 'towed', name: 'Na šlepu', limit_minutes: null, alerts_on_movement: false },
];

export function requests(now: Date, companies: Company[]): CompanyRequest[] {
  return companies.map((company, i) => ({ ulid: uid('RQST', i + 1), company, requested_at: hoursAgo(now, 3 + i * 20) }));
}

/** Where each status of a trip is reached, in status order (the server's reverse geocoding, played back). */
export function placesFor(trip: Trip, names: (string | null)[]): Record<Ulid, string | null> {
  return Object.fromEntries(trip.statuses.map((status, i) => [status.ulid, names[i] ?? null]));
}

export function buildNotifications(now: Date, noviSad: Trip, active: Trip): AppNotification[] {
  return [
    { ulid: notificationId(1), kind: 'trip_assigned', title: 'Nova tura', body: 'Dodeljena vam je tura Novi Sad → Beč. Potvrdite je u aplikaciji.', target: { screen: 'planned', trip_ulid: noviSad.ulid }, created_at: minutesAgo(now, 25), read_at: null },
    { ulid: notificationId(2), kind: 'status_check', title: 'Gde ste?', body: `Ažurirajte status ture ${active.name}.`, target: { screen: 'trip', trip_ulid: active.ulid }, created_at: hoursAgo(now, 2), read_at: null },
    { ulid: notificationId(3), kind: 'vehicle_assigned', title: 'Novo vozilo', body: 'Dodeljen vam je kamion MAN TGX 18.510 (BG 1234-AB).', target: { screen: 'vehicles' }, created_at: daysAgo(now, 3), read_at: daysAgo(now, 3) },
    { ulid: notificationId(4), kind: 'driver_requested', title: 'Zahtev prevoznika', body: 'Jovanović Logistika d.o.o. želi da vas doda kao vozača.', target: { screen: 'requests' }, created_at: daysAgo(now, 4), read_at: daysAgo(now, 4) },
    { ulid: notificationId(5), kind: 'trip_cancelled', title: 'Tura otkazana', body: 'Tura Kragujevac → Zagreb je otkazana.', target: null, created_at: daysAgo(now, 6), read_at: daysAgo(now, 5) },
  ];
}

export function buildBase(now: Date): ScenarioData {
  const active = activeTrip(now, [600, 480, 40], ['Beograd', 'Srbija', 'Srbija']);
  const alreadyActive = { code: 'trip.already_active' as const, params: {} };
  const planned = [noviSadBec(now, alreadyActive), suboticaBudimpesta(now, alreadyActive), nisSofija(now)];
  const places: Record<Ulid, string | null> = {
    [active.statuses[3].ulid]: null,
    [active.statuses[4].ulid]: 'München',
    [active.statuses[5].ulid]: 'München',
    ...placesFor(planned[0], ['Novi Sad', 'Srbija', 'Horgoš', 'Mađarska', 'Beč', 'Beč']),
    ...placesFor(planned[1], ['Subotica', 'Srbija', 'Kelebija', 'Mađarska', 'Budimpešta', 'Budimpešta']),
    ...placesFor(planned[2], ['Niš', 'Srbija', 'Gradina', 'Bugarska', 'Sofija', 'Sofija']),
  };
  return {
    driver: { ...DRIVER },
    cabin: { dispatcher_phone: COMPANY.phone, in_eu: false, can_enter_eu: true },
    active, planned, places, stays: [], stayAdded: {},
    pauseKinds: PAUSE_KINDS.map((k) => ({ ...k })),
    schengen: schengen(now),
    company: { ...COMPANY },
    vehicles: { truck: { ...TRUCK }, trailer: { ...TRAILER } },
    requests: requests(now, [OTHER_COMPANIES[0]]),
    notifications: buildNotifications(now, planned[0], active),
  };
}
