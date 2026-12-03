import { resolveServiceToken, resolveApiConfig } from '../config';

describe('resolveApiConfig', () => {
  it('falls back to the mock only in a development build', () => {
    expect(resolveApiConfig({}, true)).toEqual({ mode: 'mock', url: '' });
    expect(() => resolveApiConfig({}, false)).toThrow('EXPO_PUBLIC_API_MODE');
  });

  it('accepts an explicit mock mode only in a development build', () => {
    expect(resolveApiConfig({ mode: 'mock' }, true)).toEqual({ mode: 'mock', url: '' });
    expect(() => resolveApiConfig({ mode: 'mock' }, false)).toThrow('development builds only');
    expect(() => resolveApiConfig({ mode: 'mock', url: 'https://truck-log.example/api/v1' }, false)).toThrow('development builds only');
  });

  it('refuses a mode it does not know', () => {
    expect(() => resolveApiConfig({ mode: 'Http' }, true)).toThrow('"Http"');
    expect(() => resolveApiConfig({ mode: '' }, true)).toThrow('EXPO_PUBLIC_API_MODE');
  });

  it('needs an https:// server outside development', () => {
    expect(resolveApiConfig({ mode: 'http', url: 'https://truck-log.example/api/v1' }, false)).toEqual({ mode: 'http', url: 'https://truck-log.example/api/v1' });
    expect(() => resolveApiConfig({ mode: 'http', url: 'http://truck-log.example/api/v1' }, false)).toThrow('https://');
    expect(() => resolveApiConfig({ mode: 'http' }, false)).toThrow('https://');
  });

  it('allows a plain http:// server (a laptop on the LAN) only in development', () => {
    expect(resolveApiConfig({ mode: 'http', url: 'http://192.168.1.10/api/v1' }, true).url).toBe('http://192.168.1.10/api/v1');
    expect(() => resolveApiConfig({ mode: 'http', url: 'ftp://x' }, true)).toThrow('https://');
  });
});

describe('resolveServiceToken', () => {
  it('is null when neither variable is set', () => {
    expect(resolveServiceToken({})).toBeNull();
    expect(resolveServiceToken({ id: '', secret: '' })).toBeNull();
  });

  it('takes both values', () => {
    expect(resolveServiceToken({ id: 'a.access', secret: 's' })).toEqual({ clientId: 'a.access', clientSecret: 's' });
  });

  it('refuses one without the other', () => {
    expect(() => resolveServiceToken({ id: 'a' })).toThrow('EXPO_PUBLIC_CF_ACCESS_CLIENT_');
    expect(() => resolveServiceToken({ secret: 's' })).toThrow('EXPO_PUBLIC_CF_ACCESS_CLIENT_');
  });
});
