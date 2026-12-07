import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import { useRef } from 'react';

import { useApi } from '@/api/ApiContext';
import { errorText } from '@/api/errors';
import { queryKeys, useApiMutation, useCabin, usePauseKinds } from '@/api/queries';
import type { PauseKind, Trip, TripPause, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { reportPausePosition } from '@/features/pause/reportPausePosition';
import { RunningPause } from '@/features/pause/RunningPause';
import { scheduleReminderForPause } from '@/features/pause/reminder';
import { savePausePoint } from '@/features/tracking/store';
import { durationLabel } from '@/format/duration';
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
  const { data: kinds, error, refetch, isPending } = usePauseKinds(trip.ulid);
  const starting = useRef(false);
  const api = useApi();

  /**
   * Success handler of „start”: the reminder, when the kind has a limit (the driver's press may ask for the
   * permission), and the start position — sent, and kept as the center of the pause's tracking zone.
   */
  function onPauseStarted(pause: TripPause, variables: StartVariables): void {
    void scheduleReminderForPause(pause, variables.kind.name, { ask: true });
    void reportPausePosition(api, variables.tripUlid, pause.ulid, 'start').then((coords) => (coords ? savePausePoint(pause.ulid, coords) : undefined));
  }

  const start = useApiMutation((variables: StartVariables, api) => api.startPause(variables.tripUlid, variables.kind.code), {
    invalidate: [queryKeys.cabin, queryKeys.trip(trip.ulid)],
    success: 'Pause started.',
    area: 'pause.start',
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
          chevron={false}
          onPress={() => pressKind(kind)}
        />
      ))}
    </ListSection>
  );
}

const styles = StyleSheet.create({
  message: { marginHorizontal: 16, fontSize: 17 },
});
