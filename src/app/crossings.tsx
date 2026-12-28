import { Stack, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native';

import { queryKeys, useApiMutation, useSchengen } from '@/api/queries';
import type { EuStay, Schengen, SchengenLevel, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { QueryError, QueryLoading } from '@/features/more/QueryMessage';
import { StayForm } from '@/features/stays/StayForm';
import { StayRow } from '@/features/stays/StayRow';
import { stayLabel } from '@/features/stays/rules';
import { stayErrorText } from '@/features/stays/stayErrors';
import { calendarDay } from '@/format/time';
import { useT } from '@/i18n/useT';
import { CloseButton } from '@/ui/CloseButton';
import { useColors } from '@/ui/theme';
import { ToastHost } from '@/ui/toast';

const LEVEL_TEXT: Record<SchengenLevel, string> = {
  clear: 'Plenty of days left',
  watch: 'Keep an eye on it',
  tight: 'Running low',
  over: 'Over the limit',
};

function UsageCard({ schengen }: { schengen: Schengen }) {
  const t = useT();
  const colors = useColors();
  const alarming = schengen.level === 'tight' || schengen.level === 'over';
  return (
    <View testID="usage-card" style={[styles.card, { backgroundColor: colors.card }]}>
      <Text style={[styles.caption, { color: colors.secondaryText }]}>{t('Days in the EU')}</Text>
      <Text testID="usage-days" style={[styles.days, { color: alarming ? colors.danger : colors.text }]}>
        {`${schengen.days_used}/${schengen.limit_days}`}
      </Text>
      <Text testID="usage-level" style={[styles.level, { color: alarming ? colors.danger : colors.text }]}>
        {t(LEVEL_TEXT[schengen.level])}
      </Text>
      <Text testID="usage-left" style={[styles.detail, { color: colors.secondaryText }]}>
        {t(':used of :limit days used, :left left.', { used: schengen.days_used, limit: schengen.limit_days, left: schengen.days_remaining })}
      </Text>
      <Text testID="usage-window" style={[styles.detail, { color: colors.secondaryText }]}>
        {t('Counting window: :from – :to', { from: calendarDay(schengen.window_start, t.locale), to: calendarDay(schengen.window_end, t.locale) })}
      </Text>
    </View>
  );
}

/**
 * Modal opened from the Schengen badge: the 90/180 counter, the stay form (add a stay, the exit of the open one,
 * or change a stay) and the stays, newest first, with the pencil and the trash where the server allows them.
 */
export default function CrossingsScreen() {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const { data: schengen, error, isPending, refetch } = useSchengen();
  const [editing, setEditing] = useState<EuStay | null>(null);
  /** From the trash tap until the removal settles (or the confirm is cancelled): another tap does nothing. */
  const removal = useRef<'idle' | 'asking' | 'sending'>('idle');
  /** The last refused removal, until the next removal or the next stay the form sends. */
  const [removeError, setRemoveError] = useState<unknown>(null);

  // The modal shows these errors inline (a toast would sit under the sheet on iOS).
  const remove = useApiMutation<Ulid, void>((ulid, api) => api.removeStay(ulid), {
    invalidate: [queryKeys.schengen, queryKeys.cabin],
    success: 'Stay removed.',
    toastError: false,
    onError: setRemoveError,
    area: 'stay.remove',
  });

  // Stable functions, not the mutation object (new on every render): the rows and the form keep theirs.
  const { mutate: removeStay, isPending: removing } = remove;
  const currentYear = schengen?.window_end.slice(0, 4) ?? '';
  const stopEditing = () => setEditing(null);
  const clearRemoveError = () => setRemoveError(null);

  function idle(): void {
    removal.current = 'idle';
  }

  function pressRemove(stay: EuStay): void {
    if (removal.current !== 'idle' || !schengen) {
      return;
    }
    removal.current = 'asking';
    Alert.alert(
      t('Remove the whole stay :stay?', { stay: stayLabel(stay, currentYear, t('still in the EU')) }),
      undefined,
      [
        { text: t('Cancel'), style: 'cancel', onPress: idle },
        {
          text: t('Remove'),
          style: 'destructive',
          onPress: () => {
            if (removal.current !== 'asking') {
              return;
            }
            removal.current = 'sending';
            setRemoveError(null);
            haptic('warning');
            setEditing((shown) => (shown?.ulid === stay.ulid ? null : shown));
            removeStay(stay.ulid, { onSettled: idle });
          },
        },
      ],
      { onDismiss: () => removal.current === 'asking' && idle() },
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: t('EU crossings'),
          headerRight: () => <CloseButton testID="close-crossings" onPress={() => router.back()} />,
        }}
      />
      <FlatList
        style={{ backgroundColor: colors.groupedBackground }}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        data={schengen?.stays ?? []}
        keyExtractor={(stay) => stay.ulid}
        ListHeaderComponent={
          schengen ? (
            <View style={styles.header}>
              <UsageCard schengen={schengen} />
              {/* A server before TL-015 sends no stays: the counter still shows, without the form. */}
              {schengen.stays ? <StayForm schengen={schengen} editing={editing} onDone={stopEditing} onSend={clearRemoveError} /> : null}
              {removeError ? (
                <Text testID="stays-error" style={[styles.error, { color: colors.danger }]}>
                  {stayErrorText(removeError, t).text}
                </Text>
              ) : null}
              <Text accessibilityRole="header" style={[styles.caption, styles.sectionCaption, { color: colors.secondaryText }]}>
                {t('Stays')}
              </Text>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => (
          <StayRow stay={item} currentYear={currentYear} busy={removing} onEdit={setEditing} onRemove={pressRemove} />
        )}
        ListEmptyComponent={
          schengen ? (
            <Text testID="stays-empty" style={[styles.empty, { color: colors.secondaryText }]}>
              {t('No stays yet.')}
            </Text>
          ) : isPending ? (
            <QueryLoading testID="crossings-loading" />
          ) : (
            <View testID="crossings-load-error" style={styles.header}>
              <QueryError error={error} onRetry={() => void refetch()} />
            </View>
          )
        }
      />
      <ToastHost />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: 16, paddingBottom: 32 },
  header: { gap: 16, marginBottom: 8 },
  card: { marginHorizontal: 16, borderRadius: 16, padding: 16, gap: 4 },
  caption: { fontSize: 13 },
  sectionCaption: { marginHorizontal: 32 },
  days: { fontSize: 44, fontWeight: '700', fontVariant: ['tabular-nums'] },
  level: { fontSize: 20, fontWeight: '600' },
  detail: { fontSize: 15 },
  error: { marginHorizontal: 16, fontSize: 15 },
  empty: { marginHorizontal: 32, fontSize: 15 },
});
