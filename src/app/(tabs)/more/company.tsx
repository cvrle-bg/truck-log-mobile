import { callNumber } from '@/device/links';
import { useCompany } from '@/api/queries';
import { EmptyMessage, QueryError, QueryLoading } from '@/features/more/QueryMessage';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';

/** The carrier the driver works for: name, phone (tap to call) and address — or that there is none. */
export default function CompanyScreen() {
  const t = useT();
  const { data: company, error, isPending, isError, refetch } = useCompany();

  return (
    <Screen title={t('Company')}>
      {isPending ? (
        <QueryLoading testID="company-loading" />
      ) : isError ? (
        <QueryError error={error} onRetry={() => void refetch()} />
      ) : company === null ? (
        <EmptyMessage testID="company-empty" text={t('You are not in a company.')} />
      ) : (
        <ListSection>
          <ListRow title={t('Name')} value={company.name} />
          <ListRow testID="company-phone" icon="phone" title={t('Phone')} value={company.phone} onPress={() => void callNumber(company.phone)} />
          <ListRow title={t('Address')} value={`${company.address}, ${company.city}, ${company.country}`} />
        </ListSection>
      )}
    </Screen>
  );
}
