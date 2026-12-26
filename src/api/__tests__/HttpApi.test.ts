import { File } from 'expo-file-system';

import type { ServiceToken } from '../config';
import { ApiError } from '../errors';
import { CMR_TIMEOUT_MS, HttpApi, REQUEST_TIMEOUT_MS, TOKEN_REFRESH_AFTER_MS, UPLOAD_TIMEOUT_MS } from '../http/HttpApi';
import type { TokenStore } from '../http/tokenStore';
import { createQueryClient } from '../queryClient';
import { addSink, isLogged } from '@/log/logger';
import type { LogContext, LogEvent } from '@/log/types';

type Call = { url: string; init: RequestInit };

function memoryTokens(initial: string | null = null): TokenStore & { value: string | null; issued: number | null } {
  const store = {
    value: initial,
    issued: null as number | null,
    get: async () => store.value,
    issuedAt: async () => store.issued,
    set: async (t: string) => { store.value = t; store.issued = Date.now(); },
    clear: async () => { store.value = null; store.issued = null; },
  };
  return store;
}

function json(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function setup(responder: (url: string, init: RequestInit) => Response | Promise<Response> = () => new Response(null, { status: 204 }), token: string | null = null, serviceToken: ServiceToken | null = null) {
  const calls: Call[] = [];
  const tokens = memoryTokens(token);
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return responder(url, init);
  }) as unknown as typeof fetch;
  const api = new HttpApi({ baseUrl: 'https://x.test/api/v1', fetch: fetchFn, tokens, locale: () => 'sr', timezone: () => 'Europe/Belgrade', serviceToken });
  return { api, calls, tokens };
}

const headers = (c: Call) => c.init.headers as Record<string, string>;
/** The Authorization header a fake server got. */
const bearer = (init: RequestInit) => (init.headers as Record<string, string>).Authorization;
/** Path and Bearer of each call, in order. */
const sent = (calls: Call[]) => calls.map((c) => [c.url.replace('https://x.test/api/v1', ''), headers(c).Authorization]);
/** The API's JSON 401. */
const unauthenticated = () => json(401, { message: 'Unauthenticated.' });

/** A promise the test settles by hand (a server answer held back). */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

/** Lets every pending promise step run. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Ticks until `condition` holds (at most 20 times). */
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 20 && !condition(); i += 1) await tick();
}

describe('HttpApi token refresh', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const refreshed = () => json(200, { token: 'new' });

  it('refreshes a token older than 3 days with its own Bearer, and stores the new one', async () => {
    expect(TOKEN_REFRESH_AFTER_MS).toBe(3 * DAY);
    const { api, calls, tokens } = setup(refreshed, 'old');
    tokens.issued = Date.now() - 4 * DAY;
    await api.refreshTokenIfDue();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://x.test/api/v1/token/refresh');
    expect(calls[0].init.method).toBe('POST');
    expect(headers(calls[0]).Authorization).toBe('Bearer old');
    expect(tokens.value).toBe('new');
    expect(Math.abs((tokens.issued ?? 0) - Date.now())).toBeLessThan(5000);
  });

  it('does nothing for a token younger than 3 days', async () => {
    const { api, calls, tokens } = setup(refreshed, 'old');
    tokens.issued = Date.now() - 2 * DAY;
    await api.refreshTokenIfDue();
    expect(calls).toHaveLength(0);
    expect(tokens.value).toBe('old');
  });

  it('refreshes a token whose age is unknown', async () => {
    const { api, calls, tokens } = setup(refreshed, 'old');
    await api.refreshTokenIfDue();
    expect(calls).toHaveLength(1);
    expect(tokens.value).toBe('new');
  });

  it('does nothing without a token', async () => {
    const { api, calls } = setup(refreshed);
    await api.refreshTokenIfDue();
    expect(calls).toHaveLength(0);
  });

  it('two calls at once send one request', async () => {
    const { api, calls } = setup(refreshed, 'old');
    await Promise.all([api.refreshTokenIfDue(), api.refreshTokenIfDue()]);
    expect(calls).toHaveLength(1);
  });

  it('a 401 clears the token and rejects auth.expired', async () => {
    const { api, tokens } = setup(() => json(401, { message: 'Unauthenticated.' }), 'old');
    await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'auth.expired' });
    expect(tokens.value).toBeNull();
  });

  it('a 503 keeps the token and rejects', async () => {
    const { api, tokens } = setup(() => json(503, { message: 'down' }), 'old');
    await expect(api.refreshTokenIfDue()).rejects.toBeInstanceOf(ApiError);
    expect(tokens.value).toBe('old');
  });

  /** `cabin()` is sent with `old`; while it hangs a refresh stores `new`; then the first answer is released. */
  async function lateAnswer(afterRefresh: (url: string, init: RequestInit) => Response) {
    let release: (r: Response) => void = () => undefined;
    let first = true;
    const { api, calls, tokens } = setup((url, init) => {
      if (url.endsWith('/token/refresh')) return refreshed();
      if (first) {
        first = false;
        return new Promise<Response>((resolve) => { release = resolve; });
      }
      return afterRefresh(url, init);
    }, 'old');
    const late = api.cabin();
    late.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await api.refreshTokenIfDue();
    expect(tokens.value).toBe('new');
    release(json(401, { message: 'Unauthenticated.' }));
    return { api, calls, tokens, late };
  }

  it('a late 401 for a request sent with the old token is re-sent once with the new token', async () => {
    const { calls, tokens, late } = await lateAnswer(() => json(200, { active: null }));
    await expect(late).resolves.toEqual({ active: null });
    const cabinCalls = calls.filter((c) => c.url.endsWith('/cabin'));
    expect(cabinCalls).toHaveLength(2);
    expect(headers(cabinCalls[0]).Authorization).toBe('Bearer old');
    expect(headers(cabinCalls[1]).Authorization).toBe('Bearer new');
    expect(tokens.value).toBe('new');
  });

  it('a re-sent request that answers 401 too clears the token and rejects auth.expired', async () => {
    const { calls, tokens, late } = await lateAnswer(() => json(401, { message: 'Unauthenticated.' }));
    await expect(late).rejects.toMatchObject({ code: 'auth.expired' });
    expect(calls.filter((c) => c.url.endsWith('/cabin'))).toHaveLength(2);
    expect(tokens.value).toBeNull();
  });

  it('the driver is not signed out by the query cache in that race', async () => {
    const queryClient = createQueryClient({ queries: { retry: false } });
    queryClient.setQueryData(['me'], { ulid: 'd1' });
    const { tokens, late } = await lateAnswer(() => json(200, { active: null }));
    // the same call, but through the cache whose onError signs the driver out
    await expect(queryClient.fetchQuery({ queryKey: ['cabin'], queryFn: () => late })).resolves.toEqual({ active: null });
    expect(queryClient.getQueryData(['me'])).toEqual({ ulid: 'd1' });
    expect(tokens.value).toBe('new');
    queryClient.clear();
  });

  /**
   * `call` (a cabin load) and a refresh are both sent with `old`; the 401 for the cabin comes back while the refresh
   * still waits for its answer, then the refresh answers `new`.
   */
  async function earlyAnswer(call: (api: HttpApi) => Promise<unknown> = (api) => api.cabin()) {
    const refresh = deferred<Response>();
    const firstCabin = deferred<Response>();
    let first = true;
    const { api, calls, tokens } = setup((url) => {
      if (url.endsWith('/token/refresh')) return refresh.promise;
      if (first) {
        first = false;
        return firstCabin.promise;
      }
      return json(200, { active: null });
    }, 'old');
    const early = call(api);
    early.catch(() => undefined);
    await tick();
    const refreshing = api.refreshTokenIfDue();
    await tick();
    firstCabin.resolve(json(401, { message: 'Unauthenticated.' }));
    await tick();
    // the 401 waits for the refresh: the token is not cleared
    expect(tokens.value).toBe('old');
    refresh.resolve(json(200, { token: 'new' }));
    await refreshing;
    return { calls, tokens, early };
  }

  it('a 401 that arrives before the refresh answer waits for it, then is re-sent once with the new token', async () => {
    const { calls, tokens, early } = await earlyAnswer();
    await expect(early).resolves.toEqual({ active: null });
    const cabinCalls = calls.filter((c) => c.url.endsWith('/cabin'));
    expect(cabinCalls).toHaveLength(2);
    expect(headers(cabinCalls[0]).Authorization).toBe('Bearer old');
    expect(headers(cabinCalls[1]).Authorization).toBe('Bearer new');
    expect(tokens.value).toBe('new');
  });

  it('the driver is not signed out by the query cache when the 401 beats the refresh answer', async () => {
    const queryClient = createQueryClient({ queries: { retry: false } });
    queryClient.setQueryData(['me'], { ulid: 'd1' });
    const { tokens, early } = await earlyAnswer((api) => queryClient.fetchQuery({ queryKey: ['cabin'], queryFn: () => api.cabin() }));
    await expect(early).resolves.toEqual({ active: null });
    expect(queryClient.getQueryData(['me'])).toEqual({ ulid: 'd1' });
    expect(tokens.value).toBe('new');
    queryClient.clear();
  });

  /** `call` is sent with `old`; another driver signs in (`other` stored, no refresh); then the 401 for `old` comes. */
  async function lateAnswerAfterLogin(call: (api: HttpApi) => Promise<unknown> = (api) => api.cabin()) {
    const first = deferred<Response>();
    const { api, calls, tokens } = setup((url) => (url.endsWith('/cabin') && calls.length === 1 ? first.promise : json(200, { active: null })), 'old');
    const late = call(api);
    late.catch(() => undefined);
    await tick();
    tokens.value = 'other';
    first.resolve(unauthenticated());
    return { calls, tokens, late };
  }

  it('a late 401 is not re-sent with a token that no refresh stored (e.g. another login), and does not end that session', async () => {
    const { calls, tokens, late } = await lateAnswerAfterLogin();
    await expect(late).rejects.toMatchObject({ code: 'unknown' });
    expect(calls.filter((c) => c.url.endsWith('/cabin'))).toHaveLength(1);
    expect(tokens.value).toBe('other');
  });

  it('the driver signed in since is not signed out by the query cache', async () => {
    const queryClient = createQueryClient({ queries: { retry: false } });
    queryClient.setQueryData(['me'], { ulid: 'd2' });
    const { tokens, late } = await lateAnswerAfterLogin((api) => queryClient.fetchQuery({ queryKey: ['cabin'], queryFn: () => api.cabin() }));
    await expect(late).rejects.toMatchObject({ code: 'unknown' });
    expect(queryClient.getQueryData(['me'])).toEqual({ ulid: 'd2' });
    expect(tokens.value).toBe('other');
    queryClient.clear();
  });

  it('a late 401 is not re-sent when the token a refresh stored was replaced since, and does not end that session', async () => {
    const { calls, tokens, late } = await lateAnswerAfterRelogin();
    await expect(late).rejects.toMatchObject({ code: 'unknown' });
    expect(calls.filter((c) => c.url.endsWith('/cabin'))).toHaveLength(1);
    expect(tokens.value).toBe('tok2');
  });

  /** `cabin()` is sent with `old`; a refresh stores `new`; then another login stores `tok2`; then the 401 comes. */
  async function lateAnswerAfterRelogin() {
    const first = deferred<Response>();
    const { api, calls, tokens } = setup((url) => {
      if (url.endsWith('/token/refresh')) return refreshed();
      if (url.endsWith('/cabin') && calls.filter((c) => c.url.endsWith('/cabin')).length === 1) return first.promise;
      return json(200, { active: null });
    }, 'old');
    const late = api.cabin();
    late.catch(() => undefined);
    await tick();
    await api.refreshTokenIfDue();
    expect(tokens.value).toBe('new');
    tokens.value = 'tok2';
    first.resolve(json(401, { message: 'Unauthenticated.' }));
    return { calls, tokens, late };
  }

  it('logout while a refresh is pending waits for it and revokes the new token; the store ends empty', async () => {
    const refresh = deferred<Response>();
    const { api, calls, tokens } = setup((url) => (url.endsWith('/token/refresh') ? refresh.promise : new Response(null, { status: 204 })), 'old');
    const refreshing = api.refreshTokenIfDue();
    await tick();
    const loggingOut = api.logout();
    await tick();
    refresh.resolve(json(200, { token: 'new' }));
    await Promise.all([refreshing, loggingOut]);
    expect(tokens.value).toBeNull();
    const logoutCall = calls.find((c) => c.url.endsWith('/logout'));
    expect(logoutCall && headers(logoutCall).Authorization).toBe('Bearer new');
  });

  it('a login of another driver while a refresh is pending ends with the new driver’s token', async () => {
    const refresh = deferred<Response>();
    const { api, tokens } = setup((url) => {
      if (url.endsWith('/token/refresh')) return refresh.promise;
      if (url.endsWith('/login')) return json(200, { token: 'tok2', driver: { ulid: 'd2', name: 'Jovan' } });
      return new Response(null, { status: 204 });
    }, 'old');
    const refreshing = api.refreshTokenIfDue();
    await tick();
    const loggingIn = api.login('jovan@example.com', 'secret');
    await tick();
    refresh.resolve(json(200, { token: 'new' }));
    await Promise.all([refreshing, loggingIn]);
    expect(tokens.value).toBe('tok2');
  });

  it('a refresh answer that comes after the stored token changed is dropped, and logged without values', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (e) => void events.push(e) });
    const refresh = deferred<Response>();
    const { api, tokens } = setup(() => refresh.promise, 'old-tok');
    try {
      const refreshing = api.refreshTokenIfDue();
      await tick();
      tokens.value = 'other-tok';
      refresh.resolve(json(200, { token: 'fresh-tok' }));
      await refreshing;
    } finally {
      remove();
    }
    expect(tokens.value).toBe('other-tok');
    expect(events.filter((e) => e.message === 'refresh answer dropped')).toEqual([
      expect.objectContaining({ severity: 'info', source: 'app', area: 'auth.refresh' }),
    ]);
    expect(events.filter((e) => e.message === 'token refreshed')).toHaveLength(0);
    const logged = JSON.stringify(events);
    for (const value of ['old-tok', 'other-tok', 'fresh-tok']) {
      expect(logged).not.toContain(value);
    }
  });

  it('a secure-store failure while checking the token is logged once and rejects', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (e) => void events.push(e) });
    try {
      const broken: TokenStore = {
        get: async () => 'old',
        issuedAt: async () => { throw new Error('keychain locked'); },
        set: async () => {},
        clear: async () => {},
      };
      const api = new HttpApi({ baseUrl: 'https://x.test/api/v1', fetch: (async () => json(200, {})) as unknown as typeof fetch, tokens: broken, locale: () => 'sr', timezone: () => 'Europe/Belgrade' });
      await expect(api.refreshTokenIfDue()).rejects.toThrow('keychain locked');
    } finally {
      remove();
    }
    const errors = events.filter((e) => e.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ source: 'os', area: 'auth.refresh' });
  });

  /** TM-010. The server keeps the old token for a repeated refresh only (TL-004): every other call with it gets 401. */
  describe('a refresh answer that never came', () => {
    /**
     * The first refresh (sent with `old`) gets no answer although the server swapped the token; every later refresh
     * answers `later()`. The server takes `old` for a refresh only: any other call with it gets 401.
     */
    function lostAnswer(later: () => Response = refreshed) {
      let refreshes = 0;
      const { api, calls, tokens } = setup((url, init) => {
        if (url.endsWith('/token/refresh')) {
          refreshes += 1;
          if (refreshes === 1) throw new TypeError('Network request failed');
          return later();
        }
        if (url.endsWith('/login')) return json(200, { token: 'tok2', driver: { ulid: 'd2', name: 'Jovan' } });
        if (bearer(init) === 'Bearer old') return unauthenticated();
        return url.endsWith('/logout') ? new Response(null, { status: 204 }) : json(200, { active: null });
      }, 'old');
      return { api, calls, tokens };
    }

    it('the next call first repeats the refresh with the old token, then goes with the new one', async () => {
      const { api, calls, tokens } = lostAnswer();
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      expect(tokens.value).toBe('old');
      await expect(api.cabin()).resolves.toEqual({ active: null });
      expect(sent(calls)).toEqual([['/token/refresh', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer new']]);
      expect(tokens.value).toBe('new');
    });

    it('a 401 to the repeated refresh ends the session, and the call is never sent', async () => {
      const { api, calls, tokens } = lostAnswer(unauthenticated);
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.expired' });
      expect(tokens.value).toBeNull();
      expect(calls.filter((c) => c.url.endsWith('/cabin'))).toHaveLength(0);
    });

    it('still no signal: the call fails as network without being sent with the old token, and the next call tries again', async () => {
      let repeats = 0;
      const { api, calls, tokens } = lostAnswer(() => {
        repeats += 1;
        if (repeats === 1) throw new TypeError('Network request failed');
        return refreshed();
      });
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      await expect(api.cabin()).rejects.toMatchObject({ code: 'network' });
      expect(calls.filter((c) => c.url.endsWith('/cabin'))).toHaveLength(0);
      expect(tokens.value).toBe('old');
      await expect(api.cabin()).resolves.toEqual({ active: null });
      expect(sent(calls).filter(([path]) => path === '/cabin')).toEqual([['/cabin', 'Bearer new']]);
      expect(tokens.value).toBe('new');
    });

    it('calls at once wait for one repeated refresh', async () => {
      const { api, calls } = lostAnswer();
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      await Promise.all([api.cabin(), api.cabin()]);
      expect(calls.filter((c) => c.url.endsWith('/token/refresh'))).toHaveLength(2);
      expect(sent(calls).filter(([path]) => path === '/cabin')).toEqual([['/cabin', 'Bearer new'], ['/cabin', 'Bearer new']]);
    });

    it('an answer without a token counts as lost too', async () => {
      let refreshes = 0;
      const { api, calls, tokens } = setup((url) => {
        if (url.endsWith('/token/refresh')) {
          refreshes += 1;
          return refreshes === 1 ? json(200, {}) : refreshed();
        }
        return json(200, { active: null });
      }, 'old');
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'unknown' });
      await api.cabin();
      expect(sent(calls)).toEqual([['/token/refresh', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer new']]);
      expect(tokens.value).toBe('new');
    });

    it('logout goes at once; its 401 for the old token refreshes, and the new token is revoked', async () => {
      const { api, calls, tokens } = lostAnswer();
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      await api.logout();
      expect(sent(calls)).toEqual([
        ['/token/refresh', 'Bearer old'], ['/logout', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/logout', 'Bearer new'],
      ]);
      expect(tokens.value).toBeNull();
    });

    it('logout still reaches the server when the refresh keeps failing, so a token it never swapped is revoked', async () => {
      const { api, calls, tokens } = setup((url) => {
        if (url.endsWith('/token/refresh')) throw new TypeError('Network request failed');
        return new Response(null, { status: 204 });
      }, 'old');
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      await api.logout();
      expect(sent(calls)).toEqual([['/token/refresh', 'Bearer old'], ['/logout', 'Bearer old']]);
      expect(tokens.value).toBeNull();
    });

    it('a login meanwhile revokes the new token first, then signs the other driver in', async () => {
      const { api, calls, tokens } = lostAnswer();
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      await api.login('jovan@example.com', 'secret');
      expect(sent(calls)).toEqual([
        ['/token/refresh', 'Bearer old'], ['/logout', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/logout', 'Bearer new'],
        ['/login', undefined],
      ]);
      expect(tokens.value).toBe('tok2');
    });

    it.each([
      ['429', json(429, { code: 'auth.throttled', params: { seconds: 30 } })],
      ['422', json(422, { code: 'validation.invalid', params: {} })],
    ])('a refresh the server answered (%s) is no lost answer: the next call goes with the token at once', async (_status, answer) => {
      const { api, calls } = setup((url) => (url.endsWith('/token/refresh') ? answer.clone() : json(200, { active: null })), 'old');
      await expect(api.refreshTokenIfDue()).rejects.toBeInstanceOf(ApiError);
      await api.cabin();
      expect(sent(calls)).toEqual([['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer old']]);
    });

    it.each([
      ['403', json(403, { code: 'forbidden', params: {} })],
      ['422', json(422, { code: 'validation.invalid', params: {} })],
    ])('a repeated refresh refused with a code (%s) fails the call as unknown, so the outbox keeps its point', async (_status, answer) => {
      const { api, calls } = lostAnswer(() => answer.clone());
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      await expect(api.cabin()).rejects.toMatchObject({ code: 'unknown' });
      expect(sent(calls)).toEqual([['/token/refresh', 'Bearer old'], ['/token/refresh', 'Bearer old']]);
    });

    it('a sign-out forgets the unfinished refresh, and a refresh failing after it writes nothing back', async () => {
      const memory = (api: HttpApi) => (api as unknown as { unfinishedRefresh: string | null }).unfinishedRefresh;
      const { api } = lostAnswer();
      await expect(api.refreshTokenIfDue()).rejects.toMatchObject({ code: 'network' });
      expect(memory(api)).toBe('old');
      await api.logout();
      expect(memory(api)).toBeNull();

      const gate = deferred<void>();
      const logoutAnswer = deferred<Response>();
      const late = setup(async (url) => {
        if (url.endsWith('/logout')) return logoutAnswer.promise;
        await gate.promise;
        throw new TypeError('Network request failed');
      }, 'old');
      const out = late.api.logout();
      await until(() => late.calls.length > 0);
      const refresh = late.api.refreshTokenIfDue();
      refresh.catch(() => undefined);
      await until(() => late.calls.length >= 2);
      logoutAnswer.resolve(new Response(null, { status: 204 }));
      await out;
      gate.resolve();
      await expect(refresh).rejects.toMatchObject({ code: 'network' });
      expect(memory(late.api)).toBeNull();
    });

    it('a new token that could not be stored counts as a lost answer', async () => {
      let refreshes = 0;
      const { api, calls, tokens } = setup((url, init) => {
        if (url.endsWith('/token/refresh')) {
          refreshes += 1;
          return json(200, { token: refreshes === 1 ? 'lost' : 'new' });
        }
        return bearer(init) === 'Bearer new' ? json(200, { active: null }) : unauthenticated();
      }, 'old');
      const set = tokens.set;
      let failed = false;
      tokens.set = async (t: string) => {
        if (!failed) {
          failed = true;
          throw new Error('keychain locked');
        }
        await set(t);
      };
      await expect(api.refreshTokenIfDue()).rejects.toThrow('keychain locked');
      expect(tokens.value).toBe('old');
      await expect(api.cabin()).resolves.toEqual({ active: null });
      expect(sent(calls)).toEqual([['/token/refresh', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer new']]);
    });
  });

  describe('a 401 for the token stored now (the app restarted after a lost refresh answer)', () => {
    /** The server takes `old` only for a refresh; `new` for everything. */
    function oldOnlyForRefresh(refresh: () => Response = refreshed) {
      return setup((url, init) => {
        if (url.endsWith('/token/refresh')) return refresh();
        return bearer(init) === 'Bearer new' ? json(200, { active: null }) : unauthenticated();
      }, 'old');
    }

    it('first refreshes with it, then re-sends the call once with the new token; nobody is signed out', async () => {
      const queryClient = createQueryClient({ queries: { retry: false } });
      queryClient.setQueryData(['me'], { ulid: 'd1' });
      const { api, calls, tokens } = oldOnlyForRefresh();
      await expect(queryClient.fetchQuery({ queryKey: ['cabin'], queryFn: () => api.cabin() })).resolves.toEqual({ active: null });
      expect(sent(calls)).toEqual([['/cabin', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer new']]);
      expect(tokens.value).toBe('new');
      expect(queryClient.getQueryData(['me'])).toEqual({ ulid: 'd1' });
      queryClient.clear();
    });

    it('a refused refresh ends the session, as before', async () => {
      const { api, calls, tokens } = oldOnlyForRefresh(unauthenticated);
      await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.expired' });
      expect(sent(calls)).toEqual([['/cabin', 'Bearer old'], ['/token/refresh', 'Bearer old']]);
      expect(tokens.value).toBeNull();
    });

    it('a refresh with no answer fails the call as network, keeps the token, and the next call refreshes first', async () => {
      let refreshes = 0;
      const { api, calls, tokens } = oldOnlyForRefresh(() => {
        refreshes += 1;
        if (refreshes === 1) throw new TypeError('Network request failed');
        return refreshed();
      });
      await expect(api.cabin()).rejects.toMatchObject({ code: 'network' });
      expect(tokens.value).toBe('old');
      await expect(api.cabin()).resolves.toEqual({ active: null });
      expect(sent(calls)).toEqual([
        ['/cabin', 'Bearer old'], ['/token/refresh', 'Bearer old'],
        ['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer new'],
      ]);
    });

    it('a refresh answer without a token fails the call as network and keeps the token', async () => {
      const { api, calls, tokens } = oldOnlyForRefresh(() => json(200, {}));
      await expect(api.cabin()).rejects.toMatchObject({ code: 'network' });
      expect(sent(calls)).toEqual([['/cabin', 'Bearer old'], ['/token/refresh', 'Bearer old']]);
      expect(tokens.value).toBe('old');
    });

    it('a re-sent call that gets 401 again ends the session', async () => {
      const { api, calls, tokens } = setup((url) => (url.endsWith('/token/refresh') ? refreshed() : unauthenticated()), 'old');
      await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.expired' });
      expect(sent(calls)).toEqual([['/cabin', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer new']]);
      expect(tokens.value).toBeNull();
    });

    it('another driver signs in while that refresh runs: the call is not re-sent with their token, and their session stays', async () => {
      const refresh = deferred<Response>();
      const { api, calls, tokens } = setup((url, init) => {
        if (url.endsWith('/token/refresh')) return refresh.promise;
        return bearer(init) === 'Bearer old' ? unauthenticated() : json(200, { active: null });
      }, 'old');
      const call = api.cabin();
      call.catch(() => undefined);
      await until(() => calls.some((c) => c.url.endsWith('/token/refresh')));
      tokens.value = 'other';
      refresh.resolve(refreshed());
      await expect(call).rejects.toMatchObject({ code: 'unknown' });
      expect(calls.filter((c) => c.url.endsWith('/cabin'))).toHaveLength(1);
      expect(tokens.value).toBe('other');
    });

    it('a session that really ended: every call in flight gets auth.expired, none an unknown error', async () => {
      const { api, tokens } = setup(() => unauthenticated(), 'old');
      const results = await Promise.allSettled([api.cabin(), api.cabin()]);
      expect(results.map((r) => (r.status === 'rejected' ? (r.reason as ApiError).code : r.status))).toEqual(['auth.expired', 'auth.expired']);
      expect(tokens.value).toBeNull();
    });

    it.each([
      ['403', json(403, { code: 'forbidden', params: {} })],
      ['422', json(422, { code: 'validation.invalid', params: {} })],
    ])('a refresh the server refuses outright (%s): that 401 stands and the session ends', async (_status, answer) => {
      const { api, tokens } = oldOnlyForRefresh(() => answer.clone());
      await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.expired' });
      expect(tokens.value).toBeNull();
    });

    it.each([
      ['429', json(429, { code: 'auth.throttled', params: { seconds: 30 } })],
      ['500', json(500, { code: 'server.error', params: {} })],
    ])('a busy server (%s) fails the call as network and the session stays', async (_status, answer) => {
      const { api, calls, tokens } = oldOnlyForRefresh(() => answer.clone());
      await expect(api.cabin()).rejects.toMatchObject({ code: 'network' });
      expect(sent(calls)).toEqual([['/cabin', 'Bearer old'], ['/token/refresh', 'Bearer old']]);
      expect(tokens.value).toBe('old');
    });

    it('a 401 while an ordinary refresh goes unanswered: the call fails as network, with no second refresh on that link', async () => {
      const gate = deferred<void>();
      const { api, calls, tokens } = setup(async (url) => {
        if (!url.endsWith('/token/refresh')) return unauthenticated();
        await gate.promise;
        throw new TypeError('Network request failed');
      }, 'old');
      const refresh = api.refreshTokenIfDue();
      refresh.catch(() => undefined);
      await until(() => calls.length > 0);
      const call = api.cabin();
      call.catch(() => undefined);
      await until(() => calls.length >= 2);
      await tick();
      gate.resolve();
      await expect(call).rejects.toMatchObject({ code: 'network' });
      await expect(refresh).rejects.toMatchObject({ code: 'network' });
      expect(sent(calls)).toEqual([['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer old']]);
      expect(tokens.value).toBe('old');
    });

    it('an ordinary refresh that found the token young does not stop the forced one', async () => {
      const gate = deferred<void>();
      const { api, calls, tokens } = oldOnlyForRefresh();
      tokens.issued = Date.now();
      tokens.issuedAt = async () => {
        await gate.promise;
        return tokens.issued;
      };
      const ordinary = api.refreshTokenIfDue();
      const call = api.cabin();
      await until(() => calls.length > 0);
      await tick();
      gate.resolve();
      await ordinary;
      await expect(call).resolves.toEqual({ active: null });
      expect(sent(calls)).toEqual([['/cabin', 'Bearer old'], ['/token/refresh', 'Bearer old'], ['/cabin', 'Bearer new']]);
    });
  });

  describe('a refresh racing a sign-in', () => {
    it('loginTwoFactor waits for a refresh in flight before it signs in', async () => {
      const refresh = deferred<Response>();
      const { api, calls, tokens } = setup((url) => {
        if (url.endsWith('/token/refresh')) return refresh.promise;
        return json(200, { token: 'tok-2fa', driver: { ulid: 'd2', name: 'Jovan' } });
      }, 'old');
      const ordinary = api.refreshTokenIfDue();
      ordinary.catch(() => undefined);
      await until(() => calls.length > 0);
      const signIn = api.loginTwoFactor('c40', { code: '123456' });
      for (let i = 0; i < 5; i += 1) await tick();
      expect(calls.map((c) => new URL(c.url).pathname)).toEqual(['/api/v1/token/refresh']);
      refresh.resolve(unauthenticated());
      await expect(signIn).resolves.toMatchObject({ ulid: 'd2' });
      expect(tokens.value).toBe('tok-2fa');
    });

    it("a refresh's late 401 after another token was stored does not end that session", async () => {
      const refresh = deferred<Response>();
      const { api, calls, tokens } = setup(() => refresh.promise, 'old');
      const ordinary = api.refreshTokenIfDue();
      ordinary.catch(() => undefined);
      await until(() => calls.length > 0);
      tokens.value = 'other';
      refresh.resolve(unauthenticated());
      await expect(ordinary).rejects.toMatchObject({ code: 'unknown' });
      expect(tokens.value).toBe('other');
    });
  });
});

describe('HttpApi two-factor sign-in', () => {
  const challengeBody = { code: 'auth.two_factor_required', params: { challenge: 'c40' } };
  const signedIn = { token: 'tok-2fa', driver: { ulid: 'd1', name: 'Marko' } };

  it('a 422 auth.two_factor_required with a challenge resolves two_factor and stores no token', async () => {
    const { api, tokens } = setup(() => json(422, challengeBody));
    await expect(api.login('a@b.rs', 'secret')).resolves.toEqual({ kind: 'two_factor', challenge: 'c40' });
    expect(tokens.value).toBeNull();
  });

  it('the same 422 without a challenge rejects unknown', async () => {
    const { api, tokens } = setup(() => json(422, { code: 'auth.two_factor_required', params: [] }));
    await expect(api.login('a@b.rs', 'secret')).rejects.toMatchObject({ code: 'unknown' });
    expect(tokens.value).toBeNull();
  });

  it('an empty challenge rejects unknown', async () => {
    const { api } = setup(() => json(422, { code: 'auth.two_factor_required', params: { challenge: '' } }));
    await expect(api.login('a@b.rs', 'secret')).rejects.toMatchObject({ code: 'unknown' });
  });

  it('loginTwoFactor sends the challenge, the code and a device name, and stores the token', async () => {
    const { api, calls, tokens } = setup(() => json(200, signedIn));
    const driver = await api.loginTwoFactor('c40', { code: '123456' });
    expect(driver.name).toBe('Marko');
    expect(calls[0].url).toBe('https://x.test/api/v1/login/two-factor');
    expect(calls[0].init.method).toBe('POST');
    const body = JSON.parse(calls[0].init.body as string);
    expect(Object.keys(body).sort()).toEqual(['challenge', 'code', 'device_name']);
    expect(body).toMatchObject({ challenge: 'c40', code: '123456' });
    expect(typeof body.device_name).toBe('string');
    expect(tokens.value).toBe('tok-2fa');
  });

  it('loginTwoFactor with a recovery code sends recovery_code and no code', async () => {
    const { api, calls } = setup(() => json(200, signedIn));
    await api.loginTwoFactor('c40', { recovery_code: 'R' });
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({ challenge: 'c40', recovery_code: 'R' });
    expect(body).not.toHaveProperty('code');
  });

  it('a 422 auth.two_factor_invalid rejects with that code and stores nothing', async () => {
    const { api, tokens } = setup(() => json(422, { code: 'auth.two_factor_invalid', params: [] }));
    await expect(api.loginTwoFactor('c40', { code: '000000' })).rejects.toMatchObject({ code: 'auth.two_factor_invalid' });
    expect(tokens.value).toBeNull();
  });

  it('a JSON 401 at /login/two-factor rejects auth.invalid and never clears the token', async () => {
    const { api, tokens } = setup(() => json(401, { message: 'Unauthenticated.' }));
    const clear = jest.spyOn(tokens, 'clear');
    await expect(api.loginTwoFactor('c40', { code: '123456' })).rejects.toMatchObject({ code: 'auth.invalid' });
    expect(clear).not.toHaveBeenCalled();
  });

  it('logs neither the challenge nor the code', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (e) => void events.push(e) });
    try {
      const first = setup(() => json(422, challengeBody));
      await first.api.login('a@b.rs', 'secret');
      const ok = setup(() => json(200, signedIn));
      await ok.api.loginTwoFactor('c40', { code: '123456' });
      const bad = setup(() => json(422, { code: 'auth.two_factor_invalid', params: {} }));
      await expect(bad.api.loginTwoFactor('c40', { code: '123456' })).rejects.toBeDefined();
    } finally {
      remove();
    }
    // Without the random trace ids: their hex may hold „c40” by chance.
    const all = JSON.stringify(events.map((e) => (e.http ? { ...e, http: { ...e.http, trace_id: '' } } : e)));
    expect(events.length).toBeGreaterThan(0);
    expect(all).not.toContain('c40');
    expect(all).not.toContain('123456');
  });
});

describe('HttpApi auth and headers', () => {
  it('login posts credentials with a device name and stores the token', async () => {
    const { api, calls, tokens } = setup(() => json(200, { token: 'tok-1', driver: { ulid: 'd1', name: 'Marko' } }));
    const result = await api.login('a@b.rs', 'secret');
    expect(result).toMatchObject({ kind: 'signed_in', driver: { name: 'Marko' } });
    expect(calls[0].url).toBe('https://x.test/api/v1/login');
    expect(calls[0].init.method).toBe('POST');
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({ email: 'a@b.rs', password: 'secret' });
    expect(typeof body.device_name).toBe('string');
    expect(tokens.value).toBe('tok-1');
  });

  it('login and loginTwoFactor send the device name the app reads (it may take a storage read)', async () => {
    const calls: Call[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return json(200, { token: 'tok-1', driver: { ulid: 'd1', name: 'Marko' } });
    }) as unknown as typeof fetch;
    const api = new HttpApi({
      baseUrl: 'https://x.test/api/v1', fetch: fetchFn, tokens: memoryTokens(), locale: () => 'sr', timezone: () => 'Europe/Belgrade',
      deviceName: () => Promise.resolve('Pixel 8 · k3x9q2'),
    });

    await api.login('a@b.rs', 'secret');
    await api.loginTwoFactor('c40', { code: '123456' });

    const names = calls.filter((c) => c.url.includes('/login')).map((c) => JSON.parse(c.init.body as string).device_name);
    expect(names).toEqual(['Pixel 8 · k3x9q2', 'Pixel 8 · k3x9q2']);
  });

  it('sends the bearer token, locale and timezone on the next request', async () => {
    const { api, calls } = setup((url) => (url.endsWith('/login') ? json(200, { token: 'tok-1', driver: {} }) : json(200, { active: null })));
    await api.login('a@b.rs', 'secret');
    await api.cabin();
    expect(headers(calls[1])).toMatchObject({
      Authorization: 'Bearer tok-1', 'Accept-Language': 'sr', 'X-Timezone': 'Europe/Belgrade', Accept: 'application/json',
    });
  });

  it('sends the Cloudflare service token on every request', async () => {
    const { api, calls } = setup((url) => (url.endsWith('/login') ? json(200, { token: 'tok-1', driver: {} }) : json(200, {})), null, { clientId: 'id-1', clientSecret: 'sec-1' });
    await api.cabin();
    await api.login('a@b.rs', 'secret');
    for (const call of calls) {
      expect(headers(call)).toMatchObject({ 'CF-Access-Client-Id': 'id-1', 'CF-Access-Client-Secret': 'sec-1' });
    }
    expect(calls).toHaveLength(2);
  });

  it('sends no Cloudflare headers without a token', async () => {
    const { api, calls } = setup(() => json(200, {}));
    await api.cabin();
    expect(headers(calls[0])['CF-Access-Client-Id']).toBeUndefined();
    expect(headers(calls[0])['CF-Access-Client-Secret']).toBeUndefined();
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

  it('on 401 mid-session clears the token and rejects auth.expired (the session ended)', async () => {
    const { api, tokens } = setup(() => json(401, { message: 'Unauthenticated.' }), 'old');
    await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.expired' });
    expect(tokens.value).toBeNull();
  });

  it('on 401 at login rejects auth.invalid (wrong email or password)', async () => {
    const { api, tokens } = setup(() => json(401, { message: 'Unauthenticated.' }));
    await expect(api.login('a@b.rs', 'wrong')).rejects.toMatchObject({ code: 'auth.invalid' });
    expect(tokens.value).toBeNull();
  });

  it('login first revokes a token left from an earlier session, then stores the new one', async () => {
    const { api, calls, tokens } = setup((url) => (url.endsWith('/login') ? json(200, { token: 'new', driver: {} }) : new Response(null, { status: 204 })), 'old');
    await api.login('a@b.rs', 'secret');
    expect(calls.map((c) => c.url)).toEqual(['https://x.test/api/v1/logout', 'https://x.test/api/v1/login']);
    expect(headers(calls[0]).Authorization).toBe('Bearer old');
    expect(headers(calls[1]).Authorization).toBeUndefined();
    expect(tokens.value).toBe('new');
  });

  it('turns a 422 code this app does not know into unknown, and keeps only flat string params', async () => {
    const newer = setup(() => json(422, { code: 'trip.vehicle_inspection_due', params: { date: '2026-12-01' }, message: 'x' }));
    await expect(newer.api.startTrip('t1')).rejects.toMatchObject({ code: 'unknown', params: {} });
    for (const code of ['constructor', '__proto__', 'toString']) {
      const odd = setup(() => json(422, { code, params: {} }));
      await expect(odd.api.startTrip('t1')).rejects.toMatchObject({ code: 'unknown' });
    }
    const messy = setup(() => json(422, { code: 'trip.not_behind_truck', params: { plate: 'BG 1', n: 3, nested: { a: 1 }, list: [1] } }));
    await expect(messy.api.startTrip('t1')).rejects.toMatchObject({ code: 'trip.not_behind_truck', params: { plate: 'BG 1', n: '3' } });
    const arrayParams = setup(() => json(422, { code: 'trip.truck_busy', params: ['x'] }));
    await expect(arrayParams.api.startTrip('t1')).rejects.toMatchObject({ params: {} });
  });

  it('puts an id from outside the app into the path as one encoded segment', async () => {
    const { api, calls } = setup(undefined, 'tok');
    await api.rejectTrip('../company/leave?x=', 'Kvar');
    expect(calls[0].url).toBe('https://x.test/api/v1/trips/..%2Fcompany%2Fleave%3Fx%3D/reject');
  });

  describe('timeouts', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const never = () => new Promise<Response>(() => undefined);

    it('fails a request that hangs as network after the timeout, and aborts it', async () => {
      const { api, calls } = setup(never, 'tok');
      const result = api.advanceStatus('T1', 'S1');
      const outcome = expect(result).rejects.toMatchObject({ code: 'network' });
      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      expect(calls[0].init.signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await outcome;
      expect(calls[0].init.signal?.aborted).toBe(true);
    });

    it('gives the CMR upload longer', async () => {
      const { api } = setup(never, 'tok');
      let settled = false;
      const result = api.completeTrip('T1', { uri: 'file:///cmr.jpg', name: 'cmr.jpg', mime: 'image/jpeg' }).catch((e: unknown) => {
        settled = true;
        throw e;
      });
      const outcome = expect(result).rejects.toMatchObject({ code: 'network' });
      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS - REQUEST_TIMEOUT_MS);
      await outcome;
    });

    it('gives the CMR download 90 s, while a JSON request still fails at 20 s', async () => {
      expect(CMR_TIMEOUT_MS).toBe(90_000);
      const { api } = setup(never, 'tok');
      let settled = false;
      const download = api.cmrFile('T1').catch((e: unknown) => {
        settled = true;
        throw e;
      });
      const downloadOutcome = expect(download).rejects.toMatchObject({ code: 'network' });
      const jsonOutcome = expect(api.cabin()).rejects.toMatchObject({ code: 'network' });

      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      await jsonOutcome;
      expect(settled).toBe(false);

      await jest.advanceTimersByTimeAsync(CMR_TIMEOUT_MS - REQUEST_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await downloadOutcome;
    });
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
    const { api } = setup(() => json(422, { message: 'The given data was invalid.' }));
    await expect(api.cabin()).rejects.toMatchObject({ code: 'unknown' });
  });

  it('logout posts and clears the token even if the server fails', async () => {
    const { api, calls, tokens } = setup(() => json(500, {}), 'tok');
    await api.logout();
    expect(calls[0].url).toBe('https://x.test/api/v1/logout');
    expect(tokens.value).toBeNull();
  });

  it('logout never fails because the secure store does', async () => {
    const { api, tokens } = setup(() => new Response(null, { status: 204 }), 'tok');
    tokens.clear = () => Promise.reject(new Error('keychain'));
    await expect(api.logout()).resolves.toBeUndefined();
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
  const cases: [string, (a: HttpApi) => Promise<unknown>, string, string, unknown?][] = [
    ['updateMe', (a) => a.updateMe({ name: 'M' }), 'PATCH', '/me', { name: 'M' }],
    ['cabin', (a) => a.cabin(), 'GET', '/cabin'],
    ['plannedTrips', (a) => a.plannedTrips(), 'GET', '/trips/planned'],
    ['trip', (a) => a.trip('T1'), 'GET', '/trips/T1'],
    ['acceptTrip', (a) => a.acceptTrip('T1'), 'POST', '/trips/T1/accept'],
    ['rejectTrip', (a) => a.rejectTrip('T1', 'Kvar'), 'POST', '/trips/T1/reject', { reason: 'Kvar' }],
    ['startTrip', (a) => a.startTrip('T1'), 'POST', '/trips/T1/start'],
    ['advanceStatus', (a) => a.advanceStatus('T1', 'S1'), 'POST', '/trips/T1/advance-status', { expected_status_ulid: 'S1' }],
    ['sendStatusLocation', (a) => a.sendStatusLocation('T1', 'S1', { lat: 1.5, lng: 2.5 }), 'PUT', '/trips/T1/statuses/S1/location', { lat: 1.5, lng: 2.5 }],
    ['sendPauseLocation start', (a) => a.sendPauseLocation('T1', 'P1', 'start', { lat: 1.5, lng: 2.5 }), 'PUT', '/trips/T1/pauses/P1/location', { point: 'start', lat: 1.5, lng: 2.5 }],
    ['sendPauseLocation end', (a) => a.sendPauseLocation('T1', 'P1', 'end', { lat: 1.5, lng: 2.5 }), 'PUT', '/trips/T1/pauses/P1/location', { point: 'end', lat: 1.5, lng: 2.5 }],
    [
      'reportMovement',
      (a) => a.reportMovement('T1', 'P1', { detectedAt: '2026-12-05T10:00:00.000Z', coords: { lat: 1.5, lng: 2.5 }, speedKmh: 50 }),
      'POST', '/trips/T1/pauses/P1/movement', { detected_at: '2026-12-05T10:00:00.000Z', lat: 1.5, lng: 2.5, speed_kmh: 50 },
    ],
    ['pauseKinds', (a) => a.pauseKinds('T1'), 'GET', '/pause-kinds?trip=T1'],
    ['startPause', (a) => a.startPause('T1', 'break'), 'POST', '/trips/T1/pauses', { kind: 'break' }],
    ['endPause', (a) => a.endPause('T1'), 'POST', '/trips/T1/pauses/end'],
    ['schengen', (a) => a.schengen(), 'GET', '/schengen'],
    ['recordBorderCrossing', (a) => a.recordBorderCrossing('enter'), 'POST', '/eu-crossings/border', { direction: 'enter' }],
    ['addCrossing', (a) => a.addCrossing({ kind: 'single', direction: 'exit', at: '2026-11-01T10:00:00Z' }), 'POST', '/eu-crossings', { kind: 'single', direction: 'exit', at: '2026-11-01T10:00:00Z' }],
    ['crossingRemovalPlan', (a) => a.crossingRemovalPlan('C1'), 'GET', '/eu-crossings/C1/removal-plan'],
    ['undoCrossing', (a) => a.undoCrossing('C1'), 'DELETE', '/eu-crossings/C1'],
    ['addStay', (a) => a.addStay({ entered_on: '2026-12-12', exited_on: null }), 'POST', '/eu-stays', { entered_on: '2026-12-12', exited_on: null }],
    ['changeStay', (a) => a.changeStay('S1', { entered_on: '2026-12-12', exited_on: '2026-12-16' }), 'PUT', '/eu-stays/S1', { entered_on: '2026-12-12', exited_on: '2026-12-16' }],
    ['removeStay', (a) => a.removeStay('S1'), 'DELETE', '/eu-stays/S1'],
    ['myVehicles', (a) => a.myVehicles(), 'GET', '/my-vehicles'],
    ['companyRequests', (a) => a.companyRequests(), 'GET', '/company-requests'],
    ['acceptRequest', (a) => a.acceptRequest('R1'), 'POST', '/company-requests/R1/accept'],
    ['declineRequest', (a) => a.declineRequest('R1'), 'POST', '/company-requests/R1/decline'],
    ['leaveCompany', (a) => a.leaveCompany(), 'POST', '/company/leave'],
    ['notifications', (a) => a.notifications(), 'GET', '/notifications'],
    ['markNotificationRead', (a) => a.markNotificationRead('3f2c9a1e-5b7d-4c3a-9e1f-0a1b2c3d4e5f'), 'POST', '/notifications/3f2c9a1e-5b7d-4c3a-9e1f-0a1b2c3d4e5f/read'],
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

  it('a stay overlap keeps the dates of the stay it hits, an empty exit included', async () => {
    const { api } = setup(() => json(422, { code: 'crossing.stay_overlaps', params: { entered: '2026-11-02', exited: '' } }), 'tok');
    await expect(api.addStay({ entered_on: '2026-11-01', exited_on: '2026-11-05' })).rejects.toMatchObject({ code: 'crossing.stay_overlaps', params: { entered: '2026-11-02', exited: '' } });
  });

  it('204 responses resolve to undefined', async () => {
    const { api } = setup(() => new Response(null, { status: 204 }), 'tok');
    await expect(api.acceptTrip('T1')).resolves.toBeUndefined();
  });

  it('completeTrip with a file sends multipart without a manual Content-Type', async () => {
    const { api, calls } = setup(undefined, 'tok');
    const append = jest.spyOn(FormData.prototype, 'append');
    await api.completeTrip('T1', file);
    // A Blob-like File Expo's fetch can read (`bytes()`), never React Native's `{ uri, name, type }`, which it refuses.
    const part = append.mock.calls[0][1] as unknown as { uri: string; name: string; type: string; bytes: () => Promise<Uint8Array> };
    expect(append.mock.calls[0][0]).toBe('cmr');
    expect(part).toBeInstanceOf(File);
    expect(typeof part.bytes).toBe('function');
    expect(part).toMatchObject({ uri: 'file:///cmr.jpg', name: 'cmr.jpg', type: 'image/jpeg' });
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

describe('HttpApi and Cloudflare', () => {
  const html = (status: number) => new Response('<html></html>', { status, headers: { 'Content-Type': 'text/html' } });

  it('treats an HTML page as a Cloudflare refusal', async () => {
    const { api } = setup(() => html(200), 'tok-1');
    await expect(api.cabin()).rejects.toMatchObject({ code: 'access.denied' });
  });

  it('treats an HTML 403 as a Cloudflare refusal', async () => {
    const { api } = setup(() => html(403), 'tok-1');
    await expect(api.cabin()).rejects.toMatchObject({ code: 'access.denied' });
  });

  it('reads an HTML 5xx as a server error, not a refusal', async () => {
    const { api, tokens } = setup(() => html(502), 'tok-1');
    await expect(api.cabin()).rejects.toMatchObject({ code: 'unknown' });
    expect(tokens.value).toBe('tok-1');
  });

  it('keeps the token on an HTML 401', async () => {
    const { api, tokens } = setup(() => html(401), 'tok-1');
    await expect(api.cabin()).rejects.toMatchObject({ code: 'access.denied' });
    expect(tokens.value).toBe('tok-1');
  });

  it('still reads a JSON 401 as an ended session', async () => {
    const { api, tokens } = setup(
      () => new Response(JSON.stringify({ message: 'x' }), { status: 401, headers: { 'Content-Type': 'application/json; charset=utf-8' } }),
      'tok-1',
    );
    await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.expired' });
    expect(tokens.value).toBeNull();
  });

  it('accepts a 204 with no content type', async () => {
    const { api } = setup();
    await expect(api.cabin()).resolves.toBeUndefined();
  });
});

describe('error bodies on every status', () => {
  it.each([
    [403, 'forbidden'], [404, 'not_found'], [500, 'server.error'], [405, 'request.invalid'], [422, 'validation.invalid'],
  ])('reads the code of a %i body: %s', async (status, code) => {
    const { api } = setup(() => json(status, { code, params: {} }), 'tok-1');
    await expect(api.trip('T1')).rejects.toMatchObject({ code });
  });

  it('429 carries the seconds', async () => {
    const { api } = setup(() => json(429, { code: 'auth.throttled', params: { seconds: 42 } }));
    await expect(api.trip('T1')).rejects.toMatchObject({ code: 'auth.throttled', params: { seconds: '42' } });
  });

  it('a non-JSON 429 is too many attempts, 60 s', async () => {
    const { api } = setup(() => new Response('<html>', { status: 429, headers: { 'Content-Type': 'text/html' } }));
    await expect(api.trip('T1')).rejects.toMatchObject({ code: 'auth.throttled', params: { seconds: '60' } });
  });

  it.each([
    [403, 'unknown'], [404, 'unknown'], [429, 'unknown'], [500, 'unknown'],
  ])('an unknown code on a %i body is %s', async (status, expected) => {
    const { api } = setup(() => json(status, { code: 'brand.new', params: {} }));
    await expect(api.trip('T1')).rejects.toMatchObject({ code: expected });
  });

  it.each(['access.denied', 'network', 'unknown'])('the app-only code %s in a 422 body is unknown', async (code) => {
    const { api } = setup(() => json(422, { code, params: {} }));
    await expect(api.trip('T1')).rejects.toMatchObject({ code: 'unknown' });
  });

  it('a body {code: network} with 422 is unknown', async () => {
    const { api } = setup(() => json(422, { code: 'network', params: {} }));
    await expect(api.trip('T1')).rejects.toMatchObject({ code: 'unknown', params: {} });
  });

  it.each([
    ['no params', {}],
    ['params []', { params: [] }],
    ['params without seconds', { params: { other: 'x' } }],
  ])('a throttled body with %s gets 60 seconds', async (_title, extra) => {
    const { api } = setup(() => json(429, { code: 'auth.throttled', ...extra }));
    await expect(api.trip('T1')).rejects.toMatchObject({ code: 'auth.throttled', params: { seconds: '60' } });
  });

  it('params sent as [] are empty', async () => {
    const { api } = setup(() => json(422, { code: 'auth.invalid', params: [] }));
    await expect(api.login('a@b.rs', 'x')).rejects.toMatchObject({ code: 'auth.invalid', params: {} });
  });

  it('401 still clears the token and is auth.expired', async () => {
    const { api, tokens } = setup(() => json(401, { code: 'auth.expired', params: {} }), 'tok-1');
    await expect(api.cabin()).rejects.toMatchObject({ code: 'auth.expired' });
    expect(tokens.value).toBeNull();
  });

  it('server.error and request.invalid are logged as error, forbidden as warn', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (e) => void events.push(e) });
    try {
      for (const [status, code] of [[500, 'server.error'], [405, 'request.invalid'], [403, 'forbidden']] as const) {
        const { api } = setup(() => json(status, { code, params: {} }), 'tok-1');
        await api.trip('T1').catch(() => undefined);
      }
    } finally {
      remove();
    }
    expect(events.map((e) => e.severity)).toEqual(['error', 'error', 'warn']);
  });
});

describe('HttpApi logging', () => {
  const removers: (() => void)[] = [];
  const attach = () => {
    const events: LogEvent[] = [];
    const contexts: LogContext[] = [];
    removers.push(addSink({ write: (e, c) => { events.push(e); contexts.push(c); } }));
    return { events, contexts };
  };
  afterEach(() => {
    while (removers.length) removers.pop()?.();
    jest.useRealTimers();
  });

  it('every request sends a traceparent', async () => {
    const { api, calls } = setup(() => json(200, {}));
    await api.cabin();
    await api.cabin();
    for (const call of calls) expect(headers(call).traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(headers(calls[0]).traceparent).not.toBe(headers(calls[1]).traceparent);
  });

  it('pauseKinds sends the trip as a query value and logs the route without it', async () => {
    const { events } = attach();
    const { api, calls } = setup(() => json(200, []));
    await api.pauseKinds('01JABCDEF');
    expect(calls[0].url).toBe('https://x.test/api/v1/pause-kinds?trip=01JABCDEF');
    expect(events[0]).toMatchObject({ area: 'pause.kinds', http: { method: 'GET', route: '/pause-kinds', status: 200 } });
    expect(JSON.stringify(events[0])).not.toContain('01J');
  });

  it('pauseKinds encodes a value with & or /', async () => {
    const { api, calls } = setup(() => json(200, []));
    await api.pauseKinds('a&b/c');
    expect(calls[0].url).toBe('https://x.test/api/v1/pause-kinds?trip=a%26b%2Fc');
  });

  it('success logs info (the Release log follows every call) with the route template, never the concrete path', async () => {
    const { events } = attach();
    const { api, calls } = setup(() => json(200, { ulid: '01JABCDEF' }));
    await api.trip('01JABCDEF');
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).not.toContain('01JABCDEF');
    expect(events[0]).toMatchObject({
      severity: 'info', source: 'api', area: 'trip.load', message: 'request ok',
      http: { method: 'GET', route: '/trips/{trip}', status: 200 },
    });
    expect(events[0].http?.trace_id).toBe(headers(calls[0]).traceparent.split('-')[1]);
    expect(typeof events[0].http?.duration_ms).toBe('number');
    expect(JSON.stringify(events[0])).not.toContain('01J');
  });

  it('failure body keeps code and param names only', async () => {
    const { events } = attach();
    const { api } = setup(() => json(422, { code: 'trip.not_behind_truck', params: { plate: 'BG-123-AB' }, message: 'Truck BG-123-AB' }));
    const thrown = await api.startTrip('01JXYZ').catch((e) => e);
    expect(thrown).toMatchObject({ code: 'trip.not_behind_truck', params: { plate: 'BG-123-AB' } });
    expect(isLogged(thrown)).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      severity: 'warn', message: 'request refused', area: 'planned.start',
      http: { route: '/trips/{trip}/start', status: 422, response: '{"code":"trip.not_behind_truck","params":["plate"]}' },
    });
    expect(JSON.stringify(events[0])).not.toContain('BG-123-AB');
  });

  it('non-JSON 403 logs error with type and length', async () => {
    const { events } = attach();
    const { api } = setup(() => new Response('<html>denied</html>', { status: 403, headers: { 'Content-Type': 'text/html' } }));
    await expect(api.cabin()).rejects.toMatchObject({ code: 'access.denied' });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'error', message: 'request failed', http: { status: 403, response: 'text/html, 19 bytes' } });
  });

  it('logs a 5xx JSON without a code as error with type and length', async () => {
    const { events } = attach();
    const { api } = setup(() => json(500, { message: 'secret detail' }));
    await expect(api.cabin()).rejects.toMatchObject({ code: 'unknown' });
    expect(events[0]).toMatchObject({ severity: 'error', message: 'request failed' });
    expect(JSON.stringify(events[0])).not.toContain('secret detail');
  });

  it('network failure logs the original reason', async () => {
    const { events } = attach();
    const { api } = setup(() => { throw new TypeError('Network request failed'); });
    const thrown = await api.cabin().catch((e) => e);
    expect(thrown).toMatchObject({ code: 'network' });
    expect(isLogged(thrown)).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'error', message: 'no response', error: { message: 'Network request failed' } });
    expect(events[0].http?.status).toBeUndefined();
  });

  it('timeout logs once', async () => {
    jest.useFakeTimers();
    const { events } = attach();
    const { api } = setup((_url, init) => new Promise<Response>((_, reject) => {
      (init.signal as AbortSignal).addEventListener('abort', () => reject(new TypeError('aborted')));
    }));
    const pending = api.cabin();
    const caught = pending.catch((e) => e);
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    const thrown = await caught;
    expect(thrown).toMatchObject({ code: 'network' });
    expect(isLogged(thrown)).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: 'error', message: 'timed out after 20000 ms', area: 'trip.cabin', error: { code: 'network' } });
  });

  it('a timeout while the body is read logs once', async () => {
    jest.useFakeTimers();
    const { events } = attach();
    const slow = {
      status: 500, ok: false, headers: { get: () => 'text/html' },
      clone: () => ({ text: () => new Promise<string>((resolve) => setTimeout(() => resolve('late'), REQUEST_TIMEOUT_MS + 5000)) }),
    } as unknown as Response;
    const { api } = setup(() => slow);
    const caught = api.cabin().catch((e) => e);
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 10_000);
    await caught;
    expect(events).toHaveLength(1);
    expect(events[0].message).toBe('timed out after 20000 ms');
  });

  it('a 2xx body that is not valid JSON logs one error and still returns undefined', async () => {
    const { events } = attach();
    const { api } = setup(() => new Response('<<not json>>', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await expect(api.cabin()).resolves.toBeUndefined();
    const errors = events.filter((e) => e.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      source: 'api', area: 'trip.cabin', message: 'request failed',
      http: { method: 'GET', route: '/cabin', status: 200, response: 'application/json, 12 bytes' },
    });
    expect(JSON.stringify(errors[0])).not.toContain('not json');
    expect(events.filter((e) => e.message === 'request ok')).toHaveLength(0);
  });

  it('a failing token store before the logout request is logged once and logout still completes', async () => {
    const { events } = attach();
    const broken: TokenStore = {
      get: async () => { throw new Error('keychain locked'); },
      issuedAt: async () => null,
      set: async () => {},
      clear: async () => {},
    };
    const api = new HttpApi({ baseUrl: 'https://x.test/api/v1', fetch: (async () => new Response(null, { status: 204 })) as unknown as typeof fetch, tokens: broken, locale: () => 'sr', timezone: () => 'Europe/Belgrade' });
    await expect(api.logout()).resolves.toBeUndefined();
    const errors = events.filter((e) => e.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      source: 'os', area: 'auth.logout', message: 'logout could not be sent', error: { message: 'keychain locked' },
    });
  });

  it('logs info after a login and after a logout, without personal data', async () => {
    const { events, contexts } = attach();
    const { api } = setup((url) => (url.endsWith('/login') ? json(200, { token: 'tok-SECRET', driver: { ulid: 'd1', name: 'Marko', email: 'driver@mail.rs' } }) : new Response(null, { status: 204 })));
    await api.login('driver@mail.rs', 'pw-SECRET');
    await api.logout();
    const infos = events.filter((e) => e.severity === 'info' && e.source === 'app');
    expect(infos.map((e) => [e.source, e.area, e.message])).toEqual([
      ['app', 'auth.login', 'logged in'],
      ['app', 'auth.logout', 'logged out'],
    ]);
    expect(contexts[events.indexOf(infos[0])].user).toEqual({ id: 'd1' });
    expect(JSON.stringify(events)).not.toMatch(/Marko|driver@mail|SECRET/);
  });

  it('login leaves no secret in any event', async () => {
    const { events } = attach();
    let n = 0;
    const { api } = setup(
      () => (n++ === 0 ? json(200, { token: 'tok-SECRET', driver: { ulid: 'd1', name: 'Marko', email: 'driver@mail.rs' } }) : json(422, { code: 'auth.invalid', params: { email: 'driver@mail.rs' }, message: 'driver@mail.rs' })),
      null,
      { clientId: 'id-1', clientSecret: 'sec-1' },
    );
    await api.login('driver@mail.rs', 'pw-SECRET');
    await expect(api.login('driver@mail.rs', 'pw-SECRET')).rejects.toBeDefined();
    const all = JSON.stringify(events);
    expect(events.length).toBeGreaterThan(0);
    for (const secret of ['pw-SECRET', 'tok-SECRET', 'driver@mail.rs', 'Authorization', 'id-1', 'sec-1', 'Marko']) {
      expect(all).not.toContain(secret);
    }
  });

  it('login sets and logout clears the user', async () => {
    const { contexts } = attach();
    const { api } = setup((url) => (url.endsWith('/login') ? json(200, { token: 't', driver: { ulid: 'D-ULID' } }) : new Response(null, { status: 204 })));
    await api.login('a@b.rs', 'pw');
    await api.cabin();
    expect(contexts[contexts.length - 1].user).toEqual({ id: 'D-ULID' });
    await api.logout();
    await api.cabin();
    expect(contexts[contexts.length - 1].user).toBeUndefined();
  });

  it('me sets the user only on a successful profile', async () => {
    const { contexts } = attach();
    const { api } = setup(() => json(200, { ulid: 'D2' }), 't');
    await api.me();
    await api.cabin();
    expect(contexts[contexts.length - 1].user).toEqual({ id: 'D2' });
  });

  it('a failing token store logs auth.token_clear from os', async () => {
    const { events } = attach();
    const { api, tokens } = setup(() => new Response(null, { status: 204 }), 't');
    tokens.clear = async () => { throw new Error('keychain'); };
    await api.logout();
    expect(events.find((e) => e.area === 'auth.token_clear')).toMatchObject({ severity: 'error', source: 'os' });
  });
});

describe('HttpApi CMR file', () => {
  const file = (status: number, contentType: string, bytes: Uint8Array | string) =>
    new Response(bytes as BodyInit, { status, headers: { 'Content-Type': contentType } });
  const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

  it('asks for the file with its own accept header, and returns a PDF as base64', async () => {
    const { api, calls } = setup(() => file(200, 'application/pdf', PDF_BYTES), 'tok-1');
    await expect(api.cmrFile('T1')).resolves.toEqual({ mime: 'application/pdf', base64: 'JVBERg==' });
    expect(calls[0].url).toBe('https://x.test/api/v1/trips/T1/cmr');
    expect(calls[0].init.method).toBe('GET');
    expect(headers(calls[0]).Accept).toBe('application/pdf, image/jpeg, image/png, application/json');
    expect(headers(calls[0]).Authorization).toBe('Bearer tok-1');
    expect(headers(calls[0]).traceparent).toMatch(/^00-/);
  });

  it('forbids the HTTP cache to store the file (Cache-Control: no-store on the request); JSON calls do not send it', async () => {
    const { api, calls } = setup(() => file(200, 'application/pdf', PDF_BYTES), 'tok-1');
    await api.cmrFile('T1');
    expect(headers(calls[0])['Cache-Control']).toBe('no-store');

    const json = setup(() => new Response('{"ulid":"T1"}', { status: 200, headers: { 'Content-Type': 'application/json' } }), 'tok-1');
    await json.api.cabin().catch(() => undefined);
    expect(headers(json.calls[0])['Cache-Control']).toBeUndefined();
  });

  it('strips the content type parameters', async () => {
    const { api } = setup(() => file(200, 'image/jpeg; charset=binary', new Uint8Array([1, 2, 3])), 'tok-1');
    await expect(api.cmrFile('T1')).resolves.toEqual({ mime: 'image/jpeg', base64: 'AQID' });
  });

  it('encodes 100 000 bytes exactly like Node', async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 31 + 7) % 256);
    const { api } = setup(() => file(200, 'image/png', bytes), 'tok-1');
    const result = await api.cmrFile('T1');
    expect(result.base64).toBe(Buffer.from(bytes).toString('base64'));
  });

  it('a 200 HTML page is an unknown error, logged with the content type only', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (e) => void events.push(e) });
    try {
      const { api } = setup(() => file(200, 'text/html; charset=utf-8', '<html>Cloudflare</html>'), 'tok-1');
      await expect(api.cmrFile('T1')).rejects.toMatchObject({ code: 'unknown' });
    } finally {
      remove();
    }
    const logged = events.find((e) => e.message === 'unexpected file type');
    expect(logged?.severity).toBe('error');
    expect(JSON.stringify(events)).not.toContain('Cloudflare');
  });

  it('a 200 JSON body is not a file', async () => {
    const { api } = setup(() => json(200, { ok: true }), 'tok-1');
    await expect(api.cmrFile('T1')).rejects.toMatchObject({ code: 'unknown' });
  });

  it('a 403 HTML page is access.denied, a 404 JSON is not_found', async () => {
    const html = setup(() => new Response('<html>Access</html>', { status: 403, headers: { 'Content-Type': 'text/html' } }), 'tok-1');
    await expect(html.api.cmrFile('T1')).rejects.toMatchObject({ code: 'access.denied' });
    const missing = setup(() => json(404, { code: 'not_found', params: {} }), 'tok-1');
    await expect(missing.api.cmrFile('T1')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('a 401 clears the token like any other call', async () => {
    const { api, tokens } = setup(() => json(401, { message: 'Unauthenticated.' }), 'tok-1');
    await expect(api.cmrFile('T1')).rejects.toMatchObject({ code: 'auth.expired' });
    expect(tokens.value).toBeNull();
  });

  it('a 401 after a refresh replaced the sent token is re-sent once with the new token', async () => {
    let release: (r: Response) => void = () => undefined;
    let first = true;
    const { api, calls, tokens } = setup((url) => {
      if (url.endsWith('/token/refresh')) return json(200, { token: 'new' });
      if (first) {
        first = false;
        return new Promise<Response>((resolve) => { release = resolve; });
      }
      return file(200, 'application/pdf', PDF_BYTES);
    }, 'old');
    const pending = api.cmrFile('T1');
    await tick();
    await api.refreshTokenIfDue();
    release(json(401, { message: 'Unauthenticated.' }));
    await expect(pending).resolves.toMatchObject({ mime: 'application/pdf' });
    expect(headers(calls[calls.length - 1]).Authorization).toBe('Bearer new');
    expect(tokens.value).toBe('new');
  });

  it('never logs the bytes', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (e) => void events.push(e) });
    try {
      const { api } = setup(() => file(200, 'application/pdf', PDF_BYTES), 'tok-1');
      await api.cmrFile('T1');
    } finally {
      remove();
    }
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain('JVBERg');
  });

  describe('reading the file', () => {
    const removers: (() => void)[] = [];
    const attach = () => {
      const events: LogEvent[] = [];
      removers.push(addSink({ write: (e) => void events.push(e) }));
      return events;
    };
    afterEach(() => {
      while (removers.length) removers.pop()?.();
      jest.useRealTimers();
    });

    /** A 200 PDF answer whose body read is `read` (headers arrived, the bytes did not). */
    const answer = (read: () => Promise<ArrayBuffer>) =>
      ({ status: 200, ok: true, headers: { get: () => 'application/pdf' }, arrayBuffer: read }) as unknown as Response;

    it('a connection lost while the file is read is network, logged once without the bytes or the URL', async () => {
      const events = attach();
      const { api } = setup(() => answer(() => Promise.reject(new TypeError('Network request failed'))), 'tok-1');

      const thrown = await api.cmrFile('T1').catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(ApiError);
      expect(thrown).toMatchObject({ code: 'network' });
      expect(isLogged(thrown)).toBe(true);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        severity: 'error', source: 'api', area: 'cmr.load', message: 'file not received',
        http: { method: 'GET', route: '/trips/{trip}/cmr', status: 200 }, error: { message: 'Network request failed' },
      });
      expect(JSON.stringify(events)).not.toContain('x.test/api');
    });

    it('a timeout while the file is read is network, logged once (by the timeout)', async () => {
      jest.useFakeTimers();
      const events = attach();
      const { api } = setup((_url, init) => answer(() => new Promise<ArrayBuffer>((_, reject) => {
        (init.signal as AbortSignal).addEventListener('abort', () => reject(new TypeError('aborted')));
      })), 'tok-1');

      const caught = api.cmrFile('T1').catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(CMR_TIMEOUT_MS);
      const thrown = await caught;
      await jest.advanceTimersByTimeAsync(0);

      expect(thrown).toMatchObject({ code: 'network' });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ severity: 'error', area: 'cmr.load', message: 'timed out after 90000 ms' });
    });
  });
});
