import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import { useRef } from 'react';

import { errorText } from '@/api/errors';
import { queryKeys, useApiMutation, useCabin, usePauseKinds } from '@/api/queries';
import type { PauseKind, Trip, TripPause, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { cancelPauseReminder } from '@/device/notifications';
import { scheduleReminderForPause } from '@/features/pause/reminder';
import { useNow } from '@/features/pause/useNow';
import { durationLabel } from '@/format/duration';
import { clockTime } from '@/format/time';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';

interface StartVariables {
  tripUlid: Ulid;
  kind: PauseKind;
}

/** Pause tab: choose a kind of pause, or see the running one and end it. The server decides which kinds exist and when. */
export default function PauseScreen() {
  const t = useT();
  const colors = useColors();
  const { data: cabin, error, refetch, isPending } = useCabin();

  if (isPending) {
    return (
      <Screen title={t('Pause')}>
        <ActivityIndicator testID="pause-loading" />
      </Screen>
    );
  }
  if (!cabin) {
    return (
      <Screen title={t('Pause')}>
        <Text style={[styles.message, { color: colors.secondaryText }]}>{errorText(error, t)}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={() => void refetch()} />
      </Screen>
    );
  }
  if (!cabin.active) {
    return (
      <Screen title={t('Pause')}>
        <Text testID="pause-no-trip" style={[styles.message, { color: colors.secondaryText }]}>
          {t('A pause starts on a trip that is on the road.')}
        </Text>
      </Screen>
    );
  }

  return <Screen title={t('Pause')}>{cabin.active.open_pause ? <RunningPause trip={cabin.active} pause={cabin.active.open_pause} /> : <PickKind trip={cabin.active} />}</Screen>;
}

function PickKind({ trip }: { trip: Trip }) {
  const t = useT();
  const colors = useColors();
  const { data: kinds, error, refetch, isPending } = usePauseKinds();
  const starting = useRef(false);

  /** Success handler of „start”: the reminder, when the kind has a limit; the driver's press may ask for the permission. */
  function onPauseStarted(pause: TripPause, variables: StartVariables): void {
    void scheduleReminderForPause(pause, variables.kind.name, { ask: true });
  }

  const start = useApiMutation((variables: StartVariables, api) => api.startPause(variables.tripUlid, variables.kind.code), {
    invalidate: [queryKeys.cabin, queryKeys.trip(trip.ulid)],
    success: 'Pause started.',
    onSuccess: onPauseStarted,
  });

  function pressKind(kind: PauseKind): void {
    if (starting.current) {
      return;
    }
    starting.current = true;
    haptic('success');
    start.mutate({ tripUlid: trip.ulid, kind }, { onSettled: () => (starting.current = false) });
  }

  if (isPending) {
    return <ActivityIndicator testID="pause-kinds-loading" />;
  }
  if (!kinds) {
    return (
      <>
        <Text style={[styles.message, { color: colors.secondaryText }]}>{errorText(error, t)}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={() => void refetch()} />
      </>
    );
  }

  return (
    <ListSection header={t('What kind of pause?')}>
      {kinds.map((kind) => (
        <ListRow
          key={kind.code}
          testID={`pause-kind-${kind.code}`}
          icon="pause"
          title={kind.limit_minutes === null ? kind.name : `${kind.name} (${durationLabel(kind.limit_minutes, t)})`}
          disabled={start.isPending}
          onPress={() => pressKind(kind)}
        />
      ))}
    </ListSection>
  );
}

function RunningPause({ trip, pause }: { trip: Trip; pause: TripPause }) {
  const t = useT();
  const colors = useColors();
  const { data: kinds } = usePauseKinds();
  const now = useNow();
  const ending = useRef(false);
  const kindName = kinds?.find((kind) => kind.code === pause.kind_code)?.name ?? pause.kind_code;
  const elapsedMinutes = Math.max(0, Math.floor((now - new Date(pause.started_at).getTime()) / 60_000));

  /** Success handler of „End pause”. */
  function onPauseEnded(): void {
    void cancelPauseReminder();
  }

  const end = useApiMutation((tripUlid: Ulid, api) => api.endPause(tripUlid), {
    invalidate: [queryKeys.cabin, queryKeys.trip(trip.ulid)],
    success: 'Pause ended.',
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

const styles = StyleSheet.create({
  message: { marginHorizontal: 16, fontSize: 17 },
});
