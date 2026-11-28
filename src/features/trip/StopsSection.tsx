import type { TripStop } from '@/api/types';
import { dayAndTime } from '@/format/time';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';

const STOP_TYPE_LABELS: Record<TripStop['type'], string> = { pickup: 'Pickup', waypoint: 'Waypoint', dropoff: 'Dropoff' };

/** A trip's stops in order: where to load and unload, with the appointment in the stop's own time zone. Information only. */
export function StopsSection({ stops }: { stops: TripStop[] }) {
  const t = useT();
  return (
    <ListSection header={t('Stops')}>
      {stops.map((stop) => (
        <ListRow
          key={stop.ulid}
          testID={`stop-${stop.ulid}`}
          title={`${stop.city} — ${stop.company}`}
          subtitle={`${t(STOP_TYPE_LABELS[stop.type])} · ${stop.address}${stop.appointment_at ? `\n${t('Appointment')}: ${dayAndTime(stop.appointment_at, stop.timezone, t.locale)}` : ''}`}
        />
      ))}
    </ListSection>
  );
}
