import { activeTrip, buildBase, buildNotifications, COMPANY, crossings, daysAgo, homeDay, homeTime, minutesAgo, noviSadBec, notificationId, OTHER_COMPANIES, requests, stays, suboticaBudimpesta, uid, type ScenarioData } from './base';
import type { AppNotification, EuCrossing, EuStay } from '../../types';

export type { ScenarioData } from './base';

export type ScenarioId = 'on_the_road' | 'no_trip' | 'pause_running' | 'schengen_tight' | 'no_company';

export const SCENARIO_IDS: ScenarioId[] = ['on_the_road', 'no_trip', 'pause_running', 'schengen_tight', 'no_company'];

/** Nothing on the road: Novi Sad waits for an answer, Subotica (accepted) can start. No trip, so no EU button. */
function noTrip(now: Date): ScenarioData {
  const data = buildBase(now);
  data.active = null;
  data.planned = [noviSadBec(now), suboticaBudimpesta(now, null)];
  data.cabin = { ...data.cabin, can_enter_eu: false };
  data.notifications = buildNotifications(now, data.planned[0], activeTrip(now, [], [])).filter((notification) => notification.kind !== 'status_check');
  return data;
}

/** A 45-minute break that started 30 minutes ago: its reminder (10 minutes before the end) is due 5 minutes after opening. */
function pauseRunning(now: Date): ScenarioData {
  const data = buildBase(now);
  data.active!.open_pause = { ulid: uid('PAUS', 1), kind_code: 'break', started_at: minutesAgo(now, 30), ended_at: null, limit_minutes: 45 };
  return data;
}

/**
 * Just crossed into the EU with few days left: (150→121) 30 + (100→71) 30 + (35→10) 26 + today 1 = 87 of 90 days.
 */
function schengenTight(now: Date): ScenarioData {
  const data = buildBase(now);
  const trip = activeTrip(now, [600, 480, 25, 5], ['Beograd', 'Srbija', 'Srbija', null]);
  data.active = trip;
  data.places = { ...data.places, [trip.statuses[4].ulid]: 'München', [trip.statuses[5].ulid]: 'München' };
  const entry: EuCrossing = { ulid: uid('EUCR', 7), direction: 'enter', occurred_at: minutesAgo(now, 5), occurred_timezone: 'Europe/Belgrade', can_undo: true };
  const enteredAt = new Date(minutesAgo(now, 5));
  const open: EuStay = {
    ulid: uid('EUST', 7), entered_on: homeDay(enteredAt), exited_on: null, entered_time: homeTime(enteredAt), exited_time: null,
    open: true, days: 1, past_window: false, can_change_entry: false, can_change_exit: false, can_remove: false,
  };
  data.schengen = {
    ...data.schengen, days_used: 87, days_remaining: 3, level: 'tight', in_eu: true,
    stays: [open, ...stays(now, [[150, 121], [100, 71], [35, 10]])],
    crossings: [...crossings(now, [[150, 121], [100, 71], [35, 10]]), entry], add_options: ['stay', 'exit'],
  };
  data.stayAdded = { [open.ulid]: enteredAt.toISOString() };
  data.cabin = { ...data.cabin, in_eu: true, can_enter_eu: false };
  return data;
}

function noCompany(now: Date): ScenarioData {
  const data = buildBase(now);
  data.company = null;
  data.vehicles = { truck: null, trailer: null };
  data.active = null;
  data.planned = [];
  data.cabin = { dispatcher_phone: null, in_eu: false, can_enter_eu: false };
  data.requests = requests(now, OTHER_COMPANIES);
  const requestNotifications = data.requests.map((request, i): AppNotification => ({
    ulid: notificationId(i + 1), kind: 'driver_requested', title: 'Zahtev prevoznika',
    body: `${request.company.name} želi da vas doda kao vozača.`, target: { screen: 'requests' },
    created_at: minutesAgo(now, 30 + i * 600), read_at: null,
  }));
  const bondEnded: AppNotification = {
    ulid: notificationId(9), kind: 'bond_ended', title: 'Kraj saradnje',
    body: `${COMPANY.name} vas je uklonio iz firme.`, target: null,
    created_at: daysAgo(now, 2), read_at: daysAgo(now, 2),
  };
  data.notifications = [...requestNotifications, bondEnded];
  return data;
}

export const SCENARIOS: Record<ScenarioId, { label: string; build(now: Date): ScenarioData }> = {
  on_the_road: { label: 'On the road', build: buildBase },
  no_trip: { label: 'No trip', build: noTrip },
  pause_running: { label: 'Pause running', build: pauseRunning },
  schengen_tight: { label: 'Schengen tight', build: schengenTight },
  no_company: { label: 'No company', build: noCompany },
};
