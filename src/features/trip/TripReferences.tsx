import { StyleSheet, Text } from 'react-native';

import type { Trip } from '@/api/types';
import { useColors } from '@/ui/theme';
import { clientReference } from './tripReference';

/** Under the trip name, as on the web: the order number in bold when the trip has one, our TR number smaller beneath. */
export function TripReferences({ trip }: { trip: Pick<Trip, 'reference' | 'client_reference'> }) {
  const colors = useColors();
  const order = clientReference(trip);
  return (
    <>
      {order ? (
        <Text testID="trip-client-reference" style={[styles.order, { color: colors.text }]}>
          {order}
        </Text>
      ) : null}
      <Text style={[styles.reference, { color: colors.secondaryText }]}>{trip.reference}</Text>
    </>
  );
}

const styles = StyleSheet.create({
  order: { fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  reference: { fontSize: 15, fontVariant: ['tabular-nums'] },
});
