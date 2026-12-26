import { File } from 'expo-file-system';

import type { Api } from '../Api';
import type { ServiceToken } from '../config';
import { ApiError, SERVER_ERROR_CODES, NON_DOMAIN_CODES, type ErrorCode } from '../errors';
import type {
  AppNotification, Cabin, CmrFile, CmrMime, Company, CompanyRequest, Coords, CrossingDirection, Driver, EuCrossing, LocalFile,
  LoginResult, MovementReport, MyVehicles, NewCrossing, PauseKind, PauseKindCode, PausePoint, Schengen, StayInput, Trip, TripPause, TripStatus, TwoFactorAnswer, Ulid, Uuid,
} from '../types';
import { summarizeBody } from '@/log/httpBody';
import { errorFields, isLogged, log } from '@/log/logger';
import { newTraceparent } from '@/log/traceparent';
import type { LogEvent } from '@/log/types';
import type { TokenStore } from './tokenStore';

export interface HttpApiOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  tokens: TokenStore;
  locale: () => string;
  timezone: () => string;
  /** The token's name on the server (one token per name); may read storage. */
  deviceName?: () => string | Promise<string>;
  /** Cloudflare Access service token; sent on every request when set. */
  serviceToken?: ServiceToken | null;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A call that has not finished by then fails as `network`, so a button never spins forever on a dead connection. */
export const REQUEST_TIMEOUT_MS = 20_000;
/** The CMR upload (a photo or PDF over a weak signal) gets longer. */
export const UPLOAD_TIMEOUT_MS = 90_000;
/** So does the CMR download (up to 10 MB, headers and body together, often on roaming). */
export const CMR_TIMEOUT_MS = 90_000;

/** A token older than this is swapped for a fresh one (the server revokes tokens unused for 60 days). */
export const TOKEN_REFRESH_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

const LOGIN_PATH = '/login';
const TWO_FACTOR_PATH = '/login/two-factor';
const REFRESH_PATH = '/token/refresh';
const LOGOUT_PATH = '/logout';
/** A 401 on these is a refused sign-in, never an ended session. */
const SIGN_IN_PATHS: readonly string[] = [LOGIN_PATH, TWO_FACTOR_PATH];
/**
 * Refresh failures that leave open whether the server swapped the token (no answer, a timeout, a gateway page, an answer
 * without a token): the next call repeats the refresh first. An answer with a code (429, 422, …) swapped nothing.
 */
const UNCLEAR_REFRESH: readonly ErrorCode[] = ['network', 'unknown'];
/**
 * Refresh failures that say nothing about the token (no answer, a busy or blocked server): after a 401 for the stored
 * token, the call fails as `network` and the session stays. Any other code is the server refusing the refresh outright,
 * so that 401 stands.
 */
const PASSING_REFRESH: readonly ErrorCode[] = [...UNCLEAR_REFRESH, 'auth.throttled', 'server.error', 'access.denied'];

/** One path segment: an id from a route param can never add `/`, `..` or `?` to the URL. */
const segment = (value: string): string => encodeURIComponent(value);

/** The `params` of an error body as plain strings; anything that is not a flat object is dropped. */
function errorParams(params: unknown): Record<string, string> {
  if (params === null || typeof params !== 'object' || Array.isArray(params)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(params as Record<string, unknown>)
      .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
      .map(([name, value]) => [name, String(value)]),
  );
}

/** A code the server sends; the app-only codes (`access.denied`, `network`, `unknown`) are not accepted from a body. */
function isServerCode(code: unknown): code is ErrorCode {
  return typeof code === 'string' && (SERVER_ERROR_CODES as readonly string[]).includes(code);
}

interface RequestOptions {
  /** Log area, `<feature>.<action>`. */
  area: string;
  /** Values for the `{name}` placeholders of the route template. */
  params?: Record<string, string>;
  /** Query string values; not part of the logged route. */
  query?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  /** A 2xx answer is a CMR file (PDF or image), not JSON; everything else follows the JSON rules. */
  file?: boolean;
}

interface CallInfo {
  method: Method;
  route: string;
  area: string;
  traceId: string;
  file: boolean;
}

const CMR_MIMES: readonly CmrMime[] = ['application/pdf', 'image/jpeg', 'image/png'];
const CMR_ACCEPT = `${CMR_MIMES.join(', ')}, application/json`;
/** Bytes per `String.fromCharCode` call: well below Hermes' argument limits. */
const BASE64_SLICE = 8192;

/** The media type of a Content-Type header: no parameters, lower case. */
const mediaType = (contentType: string): string => contentType.split(';')[0].trim().toLowerCase();

/**
 * Bytes as base64: `String.fromCharCode` over 8 KiB slices (one call for the whole file would overflow the stack),
 * then `btoa`. `apply` takes the typed array as it is, without iterating it like a spread.
 */
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_SLICE) {
    const slice = bytes.subarray(i, i + BASE64_SLICE);
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

/** `/trips/{trip}/start` + `{ trip: 'x' }` → `/trips/x/start`. A missing param is a programming error. */
function buildPath(route: string, params: Record<string, string> = {}): string {
  return route.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) {
      throw new Error(`Missing route param "${name}" for ${route}`);
    }
    return segment(value);
  });
}

type HttpFields = NonNullable<LogEvent['http']>;

function httpFields(call: CallInfo, started: number, rest: Partial<HttpFields> = {}): HttpFields {
  return { method: call.method, route: call.route, duration_ms: Date.now() - started, trace_id: call.traceId, ...rest };
}

export class HttpApi implements Api {
  /** The refresh in flight, so two callers (mount and app focus) never refresh twice. */
  private refreshing: Promise<void> | null = null;
  /** The last token swap a refresh made: a late 401 for `from` is re-sent only while `to` is still the stored token. */
  private lastRefresh: { from: string; to: string } | null = null;
  /**
   * The token whose refresh got no answer (TM-010): the server may have swapped it already, and keeps it for a repeated
   * refresh only (TL-004). Memory only: after a restart the first 401 for it refreshes instead (see `send`).
   */
  private unfinishedRefresh: string | null = null;
  /**
   * Grows when a session ends or starts: a refresh that answers later writes nothing about the session it began in.
   * The stored token alone cannot tell: a secure store that fails to clear keeps the signed-out token.
   */
  private session = 0;

  constructor(private readonly options: HttpApiOptions) {}

  private async request<T>(method: Method, route: string, opts: RequestOptions): Promise<T> {
    const queryString = new URLSearchParams(opts.query).toString();
    const path = buildPath(route, opts.params) + (queryString === '' ? '' : `?${queryString}`);
    await this.finishRefresh(path, opts.area);
    const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
    const { header, traceId } = newTraceparent();
    const call: CallInfo = { method, route, area: opts.area, traceId, file: opts.file === true };
    const started = Date.now();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const error = new ApiError('network');
        log.error({
          source: 'api', area: call.area, message: `timed out after ${timeoutMs} ms`,
          http: httpFields(call, started), cause: error,
        });
        reject(error);
      }, timeoutMs);
    });
    try {
      return await Promise.race([this.send<T>(call, path, header, opts.body, controller.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The failure event for the ApiError `send` is about to throw. Never throws itself. */
  private logFailure(call: CallInfo, started: number, status: number, error: ApiError, response: string | undefined): void {
    const http = httpFields(call, started, { status, ...(response !== undefined ? { response } : {}) });
    const base = { source: 'api' as const, area: call.area, http, cause: error };
    if (NON_DOMAIN_CODES.includes(error.code)) {
      log.error({ ...base, message: 'request failed' });
    } else {
      log.warn({ ...base, message: 'request refused' });
    }
  }

  private async send<T>(call: CallInfo, path: string, traceparent: string, body: unknown, signal: AbortSignal, resent = false): Promise<T> {
    const { method } = call;
    const token = await this.options.tokens.get();
    const headers: Record<string, string> = {
      Accept: call.file ? CMR_ACCEPT : 'application/json',
      traceparent,
      'Accept-Language': this.options.locale(),
      'X-Timezone': this.options.timezone(),
    };
    if (call.file) {
      // The file is never written to disk: the request itself forbids the HTTP cache (OkHttp, URLSession) to store it,
      // whatever the server or a proxy answers.
      headers['Cache-Control'] = 'no-store';
    }
    const access = this.options.serviceToken;
    if (access) {
      headers['CF-Access-Client-Id'] = access.clientId;
      headers['CF-Access-Client-Secret'] = access.clientSecret;
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    let payload: BodyInit | undefined;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const unfinishedAtSend = this.unfinishedRefresh;
    const started = Date.now();
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(`${this.options.baseUrl}${path}`, { method, headers, body: payload, signal });
    } catch (e) {
      // The caller gets this very object, so the once-per-error rule sees the failure as logged. A timeout aborts the
      // signal and is logged once by `request`.
      const error = new ApiError('network');
      if (!signal.aborted) {
        log.error({
          source: 'api', area: call.area, message: 'no response', http: httpFields(call, started),
          error: errorFields(e), cause: error,
        });
      }
      throw error;
    }
    const status = response.status;
    const contentType = response.headers.get('Content-Type') ?? '';

    // A JSON 401 for a token a refresh replaced while this request was in flight says nothing about the new token:
    // send the request once more with it. A refresh still waiting for its answer is awaited first (the server may
    // already have dropped the sent token); the refresh's own 401 never waits for itself. Only the swap a refresh made
    // counts: a token stored for any other reason (another login) is never used for a request sent with an older one.
    if (status === 401 && !resent && !SIGN_IN_PATHS.includes(path) && contentType.includes('application/json')) {
      const refresh = path === REFRESH_PATH;
      if (!refresh) {
        await this.settleRefresh();
      }
      let current = await this.options.tokens.get();
      if (!refresh && token !== null && current === token) {
        await this.refreshAfter401(call, token, unfinishedAtSend, httpFields(call, started, { status }));
        current = await this.options.tokens.get();
      }
      if (this.swappedBy(token, current)) {
        return this.send<T>(call, path, traceparent, body, signal, true);
      }
      if (current !== null && current !== token) {
        // A token no refresh of ours stored (another driver signed in): this answer says nothing about that session,
        // which must not end, and the request is never re-sent with another driver's token. An empty store (the session
        // ended meanwhile) still ends as an ended session below.
        throw this.warnedError(call.area, 'unknown', '401 for a token no longer stored: the stored session stays', httpFields(call, started, { status }));
      }
    }

    // A file call's 2xx is the file itself; every other answer (401 above, errors, Cloudflare pages) takes the rules below.
    if (call.file && response.ok) {
      return (await this.readFile(call, started, status, contentType, response, signal)) as T;
    }

    // The API answers JSON (or a bodiless 204). Anything else below 500 is Cloudflare Access's own page (never a session
    // verdict); a 5xx page is a server outage, which Access never produces, so it stays an unknown error.
    const failing = !response.ok || (status !== 204 && !contentType.includes('application/json'));
    // The summary is taken from a clone before `errorFromBody` consumes the body.
    const summary = failing ? await this.bodySummary(response, contentType) : undefined;
    let badJson = false;
    try {
      return await this.interpret<T>(response, contentType, path, token, (text) => {
        badJson = true;
        if (!signal.aborted) this.logBadJson(call, started, status, contentType, text);
      });
    } catch (e) {
      if (e instanceof ApiError && !signal.aborted) {
        this.logFailure(call, started, status, e, summary);
      }
      throw e;
    } finally {
      // Info, not debug: the Release log follows every call the app makes (owner 11.12.).
      if (!failing && !badJson && !signal.aborted) {
        log.info({ source: 'api', area: call.area, message: 'request ok', http: httpFields(call, started, { status }) });
      }
    }
  }

  /**
   * A 2xx file answer as base64; any other content type is an unknown error. A body that stops arriving (a dropped
   * connection, the timeout's abort) is `network`. The bytes are never logged.
   */
  private async readFile(call: CallInfo, started: number, status: number, contentType: string, response: Response, signal: AbortSignal): Promise<CmrFile> {
    const mime = mediaType(contentType);
    const known = CMR_MIMES.find((m) => m === mime);
    if (known === undefined) {
      const error = new ApiError('unknown');
      log.error({
        source: 'api', area: call.area, message: 'unexpected file type',
        http: httpFields(call, started, { status, response: mime === '' ? 'no content type' : mime }), cause: error,
      });
      throw error;
    }
    let buffer: ArrayBuffer;
    try {
      buffer = await response.arrayBuffer();
    } catch (e) {
      // The caller gets this very object, so the once-per-error rule sees it as logged; a timeout is logged by `request`.
      const error = new ApiError('network');
      if (!signal.aborted) {
        log.error({
          source: 'api', area: call.area, message: 'file not received', http: httpFields(call, started, { status }),
          error: errorFields(e), cause: error,
        });
      }
      throw error;
    }
    const base64 = toBase64(buffer);
    log.info({ source: 'api', area: call.area, message: 'request ok', http: httpFields(call, started, { status }) });
    return { mime: known, base64 };
  }

  /** Type and length, or code and param names; empty when the body cannot be read. */
  private async bodySummary(response: Response, contentType: string): Promise<string | undefined> {
    try {
      return summarizeBody(contentType, await response.clone().text());
    } catch {
      return undefined;
    }
  }

  /** A 2xx answer whose body is not the JSON the call expects; the caller still gets `undefined`. Never throws. */
  private logBadJson(call: CallInfo, started: number, status: number, contentType: string, text: string): void {
    try {
      log.error({
        source: 'api', area: call.area, message: 'request failed',
        http: httpFields(call, started, { status, response: summarizeBody(contentType, text) }),
      });
    } catch {
      // logging never breaks the call
    }
  }

  private async interpret<T>(response: Response, contentType: string, path: string, sentToken: string | null, onBadJson: (text: string) => void): Promise<T> {
    if (response.status !== 204 && !contentType.includes('application/json')) {
      if (response.status === 429) {
        // A Cloudflare rate-limit page: the same verdict as the server's own throttle, with the default wait.
        throw new ApiError('auth.throttled', { seconds: '60' });
      }
      throw new ApiError(response.status >= 500 ? 'unknown' : 'access.denied');
    }
    if (response.status === 401) {
      // A wrong password at login (or a refused second step); anywhere else the token is no longer valid (revoked, expired).
      if (SIGN_IN_PATHS.includes(path)) {
        throw new ApiError('auth.invalid');
      }
      await this.clearToken(sentToken);
      throw new ApiError('auth.expired');
    }
    if (!response.ok) {
      throw await this.errorFromBody(response);
    }
    if (response.status === 204) {
      return undefined as T;
    }
    let text = '';
    try {
      text = await response.text();
      return JSON.parse(text) as T;
    } catch {
      onBadJson(text);
      return undefined as T;
    }
  }

  /** `{code, params}` as an ApiError; a code the server does not send (unknown to this app, or an app-only one) becomes `unknown`. */
  private async errorFromBody(response: Response): Promise<ApiError> {
    try {
      const data = (await response.json()) as { code?: unknown; params?: unknown } | null;
      if (data !== null && typeof data === 'object' && isServerCode(data.code)) {
        const params = errorParams(data.params);
        if (data.code === 'auth.throttled' && params.seconds === undefined) {
          params.seconds = '60';
        }
        return new ApiError(data.code, params);
      }
    } catch {
      // not an API error body
    }
    return new ApiError('unknown');
  }

  /**
   * Drops the stored token; a failing secure store must not keep the driver logged in or break the sign-out.
   * With `sentToken` (a 401 answer), the token goes only if it is still the one that request sent: a refresh that
   * finished meanwhile stored a newer one, which this late answer says nothing about.
   */
  private async clearToken(sentToken?: string | null): Promise<void> {
    try {
      if (sentToken !== undefined && (await this.options.tokens.get()) !== sentToken) {
        return;
      }
      await this.options.tokens.clear();
    } catch (e) {
      log.error({ source: 'os', area: 'auth.token_clear', message: 'token store could not be cleared', cause: e });
    }
    this.forgetRefreshes();
    log.setUser(null);
  }

  /** What refreshes left in memory belongs to the session that ends (or the one a sign-in replaces). */
  private forgetRefreshes(): void {
    this.session += 1;
    this.unfinishedRefresh = null;
    this.lastRefresh = null;
  }

  /** An error for the caller, logged here once (a refresh behind it logged its own failure). */
  private warnedError(area: string, code: 'network' | 'unknown', message: string, http?: HttpFields): ApiError {
    const error = new ApiError(code);
    log.warn({ source: 'api', area, message, ...(http !== undefined ? { http } : {}), cause: error });
    return error;
  }

  /**
   * A 401 for the stored token: it may be one whose refresh answer was lost before the app restarted, which the server
   * still takes for a refresh (TL-004). One refresh first; the caller re-sends the call only with the token it stored.
   * Throws when the call must not go again: no answer or a busy server (`network`, the session stays) or an ended
   * session (`auth.expired`). A refresh the server refused outright returns, and the 401 stands.
   */
  private async refreshAfter401(call: CallInfo, token: string, unfinishedAtSend: string | null, http: HttpFields): Promise<void> {
    if (this.unfinishedRefresh === token && unfinishedAtSend !== token) {
      // A refresh of this token went unanswered while this request was in flight: the next call repeats it; this one
      // does not try again at once on the same bad link (the server allows few repeats, TL-004).
      throw this.warnedError(call.area, 'network', '401 while the refresh went unanswered: the next call repeats it');
    }
    log.info({ source: 'api', area: call.area, message: '401 for the stored token: refresh first', http });
    try {
      await this.forceRefresh(token);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'auth.expired') {
        throw e;
      }
      if (!(e instanceof ApiError) || PASSING_REFRESH.includes(e.code)) {
        throw this.warnedError(call.area, 'network', '401 for the stored token, and the refresh failed: the session stays');
      }
      // The server refused the refresh outright: the 401 stands.
    }
  }

  /** `current` is the token our own last refresh swapped `sent` for: a request sent with `sent` may go again with it. */
  private swappedBy(sent: string | null, current: string | null): boolean {
    const swap = this.lastRefresh;
    return sent !== null && swap !== null && swap.from === sent && swap.to === current;
  }

  /** Lets a refresh in flight store (or drop) its token first, so its late answer never lands after a sign-in or sign-out. */
  private async settleRefresh(): Promise<void> {
    await this.refreshing?.catch(() => undefined);
  }

  /**
   * Before a call (TM-010): a refresh whose answer never came is repeated first, with the old token, since the server
   * takes that token for nothing else. While it fails, the call fails with its error and is never sent with the old
   * token; a 401 to it ends the session. The call never fails with the refresh's own verdict on a request it did not
   * make (an outbox drops a point the server refused with 422): no answer stays `network`, an ended session
   * `auth.expired`, anything else is `unknown`. Sign-in calls and the refresh itself go as they are, and so does the
   * logout: it must reach the server even while the refresh keeps failing (a token the server never swapped is still
   * fully valid), and a 401 for it refreshes in `send`.
   */
  private async finishRefresh(path: string, area: string): Promise<void> {
    const unfinished = this.unfinishedRefresh;
    if (unfinished === null || path === REFRESH_PATH || path === LOGOUT_PATH || SIGN_IN_PATHS.includes(path)) {
      return;
    }
    try {
      await this.forceRefresh(unfinished);
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'network' || e.code === 'auth.expired')) {
        throw e;
      }
      throw this.warnedError(area, 'unknown', 'the refresh before this call failed');
    }
  }

  /**
   * A refresh of `expected` whatever its age. A refresh already in flight is awaited first (its error is this one's):
   * it may have swapped the token already, or been an ordinary one that found the token not due yet, after which the
   * forced refresh still runs. Nothing when `expected` is no longer the stored token.
   */
  private async forceRefresh(expected: string): Promise<void> {
    while ((await this.options.tokens.get()) === expected) {
      if (this.refreshing === null) {
        return this.startRefresh(expected);
      }
      await this.refreshing;
    }
  }

  /** The one refresh in flight (`refreshing`), so two callers never refresh at once; see `refreshToken` for `forced`. */
  private startRefresh(forced: string | null = null): Promise<void> {
    this.refreshing = this.refreshToken(forced).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async login(email: string, password: string): Promise<LoginResult> {
    await this.settleRefresh();
    // A token left on the phone (an earlier session) is revoked on the server before a new one is issued.
    if (await this.options.tokens.get()) {
      await this.logout();
    }
    const device_name = await this.deviceName();
    let result: { token: string; driver: Driver };
    try {
      result = await this.request<{ token: string; driver: Driver }>('POST', LOGIN_PATH, {
        area: 'auth.login', body: { email, password, device_name },
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'auth.two_factor_required') {
        const challenge = e.params.challenge;
        if (typeof challenge === 'string' && challenge !== '') {
          return { kind: 'two_factor', challenge };
        }
        // A two-factor answer without a challenge cannot be continued.
        throw new ApiError('unknown');
      }
      throw e;
    }
    return { kind: 'signed_in', driver: await this.startSession(result, 'auth.login') };
  }

  async loginTwoFactor(challenge: string, answer: TwoFactorAnswer): Promise<Driver> {
    await this.settleRefresh();
    const device_name = await this.deviceName();
    const result = await this.request<{ token: string; driver: Driver }>('POST', TWO_FACTOR_PATH, {
      area: 'auth.two_factor', body: { challenge, ...answer, device_name },
    });
    return this.startSession(result, 'auth.two_factor');
  }

  private async deviceName(): Promise<string> {
    return (await this.options.deviceName?.()) ?? 'Toura mobile';
  }

  private async startSession(result: { token: string; driver: Driver }, area: string): Promise<Driver> {
    this.forgetRefreshes();
    await this.options.tokens.set(result.token);
    log.setUser(result.driver.ulid);
    log.info({ source: 'app', area, message: 'logged in' });
    return result.driver;
  }

  refreshTokenIfDue(): Promise<void> {
    return this.refreshing ?? this.startRefresh();
  }

  /** `forced`: refresh this token whatever its age, and nothing if another token is stored by then. */
  private async refreshToken(forced: string | null = null): Promise<void> {
    try {
      await this.refreshTokenNow(forced);
    } catch (e) {
      // a request failure is already logged; a secure-store failure before or after it is not
      if (!isLogged(e)) {
        log.error({ source: 'os', area: 'auth.refresh', message: 'token could not be refreshed', cause: e });
      }
      throw e;
    }
  }

  private async refreshTokenNow(forced: string | null): Promise<void> {
    const session = this.session;
    const sent = await this.options.tokens.get();
    if (!sent || (forced !== null && sent !== forced)) {
      return;
    }
    if (forced === null) {
      const issuedAt = await this.options.tokens.issuedAt();
      if (issuedAt !== null && Date.now() - issuedAt < TOKEN_REFRESH_AFTER_MS) {
        return;
      }
    }
    let result: { token: string };
    try {
      result = await this.request<{ token: string }>('POST', REFRESH_PATH, { area: 'auth.refresh' });
      if (typeof result?.token !== 'string') {
        // An answer without a token (already logged as a bad body): the old token stays, and counts as unfinished.
        throw new ApiError('unknown');
      }
    } catch (e) {
      // No answer, or one that tells nothing about the swap: the server may have swapped the token, so the next call
      // repeats the refresh first. An answer with a code is a verdict (401: the session ended; 429, 422: no swap).
      // Not after the session ended meanwhile: its token is no one's to repeat.
      if (e instanceof ApiError && UNCLEAR_REFRESH.includes(e.code) && this.session === session) {
        this.unfinishedRefresh = sent;
      }
      throw e;
    }
    if ((await this.options.tokens.get()) !== sent) {
      // The token was cleared or replaced meanwhile (a logout, another login): the answer is not for this session.
      log.info({ source: 'app', area: 'auth.refresh', message: 'refresh answer dropped' });
      return;
    }
    // The server swapped the token: until the new one is stored, the swap counts as unfinished (a failing secure store
    // leaves the old token, which the server takes for a refresh only).
    this.unfinishedRefresh = sent;
    await this.options.tokens.set(result.token);
    this.unfinishedRefresh = null;
    this.lastRefresh = { from: sent, to: result.token };
    log.info({ source: 'app', area: 'auth.refresh', message: 'token refreshed' });
  }

  async logout(): Promise<void> {
    await this.settleRefresh();
    try {
      await this.request<void>('POST', LOGOUT_PATH, { area: 'auth.logout' });
    } catch (e) {
      // the token is dropped locally regardless; a request failure is already logged, a failure before it (secure store) is not
      if (!isLogged(e)) {
        log.error({ source: 'os', area: 'auth.logout', message: 'logout could not be sent', cause: e });
      }
    }
    await this.clearToken();
    log.info({ source: 'app', area: 'auth.logout', message: 'logged out' });
  }

  async me(): Promise<Driver | null> {
    if (!(await this.options.tokens.get())) {
      return null;
    }
    try {
      const driver = await this.request<Driver>('GET', '/me', { area: 'auth.me' });
      log.setUser(driver?.ulid ?? null);
      return driver;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'auth.expired') {
        return null;
      }
      throw e;
    }
  }

  updateMe(input: { name: string }): Promise<Driver> {
    return this.request('PATCH', '/me', { area: 'settings.profile', body: input });
  }

  cabin(): Promise<Cabin> {
    return this.request('GET', '/cabin', { area: 'trip.cabin' });
  }

  plannedTrips(): Promise<Trip[]> {
    return this.request('GET', '/trips/planned', { area: 'planned.list' });
  }

  trip(ulid: Ulid): Promise<Trip> {
    return this.request('GET', '/trips/{trip}', { area: 'trip.load', params: { trip: ulid } });
  }

  acceptTrip(ulid: Ulid): Promise<void> {
    return this.request('POST', '/trips/{trip}/accept', { area: 'planned.accept', params: { trip: ulid } });
  }

  rejectTrip(ulid: Ulid, reason: string): Promise<void> {
    return this.request('POST', '/trips/{trip}/reject', { area: 'planned.reject', params: { trip: ulid }, body: { reason } });
  }

  startTrip(ulid: Ulid): Promise<void> {
    return this.request('POST', '/trips/{trip}/start', { area: 'planned.start', params: { trip: ulid } });
  }

  advanceStatus(tripUlid: Ulid, expectedStatusUlid: Ulid): Promise<TripStatus> {
    return this.request('POST', '/trips/{trip}/advance-status', {
      area: 'trip.status', params: { trip: tripUlid }, body: { expected_status_ulid: expectedStatusUlid },
    });
  }

  sendStatusLocation(tripUlid: Ulid, statusUlid: Ulid, coords: Coords): Promise<void> {
    return this.request('PUT', '/trips/{trip}/statuses/{status}/location', {
      area: 'trip.status_location', params: { trip: tripUlid, status: statusUlid }, body: { lat: coords.lat, lng: coords.lng },
    });
  }

  sendPauseLocation(tripUlid: Ulid, pauseUlid: Ulid, point: PausePoint, coords: Coords): Promise<void> {
    return this.request('PUT', '/trips/{trip}/pauses/{pause}/location', {
      area: 'pause.location', params: { trip: tripUlid, pause: pauseUlid }, body: { point, lat: coords.lat, lng: coords.lng },
    });
  }

  reportMovement(tripUlid: Ulid, pauseUlid: Ulid, report: MovementReport): Promise<void> {
    return this.request('POST', '/trips/{trip}/pauses/{pause}/movement', {
      area: 'pause.movement',
      params: { trip: tripUlid, pause: pauseUlid },
      body: { detected_at: report.detectedAt, lat: report.coords.lat, lng: report.coords.lng, speed_kmh: report.speedKmh },
    });
  }

  completeTrip(ulid: Ulid, cmr: LocalFile | null): Promise<void> {
    const base = { area: 'trip.complete', params: { trip: ulid } };
    if (!cmr) {
      return this.request('POST', '/trips/{trip}/complete', base);
    }
    // Expo's global fetch (expo/fetch) takes a Blob-like part only — never React Native's `{ uri, name, type }`,
    // which it refuses before sending. `File` reads the bytes itself; name and mime come from the file.
    const form = new FormData();
    form.append('cmr', new File(cmr.uri));
    return this.request('POST', '/trips/{trip}/complete', { ...base, body: form, timeoutMs: UPLOAD_TIMEOUT_MS });
  }

  cmrFile(tripUlid: Ulid): Promise<CmrFile> {
    return this.request('GET', '/trips/{trip}/cmr', { area: 'cmr.load', params: { trip: tripUlid }, file: true, timeoutMs: CMR_TIMEOUT_MS });
  }

  pauseKinds(tripUlid: Ulid): Promise<PauseKind[]> {
    return this.request('GET', '/pause-kinds', { area: 'pause.kinds', query: { trip: tripUlid } });
  }

  startPause(tripUlid: Ulid, kind: PauseKindCode): Promise<TripPause> {
    return this.request('POST', '/trips/{trip}/pauses', { area: 'pause.start', params: { trip: tripUlid }, body: { kind } });
  }

  endPause(tripUlid: Ulid): Promise<void> {
    return this.request('POST', '/trips/{trip}/pauses/end', { area: 'pause.end', params: { trip: tripUlid } });
  }

  schengen(): Promise<Schengen> {
    return this.request('GET', '/schengen', { area: 'schengen.load' });
  }

  recordBorderCrossing(direction: CrossingDirection): Promise<void> {
    return this.request('POST', '/eu-crossings/border', { area: 'crossing.border', body: { direction } });
  }

  addCrossing(input: NewCrossing): Promise<void> {
    return this.request('POST', '/eu-crossings', { area: 'crossing.add', body: input });
  }

  crossingRemovalPlan(ulid: Ulid): Promise<EuCrossing[]> {
    return this.request('GET', '/eu-crossings/{crossing}/removal-plan', { area: 'crossing.removal_plan', params: { crossing: ulid } });
  }

  undoCrossing(ulid: Ulid): Promise<void> {
    return this.request('DELETE', '/eu-crossings/{crossing}', { area: 'crossing.undo', params: { crossing: ulid } });
  }

  addStay(input: StayInput): Promise<void> {
    return this.request('POST', '/eu-stays', { area: 'stay.add', body: { entered_on: input.entered_on, exited_on: input.exited_on } });
  }

  changeStay(ulid: Ulid, input: StayInput): Promise<void> {
    return this.request('PUT', '/eu-stays/{stay}', { area: 'stay.change', params: { stay: ulid }, body: { entered_on: input.entered_on, exited_on: input.exited_on } });
  }

  removeStay(ulid: Ulid): Promise<void> {
    return this.request('DELETE', '/eu-stays/{stay}', { area: 'stay.remove', params: { stay: ulid } });
  }

  async company(): Promise<Company | null> {
    return (await this.request<Company | null>('GET', '/company', { area: 'company.load' })) ?? null;
  }

  myVehicles(): Promise<MyVehicles> {
    return this.request('GET', '/my-vehicles', { area: 'vehicles.load' });
  }

  companyRequests(): Promise<CompanyRequest[]> {
    return this.request('GET', '/company-requests', { area: 'company.requests' });
  }

  acceptRequest(ulid: Ulid): Promise<void> {
    return this.request('POST', '/company-requests/{request}/accept', { area: 'company.request_accept', params: { request: ulid } });
  }

  declineRequest(ulid: Ulid): Promise<void> {
    return this.request('POST', '/company-requests/{request}/decline', { area: 'company.request_decline', params: { request: ulid } });
  }

  leaveCompany(): Promise<void> {
    return this.request('POST', '/company/leave', { area: 'company.leave' });
  }

  notifications(): Promise<AppNotification[]> {
    return this.request('GET', '/notifications', { area: 'notifications.list' });
  }

  markNotificationRead(id: Uuid): Promise<void> {
    return this.request('POST', '/notifications/{notification}/read', { area: 'notifications.read', params: { notification: id } });
  }
}
