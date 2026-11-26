import { ApiError } from '../errors';
import { HttpApi } from '../http/HttpApi';
import type { TokenStore } from '../http/tokenStore';

type Call = { url: string; init: RequestInit };

function memoryTokens(initial: string | null = null): TokenStore & { value: string | null } {
  const store = {
    value: initial,
    get: async () => store.value,
    set: async (t: string) => { store.value = t; },
    clear: async () => { store.value = null; },
  };
  return store;
}

function json(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function setup(responder: (url: string, init: RequestInit) => Response | Promise<Response> = () => new Response(null, { status: 204 }), token: string | null = null) {
  const calls: Call[] = [];
  const tokens = memoryTokens(token);
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return responder(url, init);
  }) as unknown as typeof fetch;
  const api = new HttpApi({ baseUrl: 'https://x.test/api/v1', fetch: fetchFn, tokens, locale: () => 'sr', timezone: () => 'Europe/Belgrade' });
  return { api, calls, tokens };
}

const headers = (c: Call) => c.init.headers as Record<string, string>;

describe('HttpApi auth and headers', () => {
  it('login posts credentials with a device name and stores the token', async () => {
    const { api, calls, tokens } = setup(() => json(200, { token: 'tok-1', driver: { ulid: 'd1', name: 'Marko' } }));
    const driver = await api.login('a@b.rs', 'secret');
    expect(driver.name).toBe('Marko');
    expect(calls[0].url).toBe('https://x.test/api/v1/login');
    expect(calls[0].init.method).toBe('POST');
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({ email: 'a@b.rs', password: 'secret' });
    expect(typeof body.device_name).toBe('string');
    expect(tokens.value).toBe('tok-1');
  });

  it('sends the bearer token, locale and timezone on the next request', async () => {
    const { api, calls } = setup((url) => (url.endsWith('/login') ? json(200, { token: 'tok-1', driver: {} }) : json(200, { active: null })));
    await api.login('a@b.rs', 'secret');
    await api.cabin();
    expect(headers(calls[1])).toMatchObject({
      Authorization: 'Bearer tok-1', 'Accept-Language': 'sr', 'X-Timezone': 'Europe/Belgrade', Accept: 'application/json',
    });
  });

  it('omits Authorization when there is no token', async () => {
    const { api, calls } = setup(() => json(200, {}));
    await api.cabin();
    expect(headers(calls[0]).Authorization).toBeUndefined();
  });

  it('maps a 422 body to ApiError with code and params', async () => {
    const { api } = setup(() => json(422, { code: 'trip.truck_busy', params: {}, message: 'x' }));
    await expect(api.startTrip('t1')).rejects.toMatchObject({ code: 'trip.truck_busy', params: {} });
    await expect(api.startTrip('t1')).rejects.toBeInstanceOf(ApiError);
  });

  it('on 401 clears the token and rejects auth.invalid', async () => {
    const { api, tokens } = setup(() => json(401, { message: 'Unauthenticated.' }), 'old');
    await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.invalid' });
    expect(tokens.value).toBeNull();
  });

  it('rejects network when fetch throws', async () => {
    const { api } = setup(() => { throw new TypeError('Network request failed'); });
    await expect(api.cabin()).rejects.toMatchObject({ code: 'network' });
  });

  it('rejects unknown on a 500', async () => {
    const { api } = setup(() => json(500, { message: 'boom' }));
    await expect(api.cabin()).rejects.toMatchObject({ code: 'unknown' });
  });

  it('rejects unknown on a 422 that is not an API error body', async () => {
    const { api } = setup(() => new Response('<html>', { status: 422 }));
    await expect(api.cabin()).rejects.toMatchObject({ code: 'unknown' });
  });

  it('logout posts and clears the token even if the server fails', async () => {
    const { api, calls, tokens } = setup(() => json(500, {}), 'tok');
    await api.logout();
    expect(calls[0].url).toBe('https://x.test/api/v1/logout');
    expect(tokens.value).toBeNull();
  });

  it('me returns null without a token and does not call the server', async () => {
    const { api, calls } = setup();
    expect(await api.me()).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('me returns null on 401 and the driver otherwise', async () => {
    const unauth = setup(() => json(401, {}), 'old');
    expect(await unauth.api.me()).toBeNull();
    const ok = setup(() => json(200, { ulid: 'd1', name: 'Marko' }), 'tok');
    expect((await ok.api.me())?.name).toBe('Marko');
    expect(ok.calls[0].url).toBe('https://x.test/api/v1/me');
  });
});

describe('HttpApi endpoints', () => {
  const file = { uri: 'file:///cmr.jpg', name: 'cmr.jpg', mime: 'image/jpeg' };
  const cases: Array<[string, (a: HttpApi) => Promise<unknown>, string, string, unknown?]> = [
    ['updateMe', (a) => a.updateMe({ name: 'M', locale: 'sr' }), 'PATCH', '/me', { name: 'M', locale: 'sr' }],
    ['cabin', (a) => a.cabin(), 'GET', '/cabin'],
    ['plannedTrips', (a) => a.plannedTrips(), 'GET', '/trips/planned'],
    ['trip', (a) => a.trip('T1'), 'GET', '/trips/T1'],
    ['acceptTrip', (a) => a.acceptTrip('T1'), 'POST', '/trips/T1/accept'],
    ['rejectTrip', (a) => a.rejectTrip('T1', 'Kvar'), 'POST', '/trips/T1/reject', { reason: 'Kvar' }],
    ['startTrip', (a) => a.startTrip('T1'), 'POST', '/trips/T1/start'],
    ['advanceStatus', (a) => a.advanceStatus('T1', 'S1'), 'POST', '/trips/T1/advance-status', { expected_status_ulid: 'S1' }],
    ['sendStatusLocation', (a) => a.sendStatusLocation('T1', 'S1', { lat: 1.5, lng: 2.5 }), 'PUT', '/trips/T1/statuses/S1/location', { lat: 1.5, lng: 2.5 }],
    ['pauseKinds', (a) => a.pauseKinds(), 'GET', '/pause-kinds'],
    ['startPause', (a) => a.startPause('T1', 'break'), 'POST', '/trips/T1/pauses', { kind: 'break' }],
    ['endPause', (a) => a.endPause('T1'), 'POST', '/trips/T1/pauses/end'],
    ['schengen', (a) => a.schengen(), 'GET', '/schengen'],
    ['recordBorderCrossing', (a) => a.recordBorderCrossing('enter'), 'POST', '/eu-crossings/border', { direction: 'enter' }],
    ['addCrossing', (a) => a.addCrossing({ kind: 'single', direction: 'exit', at: '2026-11-01T10:00:00Z' }), 'POST', '/eu-crossings', { kind: 'single', direction: 'exit', at: '2026-11-01T10:00:00Z' }],
    ['crossingRemovalPlan', (a) => a.crossingRemovalPlan('C1'), 'GET', '/eu-crossings/C1/removal-plan'],
    ['undoCrossing', (a) => a.undoCrossing('C1'), 'DELETE', '/eu-crossings/C1'],
    ['myVehicles', (a) => a.myVehicles(), 'GET', '/my-vehicles'],
    ['companyRequests', (a) => a.companyRequests(), 'GET', '/company-requests'],
    ['acceptRequest', (a) => a.acceptRequest('R1'), 'POST', '/company-requests/R1/accept'],
    ['declineRequest', (a) => a.declineRequest('R1'), 'POST', '/company-requests/R1/decline'],
    ['leaveCompany', (a) => a.leaveCompany(), 'POST', '/company/leave'],
    ['notifications', (a) => a.notifications(), 'GET', '/notifications'],
    ['markNotificationRead', (a) => a.markNotificationRead('N1'), 'POST', '/notifications/N1/read'],
    ['notificationPrefs', (a) => a.notificationPrefs(), 'GET', '/notification-prefs'],
    ['setNotificationPrefs', (a) => a.setNotificationPrefs({ trips: true, status_checks: false, company: true }), 'PUT', '/notification-prefs', { trips: true, status_checks: false, company: true }],
  ];

  it.each(cases.map((c) => [c[0], c[1], c[2], c[3], c[4]] as const))('%s hits the contract endpoint', async (_name, call, method, path, body) => {
    const { api, calls } = setup(() => json(200, []), 'tok');
    await call(api);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://x.test/api/v1${path}`);
    expect(calls[0].init.method).toBe(method);
    if (body === undefined) {
      expect(calls[0].init.body).toBeUndefined();
    } else {
      expect(JSON.parse(calls[0].init.body as string)).toEqual(body);
      expect(headers(calls[0])['Content-Type']).toBe('application/json');
    }
  });

  it('company returns the body, or null when the server sends null', async () => {
    const some = setup(() => json(200, { ulid: 'c1', name: 'P' }), 'tok');
    expect((await some.api.company())?.name).toBe('P');
    expect(some.calls[0].url).toBe('https://x.test/api/v1/company');
    const none = setup(() => json(200, null), 'tok');
    expect(await none.api.company()).toBeNull();
  });

  it('204 responses resolve to undefined', async () => {
    const { api } = setup(() => new Response(null, { status: 204 }), 'tok');
    await expect(api.acceptTrip('T1')).resolves.toBeUndefined();
  });

  it('completeTrip with a file sends multipart without a manual Content-Type', async () => {
    const { api, calls } = setup(undefined, 'tok');
    const append = jest.spyOn(FormData.prototype, 'append');
    await api.completeTrip('T1', file);
    expect(append).toHaveBeenCalledWith('cmr', { uri: 'file:///cmr.jpg', name: 'cmr.jpg', type: 'image/jpeg' });
    append.mockRestore();
    expect(calls[0].url).toBe('https://x.test/api/v1/trips/T1/complete');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBeInstanceOf(FormData);
    expect(headers(calls[0])['Content-Type']).toBeUndefined();
  });

  it('completeTrip without a file sends no body', async () => {
    const { api, calls } = setup(undefined, 'tok');
    await api.completeTrip('T1', null);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBeUndefined();
  });
});
