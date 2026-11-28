import { StyleSheet, Text } from 'react-native';

import { useCabin } from '@/api/queries';
import { CargoSections } from '@/features/trip/CargoSections';
import { StopsSection } from '@/features/trip/StopsSection';
import { useT } from '@/i18n/useT';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';

/**
 * The active trip's papers: its stops (where to load and unload, and when), the goods, the customs and border, and
 * the forwarder's instructions. The stops came here when the cabin dropped its navigation (28.11.).
 */
export default function TripDetailsScreen() {
  const t = useT();
  const colors = useColors();
  const { data: cabin } = useCabin();
  const trip = cabin?.active;

  if (!trip) {
    return (
      <Screen title={t('Trip details')}>
        <Text style={[styles.empty, { color: colors.secondaryText }]}>{t('No trips to drive.')}</Text>
      </Screen>
    );
  }

  return (
    <Screen title={t('Trip details')}>
      <StopsSection stops={trip.stops} />
      <CargoSections cargo={trip.cargo} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  empty: { marginHorizontal: 16, fontSize: 17 },
});
