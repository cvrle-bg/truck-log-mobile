import { useMyVehicles } from '@/api/queries';
import { QueryError, QueryLoading } from '@/features/more/QueryMessage';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';

/** The truck and the trailer the driver is on right now (name, plate). */
export default function VehiclesScreen() {
  const t = useT();
  const { data: vehicles, error, isPending, refetch } = useMyVehicles();

  return (
    <Screen title={t('Vehicles')}>
      {isPending ? (
        <QueryLoading testID="vehicles-loading" />
      ) : !vehicles ? (
        <QueryError error={error} onRetry={() => void refetch()} />
      ) : (
        <ListSection>
          <ListRow
            testID="vehicle-truck"
            icon="truck"
            title={t('Truck')}
            subtitle={vehicles.truck?.name}
            value={vehicles.truck?.registration_plate ?? t('None')}
          />
          <ListRow
            testID="vehicle-trailer"
            title={t('Trailer')}
            subtitle={vehicles.trailer?.name}
            value={vehicles.trailer?.registration_plate ?? t('None')}
          />
        </ListSection>
      )}
    </Screen>
  );
}
