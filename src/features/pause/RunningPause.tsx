import { useRef } from 'react';

import { useApi } from '@/api/ApiContext';
import { queryKeys, useApiMutation, usePauseKinds } from '@/api/queries';
import type { Trip, TripPause, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { cancelPauseReminder } from '@/device/notifications';
import { reportPausePosition } from '@/features/pause/reportPausePosition';
import { useNow } from '@/features/pause/useNow';
import { flushPauseItems } from '@/features/tracking/outbox';
import { durationLabel } from '@/format/duration';
import { clockTime } from '@/format/time';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';

/**
 * The running pause (kind, since when, how long) and „End pause”. On the Pause tab, and on the cabin in place of the
 * EU button while the pause holds the trip.
 */
export function RunningPause({ trip, pause }: { trip: Trip; pause: TripPause }) {
  const t = useT();
  const { data: kinds } = usePauseKinds(trip.ulid);
  const now = useNow();
  const api = useApi();
  const ending = useRef(false);
  const kindName = kinds?.find((kind) => kind.code === pause.kind_code)?.name ?? pause.kind_code;
  const elapsedMinutes = Math.max(0, Math.floor((now - new Date(pause.started_at).getTime()) / 60_000));

  /** Success handler of „End pause”. */
  function onPauseEnded(_result: void, tripUlid: Ulid): void {
    void cancelPauseReminder();
    // After the end call resolved: the server refuses an `end` point while the pause still runs.
    void reportPausePosition(api, tripUlid, pause.ulid, 'end');
  }

  // What waits in the outbox for this pause (a movement report kept without signal) goes first: the server takes it
  // only while the pause runs.
  const end = useApiMutation(async (tripUlid: Ulid, api) => {
    await flushPauseItems(api, pause.ulid);
    await api.endPause(tripUlid);
  }, {
    invalidate: [queryKeys.cabin, queryKeys.trip(trip.ulid)],
    success: 'Pause ended.',
    area: 'pause.end',
    onSuccess: onPauseEnded,
  });

  function pressEnd(): void {
    if (ending.current) {
      return;
    }
    ending.current = true;
    haptic('success');
    end.mutate(trip.ulid, { onSettled: () => (ending.current = false) });
  }

  return (
    <>
      <ListSection>
        <ListRow testID="pause-running" icon="pause" title={kindName} subtitle={`${t('since :time', { time: clockTime(pause.started_at, null) })} · ${durationLabel(elapsedMinutes, t)}`} />
      </ListSection>
      <BigButton testID="end-pause" tone="primary" icon="play" label={t('End pause')} loading={end.isPending} onPress={pressEnd} />
    </>
  );
}
