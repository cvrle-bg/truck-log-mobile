import type { T } from '@/i18n/t';

/** „45 min”, „1 h”, „2 h 10 min”, in the language of `t`. */
export function durationLabel(minutes: number, t: T): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  if (hours === 0) {
    return t(':minutes min', { minutes: rest });
  }
  if (rest === 0) {
    return t(':hours h', { hours });
  }
  return t(':hours h :minutes min', { hours, minutes: rest });
}
