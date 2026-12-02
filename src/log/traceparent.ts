/** W3C trace context ids. Correlation, not security: `Math.random` is the fallback when `crypto` is missing. */
function randomHex(length: number): string {
  const bytes = Math.ceil(length / 2);
  const values = new Uint8Array(bytes);
  const crypto = globalThis.crypto;
  if (typeof crypto?.getRandomValues === 'function') {
    crypto.getRandomValues(values);
  } else {
    for (let i = 0; i < bytes; i++) values[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (const v of values) out += v.toString(16).padStart(2, '0');
  out = out.slice(0, length);
  // An all-zero id is invalid in W3C trace context.
  return /^0+$/.test(out) ? `${out.slice(0, -1)}1` : out;
}

/** `00-<trace id>-<span id>-01`, plus the trace id for the log event. */
export function newTraceparent(): { header: string; traceId: string } {
  const traceId = randomHex(32);
  return { header: `00-${traceId}-${randomHex(16)}-01`, traceId };
}
