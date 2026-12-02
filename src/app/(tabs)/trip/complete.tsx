import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text } from 'react-native';

import { errorText } from '@/api/errors';
import { queryKeys, useApiMutation, useCabin } from '@/api/queries';
import type { LocalFile, Trip } from '@/api/types';
import { haptic } from '@/device/haptics';
import { openLink } from '@/device/links';
import { cancelPauseReminder } from '@/device/notifications';
import { pickCmr } from '@/features/trip/CmrPicker';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';
import { toast } from '@/ui/toast';

/** Completing the active trip: attach the signed CMR (required or optional, as the server says), then confirm. */
export default function CompleteTripScreen() {
  const t = useT();
  const colors = useColors();
  const { data: cabin } = useCabin();
  const trip = cabin?.active ?? null;

  if (!trip) {
    return (
      <Screen title={t('Complete trip')} refreshable={false}>
        <Text style={[styles.empty, { color: colors.secondaryText }]}>{t('No trips to drive.')}</Text>
      </Screen>
    );
  }
  return <CompleteForm trip={trip} />;
}

function CompleteForm({ trip }: { trip: Trip }) {
  const t = useT();
  const router = useRouter();
  const [cmr, setCmr] = useState<LocalFile | null>(null);
  const missingCmr = trip.cmr_required_to_complete && cmr === null;

  /** Success handler of „Complete trip”. */
  function onTripCompleted(): void {
    void cancelPauseReminder();
    if (router.canGoBack()) {
      router.back();
    }
  }

  const complete = useApiMutation((file: LocalFile | null, api) => api.completeTrip(trip.ulid, file), {
    // The other trips' start blocks change once this one is done, so all cached trips refresh.
    invalidate: [queryKeys.cabin, queryKeys.planned, queryKeys.trips],
    success: 'Trip completed.',
    onSuccess: onTripCompleted,
    area: 'trip.complete',
  });

  async function chooseCmr(): Promise<void> {
    try {
      const file = await pickCmr();
      if (file) {
        setCmr(file);
      }
    } catch (e) {
      toast(errorText(e, t, 'cmr.pick'), 'error');
    }
  }

  /** Opens the uploaded CMR (an https link from the server); anything else, or a failure, is the error toast. */
  async function openCmr(url: string | null): Promise<void> {
    try {
      await openLink(url ?? '');
    } catch (e) {
      toast(errorText(e, t, 'cmr.open'), 'error');
    }
  }

  function confirm(): void {
    haptic('select');
    Alert.alert(t('Complete trip'), t('Mark :reference (:route) as completed?', { reference: trip.reference, route: trip.name }), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Complete'), onPress: () => complete.mutate(cmr) },
    ]);
  }

  return (
    <Screen title={t('Complete trip')} refreshable={false}>
      <ListSection
        header={t('CMR')}
        footer={t(trip.cmr_required_to_complete ? 'Attach the signed CMR to complete the trip. JPG, JPEG or PDF, up to 10 MB.' : 'Optional — you can upload it after completing. JPG, JPEG or PDF, up to 10 MB.')}
      >
        {trip.cmr ? <ListRow testID="cmr-uploaded" chevron={false} icon="doc" title={t('CMR uploaded.')} subtitle={trip.cmr.file_name} onPress={() => void openCmr(trip.cmr?.url ?? null)} /> : null}
        <ListRow testID="pick-cmr" icon="camera" title={t('CMR')} value={cmr?.name ?? t('Not attached')} onPress={() => void chooseCmr()} />
      </ListSection>
      <BigButton testID="confirm-complete" tone="success" icon="check" label={t('Complete')} disabled={missingCmr} loading={complete.isPending} onPress={confirm} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  empty: { marginHorizontal: 16, fontSize: 17 },
});
