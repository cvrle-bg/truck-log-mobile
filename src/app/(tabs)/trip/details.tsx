import { StyleSheet, Text } from 'react-native';

import { useCabin } from '@/api/queries';
import { CargoSections } from '@/features/trip/CargoSections';
import { useT } from '@/i18n/useT';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';

/** The active trip's papers: the goods, the customs and border, and the forwarder's instructions. */
export default function TripDetailsScreen() {
  const t = useT();
  const colors = useColors();
  const { data: cabin } = useCabin();
  const cargo = cabin?.active?.cargo;

  if (!cargo) {
    return (
      <Screen title={t('Trip details')}>
        <Text style={[styles.empty, { color: colors.secondaryText }]}>{t('No trips to drive.')}</Text>
      </Screen>
    );
  }

  return (
    <Screen title={t('Trip details')}>
      <CargoSections cargo={cargo} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  empty: { marginHorizontal: 16, fontSize: 17 },
});
