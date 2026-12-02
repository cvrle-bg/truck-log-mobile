import type { Sink } from '@/log/logger';
import type { LogEvent, Severity } from '@/log/types';

const METHOD: Record<Severity, 'log' | 'warn' | 'error'> = { debug: 'log', info: 'log', warn: 'warn', error: 'error', fatal: 'error' };

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function localTime(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}.${pad(d.getMilliseconds(), 3)}`;
}

/** One readable line per event, e.g. `23:10:04.120 WARN  [api] trip.complete  POST /trips/{trip}/complete → 422 code (812 ms) trace=4bf92f35`. */
export function formatLine(event: LogEvent): string {
  const head = `${localTime(event.time)} ${event.severity.toUpperCase().padEnd(5)} [${event.source}]${event.source === 'os' || event.source === 'ui' || event.source === 'app' ? ' ' : ''} ${event.area}`;
  const { http, error } = event;
  if (http) {
    const status = http.status === undefined ? 'no response' : String(http.status);
    const what = error?.code ?? error?.message;
    return `${head}  ${http.method} ${http.route} → ${status}${what ? ` ${what}` : ''} (${http.duration_ms} ms) trace=${http.trace_id.slice(0, 8)}`;
  }
  return `${head}  ${error ? `${error.type}: ${error.message}` : event.message}`;
}

export const consoleSink: Sink = {
  write(event) {
    console[METHOD[event.severity]](formatLine(event), event);
  },
};
