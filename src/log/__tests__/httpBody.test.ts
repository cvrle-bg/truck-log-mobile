import { summarizeBody } from '@/log/httpBody';

describe('summarizeBody', () => {
  it('keeps the code and the param names, never values or message', () => {
    expect(
      summarizeBody('application/json', '{"code":"trip.not_behind_truck","params":{"plate":"BG-123-AB"},"message":"x"}'),
    ).toBe('{"code":"trip.not_behind_truck","params":["plate"]}');
  });

  it('reduces a JSON body without a code to type and length', () => {
    expect(summarizeBody('application/json', '{"message":"Forbidden","ip_address":"1.2.3.4"}')).toBe('application/json, 46 bytes');
  });

  it('reduces HTML to type and length', () => {
    expect(summarizeBody('text/html', '<html>abc</html>')).toBe('text/html, 16 bytes');
  });

  it('reduces invalid JSON to type and length', () => {
    expect(summarizeBody('application/json', '{oops')).toBe('application/json, 5 bytes');
  });

  it('counts UTF-8 bytes and drops content type parameters', () => {
    expect(summarizeBody('text/plain; charset=utf-8', 'čć')).toBe('text/plain, 4 bytes');
  });

  it('handles a missing content type and a code without params', () => {
    expect(summarizeBody('', '')).toBe('unknown, 0 bytes');
    expect(summarizeBody('application/json', '{"code":"unknown"}')).toBe('{"code":"unknown","params":[]}');
  });

  it('never exceeds 500 characters', () => {
    const params = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${'k'.repeat(60)}${i}`, 'v']));
    expect(summarizeBody('application/json', JSON.stringify({ code: 'x', params })).length).toBeLessThanOrEqual(500);
  });
});
