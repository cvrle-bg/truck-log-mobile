import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { errorText } from '@/api/errors';
import { isUlid } from '@/api/ids';
import { queryKeys, useApiMutation, useTrip } from '@/api/queries';
import { haptic } from '@/device/haptics';
import { referenceLabel } from '@/features/trip/tripReference';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { CloseButton } from '@/ui/CloseButton';
import { useColors } from '@/ui/theme';

/** Comfort only: the server checks the reason's length again and answers with its own error. */
const COMFORT_MIN_LENGTH = 3;

/** Form sheet: the reason for declining a planned trip. Send stays disabled until a few characters are typed. */
export default function RejectTripSheet() {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const { trip: param } = useLocalSearchParams<{ trip: string }>();
  const ulid = isUlid(param) ? param : '';
  const { data: trip } = useTrip(ulid);
  /** Send needs a loaded trip that still waits for the driver's answer (as on the detail screen). */
  const awaitingAnswer = trip !== undefined && trip.accepted_at === null && !trip.is_active && trip.completed_at === null;
  const [reason, setReason] = useState('');
  const sending = useRef(false);

  /** Success handler of Send: the trip left the list, so close the sheet and its detail screen. */
  function onDeclined(): void {
    router.dismissTo('/planned');
  }

  const reject = useApiMutation((text: string, api) => api.rejectTrip(ulid, text), {
    invalidate: [queryKeys.cabin, queryKeys.planned, queryKeys.trip(ulid)],
    success: 'Trip declined. The owner has been told.',
    onSuccess: onDeclined,
    area: 'planned.reject',
    toastError: false,
  });

  function send(): void {
    if (sending.current || !awaitingAnswer) {
      return;
    }
    sending.current = true;
    haptic('warning');
    reject.mutate(reason.trim(), { onSettled: () => (sending.current = false) });
  }

  return (
    <View style={styles.sheet}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          {t('Decline this trip?')}
        </Text>
        <CloseButton testID="close-reject" onPress={() => router.back()} />
      </View>
      {trip ? <Text style={[styles.subtitle, { color: colors.secondaryText }]}>{`${referenceLabel(trip)} · ${trip.name}`}</Text> : null}
      <Text style={[styles.hint, { color: colors.secondaryText }]}>{t('The owner will be told and the trip goes back to them. This cannot be undone.')}</Text>
      <TextInput
        testID="reject-reason"
        value={reason}
        onChangeText={setReason}
        multiline
        autoFocus
        maxLength={500}
        accessibilityLabel={t('Reason')}
        placeholder={t('Reason')}
        placeholderTextColor={colors.secondaryText}
        style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
      />
      {reject.error ? (
        <Text testID="reject-error" style={[styles.error, { color: colors.danger }]}>
          {errorText(reject.error, t)}
        </Text>
      ) : null}
      <BigButton testID="send-reject" tone="danger" label={t('Send')} disabled={!awaitingAnswer || reason.trim().length < COMFORT_MIN_LENGTH} loading={reject.isPending} onPress={send} />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: 12, paddingTop: 16, paddingBottom: 24 },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
  title: { flex: 1, marginHorizontal: 16, fontSize: 22, fontWeight: '700' },
  subtitle: { marginHorizontal: 16, fontSize: 15, fontVariant: ['tabular-nums'] },
  hint: { marginHorizontal: 16, fontSize: 15 },
  input: { marginHorizontal: 16, minHeight: 88, borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 17, textAlignVertical: 'top' },
  error: { marginHorizontal: 16, fontSize: 15 },
});
