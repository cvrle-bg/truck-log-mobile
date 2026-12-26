import { StyleSheet, View } from 'react-native';

import { queryKeys, useApiMutation, useCabin, useCompany, useRequests } from '@/api/queries';
import type { CompanyRequest, Ulid } from '@/api/types';
import { EmptyMessage, QueryError, QueryLoading } from '@/features/more/QueryMessage';
import { referenceLabel } from '@/features/trip/tripReference';
import { dayAndTime } from '@/format/time';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { confirm } from '@/ui/confirm';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';

/** Joining or leaving a company changes what every tab shows. */
const AFFECTED = [queryKeys.company, queryKeys.vehicles, queryKeys.requests, queryKeys.cabin, queryKeys.planned, queryKeys.notifications];

/** Companies asking the driver to join (accept / decline, each behind a confirm) and, when in one, Leave company. */
export default function RequestsScreen() {
  const t = useT();
  const { data: requests, error, isPending, refetch } = useRequests();
  const { data: company } = useCompany();
  const { data: cabin } = useCabin();

  const accept = useApiMutation((ulid: Ulid, api) => api.acceptRequest(ulid), { invalidate: AFFECTED, success: 'Request accepted.', area: 'company.request_accept' });
  const decline = useApiMutation((ulid: Ulid, api) => api.declineRequest(ulid), { invalidate: AFFECTED, success: 'Request declined.', area: 'company.request_decline' });
  const leave = useApiMutation((_: void, api) => api.leaveCompany(), { invalidate: AFFECTED, success: 'You have left the company.', area: 'company.leave' });
  const busy = accept.isPending || decline.isPending || leave.isPending;

  function askAccept(request: CompanyRequest): void {
    confirm({
      title: t('Join :company as a driver?', { company: request.company.name }),
      confirmLabel: t('Accept'),
      cancelLabel: t('Cancel'),
      onConfirm: () => accept.mutate(request.ulid),
    });
  }

  function askDecline(request: CompanyRequest): void {
    confirm({
      title: t('Decline request'),
      message: t('Decline this request? The company would have to send a new one.'),
      confirmLabel: t('Decline'),
      cancelLabel: t('Cancel'),
      destructive: true,
      onConfirm: () => decline.mutate(request.ulid),
    });
  }

  function askLeave(): void {
    const message = t('Leave :company? You will be unassigned from your vehicle.', { company: company?.name ?? '' });
    const onTheRoad = cabin?.active
      ? t('You have a trip on the road (:reference). Tell the company before you leave: the trip stays with you until they hand it to another driver.', { reference: referenceLabel(cabin.active) })
      : null;
    confirm({
      title: t('Leave company'),
      message: onTheRoad ? `${message}\n\n${onTheRoad}` : message,
      confirmLabel: t('Leave company'),
      cancelLabel: t('Cancel'),
      destructive: true,
      onConfirm: () => leave.mutate(),
    });
  }

  return (
    <Screen title={t('My requests')}>
      {company ? (
        <ListSection footer={t('You currently drive for :company.', { company: company.name })}>
          <ListRow testID="leave-company" chevron={false} title={t('Leave company')} tone="danger" disabled={busy} onPress={askLeave} />
        </ListSection>
      ) : null}
      {isPending ? (
        <QueryLoading testID="requests-loading" />
      ) : !requests ? (
        <QueryError error={error} onRetry={() => void refetch()} />
      ) : requests.length === 0 ? (
        <EmptyMessage testID="requests-empty" text={t('No incoming requests.')} />
      ) : (
        requests.map((request) => (
          <View key={request.ulid} testID={`request-${request.ulid}`} style={styles.request}>
            <ListSection>
              <ListRow title={request.company.name} subtitle={`${request.company.city}, ${request.company.country}`} value={dayAndTime(request.requested_at, null, t.locale)} />
            </ListSection>
            <BigButton testID={`accept-${request.ulid}`} label={t('Accept')} disabled={busy} onPress={() => askAccept(request)} />
            <BigButton testID={`decline-${request.ulid}`} label={t('Decline')} tone="danger" disabled={busy} onPress={() => askDecline(request)} />
          </View>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  request: { gap: 10 },
});
