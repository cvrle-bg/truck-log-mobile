import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { useApi } from '@/api/ApiContext';
import { errorText } from '@/api/errors';
import { queryKeys, useApiMutation, useCabin } from '@/api/queries';
import type { Trip, TripStatus, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { callNumber } from '@/device/links';
import { RunningPause } from '@/features/pause/RunningPause';
import { EuCrossingButton } from '@/features/trip/EuCrossingButton';
import { flushStatusItems } from '@/features/tracking/outbox';
import { STANDING_STATUSES } from '@/features/tracking/rules';
import { reportStatusPosition } from '@/features/trip/reportStatusPosition';
import { StatusTimeline } from '@/features/trip/StatusTimeline';
import { TripReferences } from '@/features/trip/TripReferences';
import { vehicleLine } from '@/features/trip/vehicleLine';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';
import { toast } from '@/ui/toast';
import { log } from '@/log/logger';

interface AdvanceVariables {
  tripUlid: Ulid;
  statusUlid: Ulid;
}

/** The cabin: the driver's active trip — statuses, EU crossing, completing, call, details (with the stops). */
export default function CabinScreen() {
  const t = useT();
  const colors = useColors();
  const { data: cabin, error, refetch, isPending } = useCabin();

  if (isPending) {
    return (
      <Screen title="Toura">
        <ActivityIndicator testID="cabin-loading" />
      </Screen>
    );
  }
  if (!cabin) {
    return (
      <Screen title="Toura">
        <Text style={[styles.message, { color: colors.secondaryText }]}>{errorText(error, t)}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={() => void refetch()} />
      </Screen>
    );
  }

  return (
    <Screen title="Toura">
      {cabin.active ? <ActiveTrip trip={cabin.active} cabin={cabin} /> : <NoTrip cabin={cabin} />}
    </Screen>
  );
}

type CabinData = NonNullable<ReturnType<typeof useCabin>['data']>;

function ActiveTrip({ trip, cabin }: { trip: Trip; cabin: CabinData }) {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const api = useApi();
  const queryClient = useQueryClient();
  const advancing = useRef(false);

  /** After a status is marked: its position (see reportStatusPosition). */
  async function reportPosition(tripUlid: Ulid, status: TripStatus): Promise<void> {
    const standing = status.kind_code != null && STANDING_STATUSES.includes(status.kind_code);
    try {
      // The server names the place from the coordinates: refetch once it has them, so the status shows it now.
      await reportStatusPosition(api, tripUlid, status.ulid, standing, () => void queryClient.invalidateQueries({ queryKey: queryKeys.cabin }));
    } catch (e) {
      // The status is already saved; the place is a bonus.
      log.error({ source: 'os', area: 'trip.status_location', message: 'status position could not be sent', cause: e });
    }
  }

  /** Success handler of „next status”. */
  function onStatusAdvanced(status: TripStatus, variables: AdvanceVariables): void {
    void reportPosition(variables.tripUlid, status);
  }

  // A movement report of the status being left still waiting in the outbox goes first: the server takes it only while
  // that status is current.
  const advance = useApiMutation(async (variables: AdvanceVariables, api) => {
    await flushStatusItems(api, variables.tripUlid);
    return api.advanceStatus(variables.tripUlid, variables.statusUlid);
  }, {
    invalidate: [queryKeys.cabin, queryKeys.trip(trip.ulid)],
    success: (status) => t('Status updated to :name', { name: t(status.name) }),
    onSuccess: onStatusAdvanced,
    area: 'trip.status',
  });

  function pressNextStatus(): void {
    if (advancing.current || trip.next_status_ulid === null) {
      return;
    }
    advancing.current = true;
    haptic('success');
    advance.mutate({ tripUlid: trip.ulid, statusUlid: trip.next_status_ulid }, { onSettled: () => (advancing.current = false) });
  }

  const pause = trip.open_pause;

  return (
    <>
      <View style={styles.heading}>
        <Text style={[styles.name, { color: colors.text }]}>{trip.name}</Text>
        <TripReferences trip={trip} />
        <Text style={[styles.plates, { color: colors.secondaryText }]}>
          {vehicleLine(trip, t)}
        </Text>
      </View>

      {/* A running pause holds the trip (decided 28.11.): no crossing, status or completing until „End pause”; the server refuses them too. */}
      {pause ? <RunningPause trip={trip} pause={pause} /> : <EuCrossingButton inEu={cabin.in_eu} canEnterEu={cabin.can_enter_eu} canExitEu={cabin.can_exit_eu} />}

      <StatusTimeline statuses={trip.statuses} nextStatusUlid={pause ? null : trip.next_status_ulid} onAdvance={pressNextStatus} advancing={advance.isPending} />

      <View style={styles.finish}>
        {trip.cmr ? (
          <ListSection>
            <ListRow testID="cmr-uploaded" icon="doc" title={t('CMR uploaded.')} subtitle={trip.cmr.file_name} onPress={() => router.push('/trip/cmr')} />
          </ListSection>
        ) : null}
        {/* The server decides (decided 28.11.: after the last status, no pause running); the hint shows only while statuses are left. */}
        {pause ? null : trip.can_complete ? (
          <>
            <BigButton testID="complete-trip" tone="success" icon="check" label={t('Complete trip')} onPress={() => router.push('/trip/complete')} />
            {trip.cmr_required_to_complete ? <Text style={[styles.hint, { color: colors.secondaryText }]}>{t('You attach the signed CMR when completing.')}</Text> : null}
          </>
        ) : trip.next_status_ulid !== null ? (
          <Text testID="complete-after-statuses" style={[styles.hint, { color: colors.secondaryText }]}>{t('You complete the trip after the last status.')}</Text>
        ) : null}
      </View>

      <CallDispatcher phone={cabin.dispatcher_phone} />

      <ListSection>
        <ListRow testID="trip-details" icon="doc" title={t('Trip details')} onPress={() => router.push('/trip/details')} />
      </ListSection>
    </>
  );
}

function NoTrip({ cabin }: { cabin: CabinData }) {
  const t = useT();
  const colors = useColors();
  return (
    <>
      <Text style={[styles.empty, { color: colors.text }]}>{t('No trips to drive.')}</Text>
      <CallDispatcher phone={cabin.dispatcher_phone} />
    </>
  );
}

/** „Call dispatcher” opens the dialer; hidden when the company has no phone. */
function CallDispatcher({ phone }: { phone: string | null }) {
  const t = useT();
  if (!phone) {
    return null;
  }
  return (
    <BigButton
      testID="call-dispatcher"
      tone="neutral"
      icon="phone"
      label={t('Call dispatcher')}
      onPress={() =>
        callNumber(phone).catch((e: unknown) => {
          toast(errorText(e, t, 'trip.call_dispatcher'), 'error');
        })
      }
    />
  );
}

const styles = StyleSheet.create({
  heading: { marginHorizontal: 16, gap: 2 },
  name: { fontSize: 26, fontWeight: '700' },
  plates: { fontSize: 15 },
  finish: { gap: 8 },
  hint: { marginHorizontal: 32, fontSize: 13, textAlign: 'center' },
  empty: { marginHorizontal: 16, fontSize: 22, fontWeight: '600' },
  message: { marginHorizontal: 16, fontSize: 17 },
});
