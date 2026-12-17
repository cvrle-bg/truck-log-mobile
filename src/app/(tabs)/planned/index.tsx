import { useRouter } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';

import { errorText } from '@/api/errors';
import { usePlanned } from '@/api/queries';
import { BackToDrive } from '@/features/planned/BackToDrive';
import { referenceLabel } from '@/features/trip/tripReference';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';

/** Trips assigned to the driver that have not started: name, order number · reference · plate, accepted or waiting for an answer. */
export default function PlannedScreen() {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const { data: trips, error, isPending, refetch } = usePlanned();

  if (isPending) {
    return (
      <Screen title={t('Planned trips')}>
        <ActivityIndicator testID="planned-loading" />
      </Screen>
    );
  }
  if (!trips) {
    return (
      <Screen title={t('Planned trips')}>
        <Text style={[styles.message, { color: colors.secondaryText }]}>{errorText(error, t)}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={() => void refetch()} />
      </Screen>
    );
  }

  return (
    <Screen title={t('Planned trips')}>
      <BackToDrive />
      {trips.length === 0 ? (
        <Text testID="planned-empty" style={[styles.message, { color: colors.secondaryText }]}>
          {t('No trips to drive.')}
        </Text>
      ) : (
        <ListSection>
          {trips.map((trip) => (
            <ListRow
              key={trip.ulid}
              testID={`planned-${trip.ulid}`}
              title={trip.name}
              subtitle={`${referenceLabel(trip)} · ${trip.vehicle?.registration_plate ?? t('None')}`}
              value={trip.accepted_at ? t('Accepted') : t('Awaiting your answer')}
              icon={trip.accepted_at ? 'check' : undefined}
              onPress={() => router.push({ pathname: '/planned/[ulid]', params: { ulid: trip.ulid } })}
            />
          ))}
        </ListSection>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  message: { marginHorizontal: 16, fontSize: 17 },
});
