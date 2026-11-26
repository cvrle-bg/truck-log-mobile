import { ApiError } from '../errors';
import { MockApi } from '../mock/MockApi';
import { SCENARIOS, type ScenarioId } from '../mock/scenarios';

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
    expect(planned[2].vehicle.registration_plate).toBe('BG 9876-CD');
    expect(planned[2].start_block).toEqual({ code: 'trip.not_behind_truck', params: { plate: 'BG 9876-CD' } });

    const schengen = await api.schengen();
    expect(schengen).toMatchObject({ days_used: 78, days_remaining: 12, limit_days: 90, level: 'watch', in_eu: false, add_options: ['stay', 'enter'] });
    expect(schengen.crossings).toHaveLength(6);
    expect(schengen.crossings.some((c) => c.can_undo)).toBe(false);

    expect((await api.company())?.name).toBe('Petrović Transport d.o.o.');
    expect(await api.myVehicles()).toMatchObject({ truck: { registration_plate: 'BG 1234-AB' }, trailer: { registration_plate: 'BG 567-PR' } });
    expect(await api.companyRequests()).toHaveLength(1);
    const notifications = await api.notifications();
    expect(notifications.map((n) => n.kind).sort()).toEqual(['driver_requested', 'status_check', 'trip_assigned', 'trip_cancelled', 'vehicle_assigned']);
    expect(notifications.filter((n) => !n.read_at)).toHaveLength(2);
    expect((await api.pauseKinds()).map((k) => [k.name, k.limit_minutes])).toEqual([['Pauza', 45], ['Dnevni odmor', 660], ['Nedeljni odmor', 2700], ['Gorivo / hrana', 30], ['Kvar', null]]);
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

  it('schengen_tight: in the EU, 87 of 90, one undoable crossing 5 minutes old', async () => {
    const api = make('schengen_tight');
    const schengen = await api.schengen();
    expect(schengen).toMatchObject({ level: 'tight', in_eu: true, days_used: 87, days_remaining: 3, add_options: ['stay', 'exit'] });
    const undoable = schengen.crossings.filter((c) => c.can_undo);
    expect(undoable).toHaveLength(1);
    expect(undoable[0].direction).toBe('enter');
    expect(minutesBefore(undoable[0].occurred_at)).toBe(5);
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

  it('advanceStatus ends a running pause', async () => {
    const api = make('pause_running');
    const trip = (await api.cabin()).active!;
    await api.advanceStatus(trip.ulid, trip.next_status_ulid!);
    expect((await api.cabin()).active?.open_pause).toBeNull();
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

  it('completeTrip clears the active trip and keeps planned_total', async () => {
    const api = make();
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

  it('recordBorderCrossing flips in_eu and adds an undoable crossing; undoCrossing removes it', async () => {
    const api = make();
    await api.recordBorderCrossing('enter');
    let schengen = await api.schengen();
    expect(schengen.in_eu).toBe(true);
    expect((await api.cabin()).in_eu).toBe(true);
    expect(schengen.crossings).toHaveLength(7);
    const added = schengen.crossings.find((c) => c.can_undo)!;
    expect(added).toMatchObject({ direction: 'enter', occurred_at: NOW.toISOString() });
    expect(await api.crossingRemovalPlan(added.ulid)).toEqual([added]);
    await api.undoCrossing(added.ulid);
    schengen = await api.schengen();
    expect(schengen.crossings).toHaveLength(6);
    await api.recordBorderCrossing('exit');
    expect((await api.schengen()).in_eu).toBe(false);
  });

  it('addCrossing adds a single crossing, or an enter and an exit for a stay', async () => {
    const api = make();
    await api.addCrossing({ kind: 'single', direction: 'enter', at: '2026-11-01T08:00:00.000Z' });
    expect((await api.schengen()).crossings).toHaveLength(7);
    await api.addCrossing({ kind: 'stay', entered_at: '2026-10-01T08:00:00.000Z', exited_at: '2026-10-05T08:00:00.000Z' });
    const crossings = (await api.schengen()).crossings;
    expect(crossings).toHaveLength(9);
    expect(crossings.map((c) => c.occurred_at)).toContain('2026-10-05T08:00:00.000Z');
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

  it('markNotificationRead sets read_at; notification prefs are stored', async () => {
    const api = make();
    const unread = (await api.notifications()).find((n) => !n.read_at)!;
    await api.markNotificationRead(unread.ulid);
    expect((await api.notifications()).find((n) => n.ulid === unread.ulid)?.read_at).toBe(NOW.toISOString());
    await api.setNotificationPrefs({ trips: false, status_checks: true, company: false });
    expect(await api.notificationPrefs()).toEqual({ trips: false, status_checks: true, company: false });
  });

  it('login accepts any password except "wrong"; logout then me returns null; login restores', async () => {
    const api = make();
    await expect(api.login('marko@example.rs', 'wrong')).rejects.toMatchObject({ code: 'auth.invalid' });
    expect((await api.login('marko@example.rs', 'anything')).name).toBe('Marko Petrović');
    await api.logout();
    expect(await api.me()).toBeNull();
    await api.login('marko@example.rs', 'anything');
    expect((await api.me())?.name).toBe('Marko Petrović');
  });

  it('updateMe changes name and locale', async () => {
    const api = make();
    const driver = await api.updateMe({ name: 'Marko P.', locale: 'en' });
    expect(driver).toMatchObject({ name: 'Marko P.', locale: 'en' });
    expect(await api.me()).toMatchObject({ name: 'Marko P.', locale: 'en' });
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
