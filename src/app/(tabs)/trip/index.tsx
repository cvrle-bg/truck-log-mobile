import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { useApi } from '@/api/ApiContext';
import { errorText } from '@/api/errors';
import { queryKeys, useApiMutation, useCabin } from '@/api/queries';
import type { Coords, Trip, TripStatus, TripStop, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { getQuickPosition } from '@/device/location';
import { cancelPauseReminder } from '@/device/notifications';
import { openNavigation } from '@/device/maps';
import { callNumber, openLink } from '@/device/links';
import { EuCrossingButton } from '@/features/trip/EuCrossingButton';
import { StatusTimeline } from '@/features/trip/StatusTimeline';
import { lastKnownPositionKey, useLastKnownPosition } from '@/features/trip/useLastKnownPosition';
import { airDistanceLabel, haversineKm } from '@/format/distance';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';
import { toast } from '@/ui/toast';

interface AdvanceVariables {
  tripUlid: Ulid;
  statusUlid: Ulid;
}

const STOP_TYPE_LABELS: Record<TripStop['type'], string> = { pickup: 'Pickup', waypoint: 'Waypoint', dropoff: 'Dropoff' };

/** The cabin: the driver's active trip — statuses, EU crossing, completing, navigation, call, details. */
export default function CabinScreen() {
  const t = useT();
  const colors = useColors();
  const { data: cabin, error, refetch, isPending } = useCabin();

  if (isPending) {
    return (
      <Screen title={t('Trip')}>
        <ActivityIndicator testID="cabin-loading" />
      </Screen>
    );
  }
  if (!cabin) {
    return (
      <Screen title={t('Trip')}>
        <Text style={[styles.message, { color: colors.secondaryText }]}>{errorText(error, t)}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={() => void refetch()} />
      </Screen>
    );
  }

  return (
    <Screen title={t('Trip')}>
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
  const { data: position } = useLastKnownPosition();
  const advancing = useRef(false);

  /** After a status is marked: the one position reading, sent in the background. Errors are ignored. */
  async function reportPosition(tripUlid: Ulid, statusUlid: Ulid): Promise<void> {
    try {
      const coords: Coords | null = await getQuickPosition();
      if (coords) {
        await api.sendStatusLocation(tripUlid, statusUlid, coords);
        // The server names the place from these coordinates: refetch so the status shows it now.
        void queryClient.invalidateQueries({ queryKey: queryKeys.cabin });
        void queryClient.invalidateQueries({ queryKey: lastKnownPositionKey });
      }
    } catch {
      // The status is already saved; the place is a bonus.
    }
  }

  /** Success handler of „next status”. */
  function onStatusAdvanced(status: TripStatus, variables: AdvanceVariables): void {
    void cancelPauseReminder();
    void reportPosition(variables.tripUlid, status.ulid);
  }

  const advance = useApiMutation((variables: AdvanceVariables, api) => api.advanceStatus(variables.tripUlid, variables.statusUlid), {
    invalidate: [queryKeys.cabin, queryKeys.trip(trip.ulid)],
    success: (status) => t('Status updated to :name', { name: t(status.name) }),
    onSuccess: onStatusAdvanced,
  });

  function pressNextStatus(): void {
    if (advancing.current || trip.next_status_ulid === null) {
      return;
    }
    advancing.current = true;
    haptic('success');
    advance.mutate({ tripUlid: trip.ulid, statusUlid: trip.next_status_ulid }, { onSettled: () => (advancing.current = false) });
  }

  /** Runs a device action (maps, dialer, document); a failure becomes the generic error toast. */
  async function guarded(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (e) {
      toast(errorText(e, t), 'error');
    }
  }

  const cmrUrl = trip.cmr?.url ?? null;

  return (
    <>
      <View style={styles.heading}>
        <Text style={[styles.name, { color: colors.text }]}>{trip.name}</Text>
        <Text style={[styles.reference, { color: colors.secondaryText }]}>{trip.reference}</Text>
        <Text style={[styles.plates, { color: colors.secondaryText }]}>
          {`${t('Vehicle')}: ${trip.vehicle.registration_plate}`}
          {trip.trailer ? ` · ${t('Trailer')}: ${trip.trailer.registration_plate}` : ''}
        </Text>
      </View>

      <EuCrossingButton inEu={cabin.in_eu} canEnterEu={cabin.can_enter_eu} />

      <StatusTimeline statuses={trip.statuses} nextStatusUlid={trip.next_status_ulid} onAdvance={pressNextStatus} advancing={advance.isPending} />

      <View style={styles.finish}>
        {cmrUrl ? (
          <ListSection>
            <ListRow testID="cmr-uploaded" icon="doc" title={t('CMR uploaded.')} subtitle={trip.cmr?.file_name} onPress={() => void guarded(() => openLink(cmrUrl))} />
          </ListSection>
        ) : null}
        <BigButton testID="complete-trip" tone="success" icon="check" label={t('Complete trip')} onPress={() => router.push('/trip/complete')} />
        {trip.cmr_required_to_complete ? <Text style={[styles.hint, { color: colors.secondaryText }]}>{t('You attach the signed CMR when completing.')}</Text> : null}
      </View>

      <ListSection header={t('Navigate')}>
        {trip.stops.map((stop) => (
          <ListRow
            key={stop.ulid}
            testID={`navigate-${stop.ulid}`}
            icon="map"
            title={`${stop.city} — ${stop.company}`}
            subtitle={`${t(STOP_TYPE_LABELS[stop.type])} · ${stop.address}`}
            value={position && stop.coords ? airDistanceLabel(haversineKm(position, stop.coords), t) : undefined}
            onPress={() => void guarded(() => openNavigation(stop))}
          />
        ))}
      </ListSection>

      <CallDispatcher phone={cabin.dispatcher_phone} />

      <ListSection>
        <ListRow testID="trip-details" icon="doc" title={t('Trip details')} onPress={() => router.push('/trip/details')} />
      </ListSection>

      <PlannedLink planned={cabin.planned_total} awaiting={cabin.awaiting_answer} />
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
      <PlannedLink planned={cabin.planned_total} awaiting={cabin.awaiting_answer} />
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
          toast(errorText(e, t), 'error');
        })
      }
    />
  );
}

/** One line to the planned trips with how many wait for an answer; hidden when there are none. */
function PlannedLink({ planned, awaiting }: { planned: number; awaiting: number }) {
  const t = useT();
  const router = useRouter();
  if (planned === 0) {
    return null;
  }
  return (
    <ListSection>
      <ListRow
        testID="planned-link"
        icon="calendar"
        title={t('Planned trips')}
        value={awaiting > 0 ? t('Waiting for an answer: :count', { count: awaiting }) : undefined}
        onPress={() => router.navigate('/planned')}
      />
    </ListSection>
  );
}

const styles = StyleSheet.create({
  heading: { marginHorizontal: 16, gap: 2 },
  name: { fontSize: 26, fontWeight: '700' },
  reference: { fontSize: 15, fontVariant: ['tabular-nums'] },
  plates: { fontSize: 15 },
  finish: { gap: 8 },
  hint: { marginHorizontal: 32, fontSize: 13, textAlign: 'center' },
  empty: { marginHorizontal: 16, fontSize: 22, fontWeight: '600' },
  message: { marginHorizontal: 16, fontSize: 17 },
});
