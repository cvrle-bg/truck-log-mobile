import { errorText } from '@/api/errors';
import { useCompany } from '@/api/queries';
import { callNumber } from '@/device/links';
import { EmptyMessage, QueryError, QueryLoading } from '@/features/more/QueryMessage';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { toast } from '@/ui/toast';

/** The carrier the driver works for: name, phone (tap to call) and address — or that there is none. */
export default function CompanyScreen() {
  const t = useT();
  const { data: company, error, isPending, isError, refetch } = useCompany();

  /** Opens the dialer; a phone that cannot dial (a tablet) gets the error toast, as in the cabin. */
  function call(phone: string): void {
    callNumber(phone).catch((e: unknown) => toast(errorText(e, t, 'company.call'), 'error'));
  }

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
          <ListRow testID="company-phone" chevron={false} icon="phone" title={t('Phone')} value={company.phone} onPress={() => call(company.phone)} />
          <ListRow title={t('Address')} value={`${company.address}, ${company.city}, ${company.country}`} />
        </ListSection>
      )}
    </Screen>
  );
}
