import { ApiError } from '../errors';
import { MOVEMENT_STATUSES, MockApi } from '../mock/MockApi';
import { STANDING_STATUSES } from '@/features/tracking/rules';
import { CMR_SAMPLE_PDF_BASE64, CMR_SAMPLE_PNG_BASE64 } from '../mock/cmrSample';
import { MOCK_PDFJS, MOCK_TRACKING } from '../mock/scenarios/base';
import { SCENARIOS, type ScenarioId } from '../mock/scenarios';
import { markStatuses } from '@/test/markStatuses';

const NOW = new Date('2026-11-26T12:00:00Z');
const make = (scenario: ScenarioId = 'on_the_road') => new MockApi({ scenario, now: () => NOW, latencyMs: 0 });
const minutesBefore = (iso: string | null) => (iso ? Math.round((NOW.getTime() - new Date(iso).getTime()) / 60000) : null);

describe('scenarios', () => {
  it('has the five scenarios, each with a label', () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(['no_company', 'no_trip', 'on_the_road', 'pause_running', 'schengen_tight']);
    Object.values(SCENARIOS).forEach((s) => expect(s.label.length).toBeGreaterThan(0));
  });

  it('on_the_road: the Beograd to Munchen trip, three planned, 78 of 90 days, 2 unread notifications', async () => {
    const api = make();
    const cabin = await api.cabin();
    expect(cabin.active).toMatchObject({ name: 'Beograd → München', reference: 'TR-2026-0142', is_active: true, cmr_required_to_complete: true });
    expect(cabin.active?.vehicle).toMatchObject({ name: 'MAN TGX 18.510', registration_plate: 'BG 1234-AB' });
    expect(cabin.active?.trailer).toMatchObject({ registration_plate: 'BG 567-PR' });
    expect(cabin.active?.statuses.map((s) => s.name)).toEqual(['Utovar', 'U tranzitu', 'Na granici', 'Prošao granicu', 'Istovar', 'Isporučeno']);
    expect(cabin.active?.statuses.filter((s) => s.reached_at).length).toBe(3);
    expect(cabin.active?.statuses.map((s) => s.place_name).slice(0, 3)).toEqual(['Beograd', 'Srbija', 'Srbija']);
    expect(minutesBefore(cabin.active?.statuses[2].reached_at ?? null)).toBe(40);
    expect(cabin.active?.current_status_ulid).toBe(cabin.active?.statuses[2].ulid);
    expect(cabin.active?.next_status_ulid).toBe(cabin.active?.statuses[3].ulid);
    expect(cabin.active?.stops.map((s) => s.city)).toEqual(['Beograd', 'München']);
    expect(cabin.active?.stops[1].appointment_at).not.toBeNull();
    expect(cabin.active?.cargo.gross_weight_kg).toBe(18400);
    expect(cabin.active?.open_pause).toBeNull();
    expect(cabin).toMatchObject({ planned_total: 3, awaiting_answer: 1, in_eu: false, can_enter_eu: true });
    expect(cabin.dispatcher_phone).toBe('+381 11 123 4567');

    const planned = await api.plannedTrips();
    expect(planned.map((t) => t.name)).toEqual(['Novi Sad → Beč', 'Subotica → Budimpešta', 'Niš → Sofija']);
    expect(planned[0].accepted_at).toBeNull();
    expect(planned[1].start_block).toEqual({ code: 'trip.already_active', params: {} });
    expect(planned[2].vehicle?.registration_plate).toBe('BG 9876-CD');
    expect(planned[2].start_block).toEqual({ code: 'trip.not_behind_truck', params: { plate: 'BG 9876-CD' } });

    const schengen = await api.schengen();
    expect(schengen).toMatchObject({ days_used: 78, days_remaining: 12, limit_days: 90, level: 'watch', in_eu: false });
    expect(schengen.stays).toHaveLength(3);
    expect(schengen.stays.some((s) => s.open || s.can_remove)).toBe(false);

    expect((await api.company())?.name).toBe('Petrović Transport d.o.o.');
    expect(await api.myVehicles()).toMatchObject({ truck: { registration_plate: 'BG 1234-AB' }, trailer: { registration_plate: 'BG 567-PR' } });
    expect(await api.companyRequests()).toHaveLength(1);
    const notifications = await api.notifications();
    expect(notifications.map((n) => n.kind).sort()).toEqual(['driver_requested', 'status_check', 'trip_assigned', 'trip_cancelled', 'vehicle_assigned']);
    expect(notifications.filter((n) => !n.read_at)).toHaveLength(2);
    const kinds = await api.pauseKinds((await api.cabin()).active!.ulid);
    expect(kinds.map((k) => [k.code, k.name, k.limit_minutes, k.alerts_on_movement])).toEqual([
      ['break', 'Pauza', 45, true], ['daily_rest', 'Dnevni odmor', 660, true], ['weekly_rest', 'Nedeljni odmor', 2700, true],
      ['fuel_food', 'Gorivo / hrana', 30, true], ['breakdown', 'Kvar', null, false], ['towed', 'Na šlepu', null, false],
    ]);
    expect((await api.me())?.name).toBe('Marko Petrović');
  });

  it('no_trip: nothing active, Subotica trip is startable', async () => {
    const api = make('no_trip');
    const cabin = await api.cabin();
    expect(cabin.active).toBeNull();
    const planned = await api.plannedTrips();
    expect(planned.map((t) => t.name)).toEqual(['Novi Sad → Beč', 'Subotica → Budimpešta']);
    const subotica = planned[1];
    expect(subotica).toMatchObject({ start_block: null });
    expect(subotica.accepted_at).not.toBeNull();
    await api.startTrip(subotica.ulid);
    expect((await api.cabin()).active?.ulid).toBe(subotica.ulid);
  });

  it('pause_running: a Pauza open for 30 of 45 minutes (reminder due 5 minutes after opening)', async () => {
    const pause = (await make('pause_running').cabin()).active?.open_pause;
    expect(pause).toMatchObject({ kind_code: 'break', limit_minutes: 45, ended_at: null });
    expect(minutesBefore(pause?.started_at ?? null)).toBe(30);
  });

  it('schengen_tight: in the EU, 87 of 90, one open stay the driver may still remove', async () => {
    const api = make('schengen_tight');
    const schengen = await api.schengen();
    expect(schengen).toMatchObject({ level: 'tight', in_eu: true, days_used: 87, days_remaining: 3 });
    expect(schengen.stays.filter((s) => s.can_remove)).toEqual([expect.objectContaining({ open: true, exited_on: null })]);
    const cabin = await api.cabin();
    expect(cabin.in_eu).toBe(true);
    expect(cabin.active?.statuses[3]).toMatchObject({ name: 'Prošao granicu' });
    expect(cabin.active?.statuses[3].reached_at).not.toBeNull();
  });

  it('no_company: no company, no vehicles, no trips, two requests, no dispatcher phone', async () => {
    const api = make('no_company');
    expect(await api.company()).toBeNull();
    expect(await api.myVehicles()).toEqual({ truck: null, trailer: null });
    expect(await api.plannedTrips()).toEqual([]);
    expect(await api.companyRequests()).toHaveLength(2);
    const cabin = await api.cabin();
    expect(cabin).toMatchObject({ active: null, dispatcher_phone: null, planned_total: 0 });
  });
});

describe('MockApi actions', () => {
  it('advanceStatus marks the next status reached; the same call again is a double tap', async () => {
    const api = make();
    const trip = (await api.cabin()).active!;
    const next = trip.next_status_ulid!;
    const status = await api.advanceStatus(trip.ulid, next);
    expect(status.ulid).toBe(next);
    expect(status.reached_at).toBe(NOW.toISOString());
    const after = (await api.cabin()).active!;
    expect(after.statuses.find((s) => s.ulid === next)?.reached_at).toBe(NOW.toISOString());
    expect(after.current_status_ulid).toBe(next);
    expect(after.next_status_ulid).toBe(after.statuses[4].ulid);
    await expect(api.advanceStatus(trip.ulid, next)).rejects.toMatchObject({ code: 'trip.status_already_reached' });
  });

  it('advanceStatus fills the place name from the scenario and ends in no next status', async () => {
    const api = make();
    let trip = (await api.cabin()).active!;
    while (trip.next_status_ulid) {
      await api.advanceStatus(trip.ulid, trip.next_status_ulid);
      trip = (await api.cabin()).active!;
    }
    expect(trip.next_status_ulid).toBeNull();
    expect(trip.statuses[5].reached_at).not.toBeNull();
    expect(trip.statuses[5].place_name).toBe('München');
  });

  it('advanceStatus works without any location call, and sendStatusLocation resolves after it', async () => {
    const api = make();
    const trip = (await api.cabin()).active!;
    await api.advanceStatus(trip.ulid, trip.next_status_ulid!);
    await expect(api.sendStatusLocation(trip.ulid, trip.next_status_ulid!, { lat: 45.1, lng: 19.2 })).resolves.toBeUndefined();
  });

  it('reportMovement records each report of the running pause', async () => {
    const api = make('pause_running');
    const trip = (await api.cabin()).active!;
    const report = { detectedAt: '2026-12-05T10:00:00.000Z', coords: { lat: 45.1, lng: 19.2 }, speedKmh: 50 };

    await expect(api.reportMovement(trip.ulid, trip.open_pause!.ulid, report)).resolves.toBeUndefined();

    expect(api.movementReports).toEqual([{ tripUlid: trip.ulid, pauseUlid: trip.open_pause!.ulid, ...report }]);
  });

  it('reportMovement is refused when no pause runs', async () => {
    const api = make();
    const trip = (await api.cabin()).active!;

    await expect(api.reportMovement(trip.ulid, 'P1', { detectedAt: '2026-12-05T10:00:00.000Z', coords: { lat: 45.1, lng: 19.2 }, speedKmh: 50 })).rejects.toMatchObject({ code: 'pause.none_running' });
  });

  it('reportStatusMovement records each report of the current standing status', async () => {
    const api = make();
    const trip = (await api.cabin()).active!;
    const report = { detectedAt: '2026-12-05T10:00:00.000Z', coords: { lat: 45.1, lng: 19.2 }, speedKmh: 0 };
    const status = trip.statuses.find((s) => s.ulid === trip.current_status_ulid)!;
    expect(MOVEMENT_STATUSES).toContain(status.kind_code);

    await expect(api.reportStatusMovement(trip.ulid, status.ulid, report)).resolves.toBeUndefined();
    await expect(api.reportStatusMovement(trip.ulid, status.ulid, report)).resolves.toBeUndefined();

    expect(api.statusMovementReports).toEqual([{ tripUlid: trip.ulid, statusUlid: status.ulid, ...report }, { tripUlid: trip.ulid, statusUlid: status.ulid, ...report }]);
  });

  it('watches the same statuses for movement as the app does', () => {
    expect([...MOVEMENT_STATUSES].sort()).toEqual([...STANDING_STATUSES].sort());
  });

  it('reportStatusMovement is refused as the server does', async () => {
    const report = { detectedAt: '2026-12-05T10:00:00.000Z', coords: { lat: 45.1, lng: 19.2 }, speedKmh: 50 };
    const api = make();
    const trip = (await api.cabin()).active!;
    const other = trip.statuses.find((s) => s.ulid !== trip.current_status_ulid)!;

    await expect(api.reportStatusMovement(trip.ulid, other.ulid, report)).rejects.toMatchObject({ code: 'trip.status_not_current' });
    await expect(api.reportStatusMovement('T-OTHER', trip.current_status_ulid!, report)).rejects.toMatchObject({ code: 'trip.not_active' });
    await expect(api.reportStatusMovement(trip.ulid, trip.current_status_ulid!, { ...report, speedKmh: 1001 })).rejects.toMatchObject({ code: 'validation.invalid' });

    const paused = make('pause_running');
    const pausedTrip = (await paused.cabin()).active!;
    await expect(paused.reportStatusMovement(pausedTrip.ulid, pausedTrip.current_status_ulid!, report)).rejects.toMatchObject({ code: 'trip.pause_running' });
  });

  it('advanceStatus and completeTrip are refused while a pause runs, and the pause stays', async () => {
    const api = make('pause_running');
    const trip = (await api.cabin()).active!;
    await expect(api.advanceStatus(trip.ulid, trip.next_status_ulid!)).rejects.toMatchObject({ code: 'trip.pause_running' });
    await expect(api.completeTrip(trip.ulid, null)).rejects.toMatchObject({ code: 'trip.pause_running' });
    expect((await api.cabin()).active?.open_pause).not.toBeNull();
  });

  it('startTrip is blocked with the trip start_block code and params', async () => {
    const api = make();
    const nis = (await api.plannedTrips()).find((t) => t.name === 'Niš → Sofija')!;
    const error = await api.startTrip(nis.ulid).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('trip.not_behind_truck');
    expect(error.params.plate).toBe('BG 9876-CD');
    expect((await api.cabin()).active?.name).toBe('Beograd → München');
  });

  it('startTrip makes the trip active with the first status next, and removes it from planned', async () => {
    const api = make('no_trip');
    const subotica = (await api.plannedTrips())[1];
    await api.startTrip(subotica.ulid);
    const cabin = await api.cabin();
    expect(cabin.active).toMatchObject({ ulid: subotica.ulid, is_active: true, current_status_ulid: null, next_status_ulid: subotica.statuses[0].ulid });
    expect((await api.plannedTrips()).map((t) => t.ulid)).not.toContain(subotica.ulid);
  });

  it('trip reads the active and a planned trip, and rejects an unknown one', async () => {
    const api = make();
    const active = (await api.cabin()).active!;
    expect((await api.trip(active.ulid)).name).toBe('Beograd → München');
    const planned = (await api.plannedTrips())[0];
    expect((await api.trip(planned.ulid)).name).toBe('Novi Sad → Beč');
    await expect(api.trip('NOPE')).rejects.toBeInstanceOf(ApiError);
  });

  it('acceptTrip sets accepted_at and lowers awaiting_answer; rejectTrip removes the trip', async () => {
    const api = make();
    const [novi, subotica] = await api.plannedTrips();
    await api.acceptTrip(novi.ulid);
    expect((await api.trip(novi.ulid)).accepted_at).toBe(NOW.toISOString());
    expect((await api.cabin()).awaiting_answer).toBe(0);
    await api.rejectTrip(subotica.ulid, 'Truck is in service');
    expect((await api.plannedTrips()).map((t) => t.ulid)).not.toContain(subotica.ulid);
    expect((await api.cabin()).planned_total).toBe(2);
  });

  it('completeTrip is refused while a status is unmarked, and the trip stays on the road (decided 28.11.)', async () => {
    const api = make();
    const { active } = await api.cabin();

    await expect(api.completeTrip(active!.ulid, null)).rejects.toMatchObject({ code: 'trip.statuses_pending' });
    expect((await api.cabin()).active?.ulid).toBe(active!.ulid);

    await markStatuses(api, 1);
    await expect(api.completeTrip(active!.ulid, null)).rejects.toMatchObject({ code: 'trip.statuses_pending' });

    await markStatuses(api);
    await api.completeTrip(active!.ulid, null);
    expect((await api.cabin()).active).toBeNull();
  });

  it('completeTrip clears the active trip and keeps planned_total', async () => {
    const api = make();
    await markStatuses(api);
    const before = await api.cabin();
    await api.completeTrip(before.active!.ulid, { uri: 'file:///cmr.jpg', name: 'cmr.jpg', mime: 'image/jpeg' });
    const after = await api.cabin();
    expect(after.active).toBeNull();
    expect(after.planned_total).toBe(before.planned_total);
  });

  it('startPause opens a pause with the kind limit and endPause closes it', async () => {
    const api = make();
    const trip = (await api.cabin()).active!;
    const pause = await api.startPause(trip.ulid, 'fuel_food');
    expect(pause).toMatchObject({ kind_code: 'fuel_food', limit_minutes: 30, started_at: NOW.toISOString(), ended_at: null });
    expect((await api.cabin()).active?.open_pause?.ulid).toBe(pause.ulid);
    await api.endPause(trip.ulid);
    expect((await api.cabin()).active?.open_pause).toBeNull();
    const breakdown = await api.startPause(trip.ulid, 'breakdown');
    expect(breakdown.limit_minutes).toBeNull();
  });

  it('acceptRequest sets the company and removes the request; declineRequest only removes it', async () => {
    const api = make('no_company');
    const [first, second] = await api.companyRequests();
    await api.acceptRequest(first.ulid);
    expect((await api.company())?.ulid).toBe(first.company.ulid);
    expect((await api.companyRequests()).map((r) => r.ulid)).toEqual([second.ulid]);
    await api.declineRequest(second.ulid);
    expect(await api.companyRequests()).toEqual([]);
    expect((await api.company())?.ulid).toBe(first.company.ulid);
  });

  it('leaveCompany clears the company', async () => {
    const api = make();
    await api.leaveCompany();
    expect(await api.company()).toBeNull();
  });

  it('notifications have UUID ids and markNotificationRead sets read_at', async () => {
    const api = make();
    const all = await api.notifications();
    for (const n of all) {
      expect(n.ulid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
    const unread = all.find((n) => !n.read_at)!;
    await api.markNotificationRead(unread.ulid);
    expect((await api.notifications()).find((n) => n.ulid === unread.ulid)?.read_at).toBe(NOW.toISOString());
  });

  it('login accepts any password except "wrong"; logout then me returns null; login restores', async () => {
    const api = make();
    await expect(api.login('marko@example.rs', 'wrong')).rejects.toMatchObject({ code: 'auth.invalid' });
    expect(await api.login('marko@example.rs', 'anything')).toMatchObject({ kind: 'signed_in', driver: { name: 'Marko Petrović' } });
    await api.logout();
    expect(await api.me()).toBeNull();
    await api.login('marko@example.rs', 'anything');
    expect((await api.me())?.name).toBe('Marko Petrović');
  });

  it('password "two-factor" asks for a code; the right code or recovery code signs in, anything else is refused', async () => {
    const api = make();
    await api.logout();
    await expect(api.login('marko@example.rs', 'two-factor')).resolves.toEqual({ kind: 'two_factor', challenge: 'mock-challenge' });
    expect(await api.me()).toBeNull();
    await expect(api.loginTwoFactor('mock-challenge', { code: '000000' })).rejects.toMatchObject({ code: 'auth.two_factor_invalid' });
    await expect(api.loginTwoFactor('other', { code: '123456' })).rejects.toMatchObject({ code: 'auth.two_factor_invalid' });
    expect(await api.me()).toBeNull();
    expect((await api.loginTwoFactor('mock-challenge', { code: '123456' })).name).toBe('Marko Petrović');
    expect((await api.me())?.name).toBe('Marko Petrović');
    await api.logout();
    expect((await api.loginTwoFactor('mock-challenge', { recovery_code: 'ABCDE-12345' })).name).toBe('Marko Petrović');
  });

  it('updateMe changes the name and leaves the locale', async () => {
    const api = make();
    const driver = await api.updateMe({ name: 'Marko P.' });
    expect(driver).toMatchObject({ name: 'Marko P.', locale: 'sr' });
    expect(await api.me()).toMatchObject({ name: 'Marko P.', locale: 'sr' });
  });

  it('reads return copies: mutating a result does not change the data', async () => {
    const api = make();
    const cabin = await api.cabin();
    cabin.active!.name = 'Hacked';
    expect((await api.cabin()).active?.name).toBe('Beograd → München');
  });

  it('reset rebuilds from the scenario', async () => {
    const api = make();
    await api.leaveCompany();
    api.reset('no_trip');
    expect((await api.cabin()).active).toBeNull();
    expect(await api.company()).not.toBeNull();
  });

  it('waits latencyMs before answering', async () => {
    jest.useFakeTimers();
    try {
      const api = new MockApi({ scenario: 'on_the_road', now: () => NOW, latencyMs: 300 });
      let done = false;
      const pending = api.cabin().then(() => { done = true; });
      await jest.advanceTimersByTimeAsync(299);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await pending;
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('MockApi keeps its answers coherent (it plays the server)', () => {
  it.each(['on_the_road', 'no_trip', 'pause_running', 'no_company', 'schengen_tight'] as const)('%s: the Schengen days match the stays listed', async (scenario) => {
    const schengen = await make(scenario).schengen();
    expect(schengen.stays.reduce((days, s) => days + (s.days ?? 0), 0)).toBe(schengen.days_used);
    expect(schengen.days_used + schengen.days_remaining).toBe(schengen.limit_days);
  });

  it('on_the_road: accepting Novi Sad does not offer a start while Beograd → München is on the road', async () => {
    const api = make();
    const novi = (await api.plannedTrips())[0];
    expect(novi.start_block).toEqual({ code: 'trip.already_active', params: {} });
    await api.acceptTrip(novi.ulid);
    await expect(api.startTrip(novi.ulid)).rejects.toMatchObject({ code: 'trip.already_active' });
    expect((await api.cabin()).active?.name).toBe('Beograd → München');
  });

  it('completing the trip on the road lets the others start, but keeps a block of another kind', async () => {
    const api = make();
    await markStatuses(api);
    await api.completeTrip((await api.cabin()).active!.ulid, null);
    const [novi, subotica, nis] = await api.plannedTrips();
    expect(novi.start_block).toBeNull();
    expect(subotica.start_block).toBeNull();
    expect(nis.start_block).toEqual({ code: 'trip.not_behind_truck', params: { plate: 'BG 9876-CD' } });
    expect((await api.cabin()).can_enter_eu).toBe(false);
  });

  it('starting a trip blocks the other planned ones, and the started one can be driven to its places', async () => {
    const api = make('no_trip');
    const [novi, subotica] = await api.plannedTrips();
    await api.startTrip(subotica.ulid);
    expect((await api.trip(novi.ulid)).start_block).toEqual({ code: 'trip.already_active', params: {} });
    await api.acceptTrip(novi.ulid);
    await expect(api.startTrip(novi.ulid)).rejects.toMatchObject({ code: 'trip.already_active' });
    const cabin = await api.cabin();
    expect(cabin.active?.ulid).toBe(subotica.ulid);
    expect(cabin.can_enter_eu).toBe(true);
    const status = await api.advanceStatus(subotica.ulid, cabin.active!.next_status_ulid!);
    expect(status.place_name).toBe('Subotica');
  });

  it('no_trip and no_company: no EU button without a trip; no_trip has no status check for a missing trip', async () => {
    expect((await make('no_trip').cabin()).can_enter_eu).toBe(false);
    expect((await make('no_company').cabin()).can_enter_eu).toBe(false);
    expect((await make('no_trip').notifications()).map((n) => n.kind)).not.toContain('status_check');
  });

  it('no_company: the end of the bond with the old company is among the notifications', async () => {
    const ended = (await make('no_company').notifications()).find((n) => n.kind === 'bond_ended');
    expect(ended).toMatchObject({ title: 'Kraj saradnje', body: 'Petrović Transport d.o.o. vas je uklonio iz firme.', target: null });
  });

  it('schengen_tight: removing the fresh open stay puts the driver outside again, and the cabin offers the entry', async () => {
    const api = make('schengen_tight');
    const open = (await api.schengen()).stays[0];
    await api.removeStay(open.ulid);
    expect(await api.schengen()).toMatchObject({ in_eu: false });
    expect(await api.cabin()).toMatchObject({ in_eu: false, can_enter_eu: true });
  });

  it('an old stay cannot be removed', async () => {
    const api = make();
    const old = (await api.schengen()).stays[0];
    await expect(api.removeStay(old.ulid)).rejects.toMatchObject({ code: 'crossing.undo_expired' });
  });

  it('accepting a request while in a company is refused; leaving drops the vehicles and the dispatcher phone', async () => {
    const api = make();
    const [request] = await api.companyRequests();
    await expect(api.acceptRequest(request.ulid)).rejects.toMatchObject({ code: 'request.leave_company_first' });

    await api.leaveCompany();
    expect(await api.myVehicles()).toEqual({ truck: null, trailer: null });
    expect((await api.cabin()).dispatcher_phone).toBeNull();

    await api.acceptRequest(request.ulid);
    expect((await api.company())?.name).toBe('Jovanović Logistika d.o.o.');
    expect((await api.cabin()).dispatcher_phone).toBe('+381 21 555 0182');
  });
});

describe('MockApi flags computed at answer time', () => {
  it('can_complete is true only with every status reached, no pause running and an active trip', async () => {
    const api = make();
    expect((await api.cabin()).active?.can_complete).toBe(false);
    expect((await api.plannedTrips()).every((t) => t.can_complete === false)).toBe(true);
    await markStatuses(api, 1);
    expect((await api.cabin()).active?.can_complete).toBe(false);
    const trip = (await api.cabin()).active!;
    await api.advanceStatus(trip.ulid, trip.next_status_ulid!);
    expect((await api.cabin()).active?.can_complete).toBe(true);
    expect((await api.trip(trip.ulid)).can_complete).toBe(true);
    await api.startPause(trip.ulid, 'break');
    expect((await api.cabin()).active?.can_complete).toBe(false);
    expect((await api.trip(trip.ulid)).can_complete).toBe(false);
    await api.endPause(trip.ulid);
    expect((await api.cabin()).active?.can_complete).toBe(true);
  });

  it('can_exit_eu is in_eu without a running pause; can_enter_eu is false while a pause runs', async () => {
    const api = make('schengen_tight');
    const trip = (await api.cabin()).active!;
    expect(await api.cabin()).toMatchObject({ in_eu: true, can_exit_eu: true, can_enter_eu: false });
    await api.startPause(trip.ulid, 'break');
    expect(await api.cabin()).toMatchObject({ in_eu: true, can_exit_eu: false, can_enter_eu: false });

    const outside = make();
    expect(await outside.cabin()).toMatchObject({ in_eu: false, can_exit_eu: false, can_enter_eu: true });
    await outside.startPause((await outside.cabin()).active!.ulid, 'break');
    expect(await outside.cabin()).toMatchObject({ can_enter_eu: false, can_exit_eu: false });
  });

  it('the cabin carries the tracking settings and the pdf.js pins', async () => {
    const cabin = await make().cabin();
    expect(cabin.tracking).toEqual(MOCK_TRACKING);
    expect(cabin.pdfjs).toEqual(MOCK_PDFJS);
  });
});

describe('MockApi CMR file', () => {
  const withCmr = (mime: string | null) => {
    const api = make();
    const data = (api as unknown as { data: { active: { ulid: string; cmr: unknown } } }).data;
    data.active.cmr = mime === null ? null : { ulid: 'D1', type: 'cmr', file_name: 'cmr', mime, uploaded_at: NOW.toISOString() };
    return { api, ulid: data.active.ulid };
  };

  it('plays the PDF for application/pdf', async () => {
    const { api, ulid } = withCmr('application/pdf');
    expect(await api.cmrFile(ulid)).toEqual({ mime: 'application/pdf', base64: CMR_SAMPLE_PDF_BASE64 });
  });

  it('plays the PNG for an image', async () => {
    for (const mime of ['image/png', 'image/jpeg']) {
      const { api, ulid } = withCmr(mime);
      expect(await api.cmrFile(ulid)).toEqual({ mime: 'image/png', base64: CMR_SAMPLE_PNG_BASE64 });
    }
  });

  it('answers not_found without a CMR', async () => {
    const { api, ulid } = withCmr(null);
    await expect(api.cmrFile(ulid)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('MockApi stays (it plays the server, TL-015)', () => {
  /** A clock the test moves; today is 26.11.2026 in Belgrade (13:00 there). */
  function clocked(scenario: ScenarioId = 'on_the_road') {
    const clock = { now: NOW };
    const api = new MockApi({ scenario, now: () => clock.now, latencyMs: 0 });
    return { api, clock, later: (minutes: number) => (clock.now = new Date(clock.now.getTime() + minutes * 60000)) };
  }

  it('lists the base stays newest first with the server counted days, nothing changeable', async () => {
    const { stays } = await make().schengen();
    expect(stays.map((s) => [s.entered_on, s.exited_on, s.days])).toEqual([
      ['2026-10-10', '2026-11-16', 38],
      ['2026-08-18', '2026-09-06', 20],
      ['2026-06-29', '2026-07-18', 20],
    ]);
    expect(stays.every((s) => !s.open && !s.can_change_entry && !s.can_change_exit && !s.can_remove && s.entered_time === null)).toBe(true);
  });

  it('schengen_tight: the open stay the border button just started comes first, with its clock time', async () => {
    const { stays } = await make('schengen_tight').schengen();
    expect(stays[0]).toMatchObject({ entered_on: '2026-11-26', exited_on: null, entered_time: '12:55', open: true, days: 1 });
  });

  it('adds a stay the driver may change for 15 minutes; after that only a missing last exit', async () => {
    const { api, later } = clocked();
    await api.addStay({ entered_on: '2026-11-20', exited_on: null });
    const [added] = (await api.schengen()).stays;
    expect(added).toMatchObject({ entered_on: '2026-11-20', exited_on: null, open: true, days: 7, can_change_entry: true, can_change_exit: true, can_remove: true });
    later(16);
    expect((await api.schengen()).stays[0]).toMatchObject({ can_change_entry: false, can_change_exit: true, can_remove: false });
  });

  it('changes and removes its own fresh stay', async () => {
    const { api } = clocked();
    await api.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-19' });
    const [added] = (await api.schengen()).stays;
    await api.changeStay(added.ulid, { entered_on: '2026-11-18', exited_on: '2026-11-20' });
    expect((await api.schengen()).stays[0]).toMatchObject({ exited_on: '2026-11-20', days: 3 });
    await api.removeStay(added.ulid);
    expect((await api.schengen()).stays).toHaveLength(3);
  });

  it('allows the boundary day: a stay may end the day the next one starts', async () => {
    const { api } = clocked();
    await expect(api.addStay({ entered_on: '2026-10-01', exited_on: '2026-10-10' })).resolves.toBeUndefined();
  });

  it.each([
    ['a future day', { entered_on: '2026-11-27', exited_on: null }, 'crossing.in_future', {}],
    ['an exit before the entry', { entered_on: '2026-11-22', exited_on: '2026-11-21' }, 'crossing.exit_before_entry', {}],
    ['an overlap', { entered_on: '2026-11-01', exited_on: '2026-11-20' }, 'crossing.stay_overlaps', { entered: '2026-10-10', exited: '2026-11-16' }],
    ['an open entry before a later stay', { entered_on: '2026-09-20', exited_on: null }, 'crossing.after_also_entry', {}],
  ] as const)('refuses %s', async (_name, input, code, params) => {
    await expect(clocked().api.addStay(input)).rejects.toMatchObject({ code, params });
  });

  it('an overlap with the open stay names it with an empty exit', async () => {
    const { api } = clocked();
    await api.addStay({ entered_on: '2026-11-20', exited_on: null });
    await expect(api.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-22' })).rejects.toMatchObject({
      code: 'crossing.stay_overlaps', params: { entered: '2026-11-20', exited: '' },
    });
  });

  it("the open stay's entry day is a boundary day too", async () => {
    await expect(clocked('schengen_tight').api.addStay({ entered_on: '2026-11-20', exited_on: '2026-11-26' })).resolves.toBeUndefined();
  });

  it('a new stay never takes the id of an old one', async () => {
    const { api } = clocked();
    await api.addStay({ entered_on: '2026-11-18', exited_on: '2026-11-19' });
    const ulids = (await api.schengen()).stays.map((s) => s.ulid);
    expect(new Set(ulids).size).toBe(ulids.length);
  });

  it('refuses a change after 15 minutes and an unknown stay', async () => {
    const { api } = clocked();
    const [old] = (await api.schengen()).stays;
    await expect(api.changeStay(old.ulid, { entered_on: '2026-10-11', exited_on: '2026-11-16' })).rejects.toMatchObject({ code: 'crossing.undo_expired' });
    await expect(api.removeStay(old.ulid)).rejects.toMatchObject({ code: 'crossing.undo_expired' });
    await expect(api.changeStay('01KNOSUCHSTAY0000000000000', { entered_on: '2026-11-20', exited_on: null })).rejects.toMatchObject({ code: 'not_found' });
    await expect(api.removeStay('01KNOSUCHSTAY0000000000000')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('the border button opens a stay and closes it, with clock times, and the cabin follows', async () => {
    const { api, later } = clocked();
    await api.recordBorderCrossing('enter');
    expect((await api.schengen()).stays[0]).toMatchObject({ entered_on: '2026-11-26', entered_time: '13:00', exited_on: null, open: true });
    expect((await api.cabin()).in_eu).toBe(true);
    later(90);
    await api.recordBorderCrossing('exit');
    expect((await api.schengen()).stays[0]).toMatchObject({ exited_on: '2026-11-26', exited_time: '14:30', open: false, days: 1 });
    expect((await api.cabin()).in_eu).toBe(false);
  });

  it('a stay added with "still in the EU" puts the driver in the EU', async () => {
    const { api } = clocked();
    await api.addStay({ entered_on: '2026-11-25', exited_on: null });
    expect((await api.schengen()).in_eu).toBe(true);
    expect((await api.cabin()).in_eu).toBe(true);
  });
});
