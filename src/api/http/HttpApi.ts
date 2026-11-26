import type { Api } from '../Api';
import { ApiError, type ErrorCode } from '../errors';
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
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export class HttpApi implements Api {
  constructor(private readonly options: HttpApiOptions) {}

  private async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
    const token = await this.options.tokens.get();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Language': this.options.locale(),
      'X-Timezone': this.options.timezone(),
    };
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
      response = await (this.options.fetch ?? fetch)(`${this.options.baseUrl}${path}`, { method, headers, body: payload });
    } catch {
      throw new ApiError('network');
    }

    if (response.status === 401) {
      await this.options.tokens.clear();
      throw new ApiError('auth.invalid');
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

  private async validationError(response: Response): Promise<ApiError> {
    try {
      const data = (await response.json()) as { code?: ErrorCode; params?: Record<string, string> };
      if (typeof data.code === 'string') {
        return new ApiError(data.code, data.params ?? {});
      }
    } catch {
      // not an API error body
    }
    return new ApiError('unknown');
  }

  async login(email: string, password: string): Promise<Driver> {
    const device_name = this.options.deviceName?.() ?? 'Truck Log mobile';
    const result = await this.request<{ token: string; driver: Driver }>('POST', '/login', { email, password, device_name });
    await this.options.tokens.set(result.token);
    return result.driver;
  }

  async logout(): Promise<void> {
    try {
      await this.request<void>('POST', '/logout');
    } catch {
      // the token is dropped locally regardless
    }
    await this.options.tokens.clear();
  }

  async me(): Promise<Driver | null> {
    if (!(await this.options.tokens.get())) {
      return null;
    }
    try {
      return await this.request<Driver>('GET', '/me');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'auth.invalid') {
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
    return this.request('GET', `/trips/${ulid}`);
  }

  acceptTrip(ulid: Ulid): Promise<void> {
    return this.request('POST', `/trips/${ulid}/accept`);
  }

  rejectTrip(ulid: Ulid, reason: string): Promise<void> {
    return this.request('POST', `/trips/${ulid}/reject`, { reason });
  }

  startTrip(ulid: Ulid): Promise<void> {
    return this.request('POST', `/trips/${ulid}/start`);
  }

  advanceStatus(tripUlid: Ulid, expectedStatusUlid: Ulid): Promise<TripStatus> {
    return this.request('POST', `/trips/${tripUlid}/advance-status`, { expected_status_ulid: expectedStatusUlid });
  }

  sendStatusLocation(tripUlid: Ulid, statusUlid: Ulid, coords: Coords): Promise<void> {
    return this.request('PUT', `/trips/${tripUlid}/statuses/${statusUlid}/location`, { lat: coords.lat, lng: coords.lng });
  }

  completeTrip(ulid: Ulid, cmr: LocalFile | null): Promise<void> {
    if (!cmr) {
      return this.request('POST', `/trips/${ulid}/complete`);
    }
    const form = new FormData();
    form.append('cmr', { uri: cmr.uri, name: cmr.name, type: cmr.mime } as unknown as Blob);
    return this.request('POST', `/trips/${ulid}/complete`, form);
  }

  pauseKinds(): Promise<PauseKind[]> {
    return this.request('GET', '/pause-kinds');
  }

  startPause(tripUlid: Ulid, kind: PauseKindCode): Promise<TripPause> {
    return this.request('POST', `/trips/${tripUlid}/pauses`, { kind });
  }

  endPause(tripUlid: Ulid): Promise<void> {
    return this.request('POST', `/trips/${tripUlid}/pauses/end`);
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
    return this.request('GET', `/eu-crossings/${ulid}/removal-plan`);
  }

  undoCrossing(ulid: Ulid): Promise<void> {
    return this.request('DELETE', `/eu-crossings/${ulid}`);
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
    return this.request('POST', `/company-requests/${ulid}/accept`);
  }

  declineRequest(ulid: Ulid): Promise<void> {
    return this.request('POST', `/company-requests/${ulid}/decline`);
  }

  leaveCompany(): Promise<void> {
    return this.request('POST', '/company/leave');
  }

  notifications(): Promise<AppNotification[]> {
    return this.request('GET', '/notifications');
  }

  markNotificationRead(ulid: Ulid): Promise<void> {
    return this.request('POST', `/notifications/${ulid}/read`);
  }

  notificationPrefs(): Promise<NotificationPrefs> {
    return this.request('GET', '/notification-prefs');
  }

  setNotificationPrefs(p: NotificationPrefs): Promise<void> {
    return this.request('PUT', '/notification-prefs', p);
  }
}
