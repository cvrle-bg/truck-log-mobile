import type { Api } from '../Api';
import type { ServiceToken } from '../config';
import { ApiError, isErrorCode } from '../errors';
import type {
  AppNotification, Cabin, Company, CompanyRequest, Coords, CrossingDirection, Driver, EuCrossing, LocalFile,
  MyVehicles, NewCrossing, NotificationPrefs, PauseKind, PauseKindCode, Schengen, Trip, TripPause, TripStatus, Ulid,
} from '../types';
import type { TokenStore } from './tokenStore';

export interface HttpApiOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  tokens: TokenStore;
  locale: () => string;
  timezone: () => string;
  deviceName?: () => string;
  /** Cloudflare Access service token; sent on every request when set. */
  serviceToken?: ServiceToken | null;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A call that has not finished by then fails as `network`, so a button never spins forever on a dead connection. */
export const REQUEST_TIMEOUT_MS = 20_000;
/** The CMR upload (a photo or PDF over a weak signal) gets longer. */
export const UPLOAD_TIMEOUT_MS = 90_000;

const LOGIN_PATH = '/login';

/** One path segment: an id from a route param can never add `/`, `..` or `?` to the URL. */
const segment = (value: string): string => encodeURIComponent(value);

/** The `params` of a 422 body as plain strings; anything that is not a flat object is dropped. */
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

export class HttpApi implements Api {
  constructor(private readonly options: HttpApiOptions) {}

  private async request<T>(method: Method, path: string, body?: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ApiError('network'));
      }, timeoutMs);
    });
    try {
      return await Promise.race([this.send<T>(method, path, body, controller.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async send<T>(method: Method, path: string, body: unknown, signal: AbortSignal): Promise<T> {
    const token = await this.options.tokens.get();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Language': this.options.locale(),
      'X-Timezone': this.options.timezone(),
    };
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

    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(`${this.options.baseUrl}${path}`, { method, headers, body: payload, signal });
    } catch {
      throw new ApiError('network');
    }

    // The API answers JSON (or a bodiless 204). Anything else below 500 is Cloudflare Access's own page (never a session
    // verdict); a 5xx page is a server outage, which Access never produces, so it stays an unknown error.
    if (response.status !== 204 && !(response.headers.get('Content-Type') ?? '').includes('application/json')) {
      throw new ApiError(response.status >= 500 ? 'unknown' : 'access.denied');
    }
    if (response.status === 401) {
      // A wrong password at login; anywhere else the token is no longer valid (revoked, expired).
      if (path === LOGIN_PATH) {
        throw new ApiError('auth.invalid');
      }
      await this.clearToken();
      throw new ApiError('auth.expired');
    }
    if (response.status === 422) {
      throw await this.validationError(response);
    }
    if (!response.ok) {
      throw new ApiError('unknown');
    }
    if (response.status === 204) {
      return undefined as T;
    }
    try {
      return (await response.json()) as T;
    } catch {
      return undefined as T;
    }
  }

  /** `{code, params}` as an ApiError; a code this app does not know becomes `unknown` (never a blank or a crash). */
  private async validationError(response: Response): Promise<ApiError> {
    try {
      const data = (await response.json()) as { code?: unknown; params?: unknown } | null;
      if (data !== null && typeof data === 'object' && isErrorCode(data.code)) {
        return new ApiError(data.code, errorParams(data.params));
      }
    } catch {
      // not an API error body
    }
    return new ApiError('unknown');
  }

  /** Drops the stored token; a failing secure store must not keep the driver logged in or break the sign-out. */
  private async clearToken(): Promise<void> {
    try {
      await this.options.tokens.clear();
    } catch {
      // nothing more the app can do
    }
  }

  async login(email: string, password: string): Promise<Driver> {
    // A token left on the phone (an earlier session) is revoked on the server before a new one is issued.
    if (await this.options.tokens.get()) {
      await this.logout();
    }
    const device_name = this.options.deviceName?.() ?? 'Toura mobile';
    const result = await this.request<{ token: string; driver: Driver }>('POST', LOGIN_PATH, { email, password, device_name });
    await this.options.tokens.set(result.token);
    return result.driver;
  }

  async logout(): Promise<void> {
    try {
      await this.request<void>('POST', '/logout');
    } catch {
      // the token is dropped locally regardless
    }
    await this.clearToken();
  }

  async me(): Promise<Driver | null> {
    if (!(await this.options.tokens.get())) {
      return null;
    }
    try {
      return await this.request<Driver>('GET', '/me');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'auth.expired') {
        return null;
      }
      throw e;
    }
  }

  updateMe(input: { name: string; locale: 'sr' | 'en' | null }): Promise<Driver> {
    return this.request('PATCH', '/me', input);
  }

  cabin(): Promise<Cabin> {
    return this.request('GET', '/cabin');
  }

  plannedTrips(): Promise<Trip[]> {
    return this.request('GET', '/trips/planned');
  }

  trip(ulid: Ulid): Promise<Trip> {
    return this.request('GET', `/trips/${segment(ulid)}`);
  }

  acceptTrip(ulid: Ulid): Promise<void> {
    return this.request('POST', `/trips/${segment(ulid)}/accept`);
  }

  rejectTrip(ulid: Ulid, reason: string): Promise<void> {
    return this.request('POST', `/trips/${segment(ulid)}/reject`, { reason });
  }

  startTrip(ulid: Ulid): Promise<void> {
    return this.request('POST', `/trips/${segment(ulid)}/start`);
  }

  advanceStatus(tripUlid: Ulid, expectedStatusUlid: Ulid): Promise<TripStatus> {
    return this.request('POST', `/trips/${segment(tripUlid)}/advance-status`, { expected_status_ulid: expectedStatusUlid });
  }

  sendStatusLocation(tripUlid: Ulid, statusUlid: Ulid, coords: Coords): Promise<void> {
    return this.request('PUT', `/trips/${segment(tripUlid)}/statuses/${segment(statusUlid)}/location`, { lat: coords.lat, lng: coords.lng });
  }

  completeTrip(ulid: Ulid, cmr: LocalFile | null): Promise<void> {
    if (!cmr) {
      return this.request('POST', `/trips/${segment(ulid)}/complete`);
    }
    const form = new FormData();
    form.append('cmr', { uri: cmr.uri, name: cmr.name, type: cmr.mime } as unknown as Blob);
    return this.request('POST', `/trips/${segment(ulid)}/complete`, form, UPLOAD_TIMEOUT_MS);
  }

  pauseKinds(): Promise<PauseKind[]> {
    return this.request('GET', '/pause-kinds');
  }

  startPause(tripUlid: Ulid, kind: PauseKindCode): Promise<TripPause> {
    return this.request('POST', `/trips/${segment(tripUlid)}/pauses`, { kind });
  }

  endPause(tripUlid: Ulid): Promise<void> {
    return this.request('POST', `/trips/${segment(tripUlid)}/pauses/end`);
  }

  schengen(): Promise<Schengen> {
    return this.request('GET', '/schengen');
  }

  recordBorderCrossing(direction: CrossingDirection): Promise<void> {
    return this.request('POST', '/eu-crossings/border', { direction });
  }

  addCrossing(input: NewCrossing): Promise<void> {
    return this.request('POST', '/eu-crossings', input);
  }

  crossingRemovalPlan(ulid: Ulid): Promise<EuCrossing[]> {
    return this.request('GET', `/eu-crossings/${segment(ulid)}/removal-plan`);
  }

  undoCrossing(ulid: Ulid): Promise<void> {
    return this.request('DELETE', `/eu-crossings/${segment(ulid)}`);
  }

  async company(): Promise<Company | null> {
    return (await this.request<Company | null>('GET', '/company')) ?? null;
  }

  myVehicles(): Promise<MyVehicles> {
    return this.request('GET', '/my-vehicles');
  }

  companyRequests(): Promise<CompanyRequest[]> {
    return this.request('GET', '/company-requests');
  }

  acceptRequest(ulid: Ulid): Promise<void> {
    return this.request('POST', `/company-requests/${segment(ulid)}/accept`);
  }

  declineRequest(ulid: Ulid): Promise<void> {
    return this.request('POST', `/company-requests/${segment(ulid)}/decline`);
  }

  leaveCompany(): Promise<void> {
    return this.request('POST', '/company/leave');
  }

  notifications(): Promise<AppNotification[]> {
    return this.request('GET', '/notifications');
  }

  markNotificationRead(ulid: Ulid): Promise<void> {
    return this.request('POST', `/notifications/${segment(ulid)}/read`);
  }

  notificationPrefs(): Promise<NotificationPrefs> {
    return this.request('GET', '/notification-prefs');
  }

  setNotificationPrefs(p: NotificationPrefs): Promise<void> {
    return this.request('PUT', '/notification-prefs', p);
  }
}
