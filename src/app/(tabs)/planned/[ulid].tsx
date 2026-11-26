import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { errorText } from '@/api/errors';
import { isUlid } from '@/api/ids';
import { queryKeys, useApiMutation, useTrip } from '@/api/queries';
import type { Trip, TripStop, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { BackToDrive } from '@/features/planned/BackToDrive';
import { startBlockText } from '@/features/planned/startBlockText';
import { CargoSections } from '@/features/trip/CargoSections';
import { dayAndTime } from '@/format/time';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';

const STOP_TYPE_LABELS: Record<TripStop['type'], string> = { pickup: 'Pickup', waypoint: 'Waypoint', dropoff: 'Dropoff' };

/** One planned trip: stops with appointments, cargo, and the answer — Accept / Decline, then Start (or why not). */
export default function PlannedTripScreen() {
  const t = useT();
  const colors = useColors();
  const { ulid } = useLocalSearchParams<{ ulid: string }>();
  const validUlid = isUlid(ulid);
  const { data: trip, error, isPending, refetch } = useTrip(validUlid ? ulid : '');

  if (!validUlid) {
    return (
      <Screen title={t('Trip')}>
        <Text testID="planned-trip-invalid" style={[styles.message, { color: colors.secondaryText }]}>
          {errorText(null, t)}
        </Text>
      </Screen>
    );
  }
  if (isPending) {
    return (
      <Screen title={t('Trip')}>
        <ActivityIndicator testID="planned-trip-loading" />
      </Screen>
    );
  }
  if (!trip) {
    return (
      <Screen title={t('Trip')}>
        <Text style={[styles.message, { color: colors.secondaryText }]}>{errorText(error, t)}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={() => void refetch()} />
      </Screen>
    );
  }
  return <PlannedTrip trip={trip} />;
}

function PlannedTrip({ trip }: { trip: Trip }) {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const answering = useRef(false);
  const starting = useRef(false);
  const accepted = trip.accepted_at !== null;
  const open = !trip.is_active && trip.completed_at === null;

  const accept = useApiMutation((ulid: Ulid, api) => api.acceptTrip(ulid), {
    invalidate: [queryKeys.cabin, queryKeys.planned, queryKeys.trip(trip.ulid)],
    success: 'Trip accepted.',
  });

  /** Success handler of Start: back to the list (the trip is no longer planned), then to the Trip tab. */
  function onTripStarted(): void {
    router.dismissTo('/planned');
    router.navigate('/trip');
  }

  // Every trip's start block may change once one starts, so all cached trips refresh (the ['trip'] prefix).
  const start = useApiMutation((ulid: Ulid, api) => api.startTrip(ulid), {
    invalidate: [queryKeys.cabin, queryKeys.planned, queryKeys.trips],
    success: 'Trip started.',
    onSuccess: onTripStarted,
  });

  function pressAccept(): void {
    if (answering.current) {
      return;
    }
    answering.current = true;
    haptic('success');
    accept.mutate(trip.ulid, { onSettled: () => (answering.current = false) });
  }

  function pressStart(): void {
    if (starting.current) {
      return;
    }
    starting.current = true;
    haptic('success');
    start.mutate(trip.ulid, { onSettled: () => (starting.current = false) });
  }

  return (
    <Screen title={trip.reference}>
      <BackToDrive />

      <View style={styles.heading}>
        <Text style={[styles.name, { color: colors.text }]}>{trip.name}</Text>
        <Text style={[styles.reference, { color: colors.secondaryText }]}>{trip.reference}</Text>
        <Text testID="planned-plates" style={[styles.plates, { color: colors.secondaryText }]}>
          {`${t('Vehicle')}: ${trip.vehicle.registration_plate}`}
          {trip.trailer ? ` · ${t('Trailer')}: ${trip.trailer.registration_plate}` : ''}
        </Text>
      </View>

      {open ? (
        <View style={styles.actions}>
          {accepted ? (
            <>
              <Text testID="planned-accepted" style={[styles.accepted, { color: colors.success }]}>
                {t('Accepted')}
              </Text>
              {trip.start_block ? (
                <Text testID="start-block" style={[styles.message, { color: colors.secondaryText }]}>
                  {startBlockText(trip.start_block, t)}
                </Text>
              ) : (
                <BigButton testID="start-trip" tone="primary" icon="truck" label={t('Start')} loading={start.isPending} onPress={pressStart} />
              )}
            </>
          ) : (
            <>
              <BigButton testID="accept-trip" tone="primary" icon="check" label={t('Accept')} loading={accept.isPending} onPress={pressAccept} />
              <BigButton testID="decline-trip" tone="danger" label={t('Decline')} onPress={() => router.push({ pathname: '/planned/reject', params: { trip: trip.ulid } })} />
            </>
          )}
        </View>
      ) : null}

      <ListSection header={t('Stops')}>
        {trip.stops.map((stop) => (
          <ListRow
            key={stop.ulid}
            testID={`stop-${stop.ulid}`}
            title={`${stop.city} — ${stop.company}`}
            subtitle={`${t(STOP_TYPE_LABELS[stop.type])} · ${stop.address}${stop.appointment_at ? `\n${t('Appointment')}: ${dayAndTime(stop.appointment_at, stop.timezone, t.locale)}` : ''}`}
          />
        ))}
      </ListSection>

      <CargoSections cargo={trip.cargo} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { marginHorizontal: 16, gap: 2 },
  name: { fontSize: 26, fontWeight: '700' },
  reference: { fontSize: 15, fontVariant: ['tabular-nums'] },
  plates: { fontSize: 15 },
  actions: { gap: 8 },
  accepted: { marginHorizontal: 16, fontSize: 17, fontWeight: '600' },
  message: { marginHorizontal: 16, fontSize: 17 },
});
