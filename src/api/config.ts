export type ApiMode = 'mock' | 'http';

export interface ApiConfig {
  mode: ApiMode;
  /** Base URL of `/api/v1`; empty in mock mode. */
  url: string;
}

/**
 * Which server the app talks to, from `EXPO_PUBLIC_API_MODE` / `EXPO_PUBLIC_API_URL`. Fails closed: the mock is
 * for development builds only — a release build with no mode, or with `mock`, does not start (it would otherwise
 * accept any password and save nothing) — and the real server must be `https://` outside development (the password
 * and the token never go over plain HTTP).
 */
export function resolveApiConfig(env: { mode?: string; url?: string }, isDev: boolean): ApiConfig {
  const mode = env.mode ?? (isDev ? 'mock' : undefined);
  if (mode === 'mock') {
    if (!isDev) {
      throw new Error('EXPO_PUBLIC_API_MODE "mock" is for development builds only; a release build needs "http".');
    }
    return { mode, url: '' };
  }
  if (mode !== 'http') {
    throw new Error(`EXPO_PUBLIC_API_MODE must be "mock" or "http" (got ${mode === undefined ? 'nothing' : `"${mode}"`}).`);
  }
  const url = env.url ?? '';
  const secure = url.startsWith('https://') || (isDev && url.startsWith('http://'));
  if (!secure) {
    throw new Error(`EXPO_PUBLIC_API_URL must be an https:// URL in http mode (got "${url}").`);
  }
  return { mode, url };
}

export interface ServiceToken {
  clientId: string;
  clientSecret: string;
}

/**
 * The Cloudflare Access service token the API sits behind, from `EXPO_PUBLIC_CF_ACCESS_CLIENT_ID` / `..._SECRET`.
 * Both or neither: without them the app sends no Cloudflare headers; one without the other refuses to start.
 */
export function resolveServiceToken(env: { id?: string; secret?: string }): ServiceToken | null {
  const clientId = env.id ?? '';
  const clientSecret = env.secret ?? '';
  if (clientId === '' && clientSecret === '') {
    return null;
  }
  if (clientId === '' || clientSecret === '') {
    throw new Error('EXPO_PUBLIC_CF_ACCESS_CLIENT_ID and EXPO_PUBLIC_CF_ACCESS_CLIENT_SECRET must be set together.');
  }
  return { clientId, clientSecret };
}

// `process.env.EXPO_PUBLIC_…` is written out in full so Metro inlines the values at build time.
const config = resolveApiConfig({ mode: process.env.EXPO_PUBLIC_API_MODE, url: process.env.EXPO_PUBLIC_API_URL }, __DEV__);

export const API_MODE: ApiMode = config.mode;
export const API_URL: string = config.url;

export const CF_SERVICE_TOKEN: ServiceToken | null = resolveServiceToken({
  id: process.env.EXPO_PUBLIC_CF_ACCESS_CLIENT_ID,
  secret: process.env.EXPO_PUBLIC_CF_ACCESS_CLIENT_SECRET,
});
