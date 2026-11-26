import { t } from '@/i18n/t';

export function durationLabel(minutes: number): string {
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
