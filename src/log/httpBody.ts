const MAX_CODE = 100;
const MAX_PARAMS = 20;
/** `LogEvent.http.response` is at most this long. */
const MAX_RESPONSE = 500;

/** UTF-8 length without `TextEncoder` (not guaranteed on every runtime). */
function byteLength(text: string): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

/**
 * What may be logged of a failure response body: the `code` and the NAMES of `params` (values can hold a plate, a
 * name), never `message`; any other body is reduced to its content type and length.
 */
export function summarizeBody(contentType: string, text: string): string {
  return summarize(contentType, text).slice(0, MAX_RESPONSE);
}

function summarize(contentType: string, text: string): string {
  try {
    const data: unknown = JSON.parse(text);
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
      const { code, params } = data as { code?: unknown; params?: unknown };
      if (typeof code === 'string') {
        const names =
          params !== null && typeof params === 'object' && !Array.isArray(params)
            ? Object.keys(params).slice(0, MAX_PARAMS).map((k) => k.slice(0, MAX_CODE))
            : [];
        return JSON.stringify({ code: code.slice(0, MAX_CODE), params: names });
      }
    }
  } catch {
    // not JSON: fall through to type and length
  }
  const type = contentType.split(';')[0].trim().slice(0, MAX_CODE) || 'unknown';
  return `${type}, ${byteLength(text)} bytes`;
}
