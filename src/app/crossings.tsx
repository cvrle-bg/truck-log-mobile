import { Stack, useRouter } from 'expo-router';
import { useRef } from 'react';
import { FlatList, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { errorText } from '@/api/errors';
import { queryKeys, useApiMutation, useSchengen } from '@/api/queries';
import type { EuCrossing, Schengen, SchengenLevel, Ulid } from '@/api/types';
import { haptic } from '@/device/haptics';
import { QueryError, QueryLoading } from '@/features/more/QueryMessage';
import { calendarDay, happenedAt } from '@/format/time';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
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

interface CrossingRowProps {
  crossing: EuCrossing;
  onUndo: (ulid: Ulid) => void;
  busy: boolean;
}

function CrossingRow({ crossing, onUndo, busy }: CrossingRowProps) {
  const t = useT();
  const colors = useColors();
  return (
    <View testID={`crossing-${crossing.ulid}`} style={[styles.row, { backgroundColor: colors.card, borderColor: colors.separator }]}>
      <View style={styles.rowTexts}>
        <Text style={[styles.rowTitle, { color: colors.text }]}>{crossing.direction === 'enter' ? t('Entered') : t('Exited')}</Text>
        <Text style={[styles.rowTime, { color: colors.secondaryText }]}>{happenedAt(crossing.occurred_at, crossing.occurred_timezone, t.locale)}</Text>
      </View>
      {crossing.can_undo ? (
        <Pressable
          testID={`undo-${crossing.ulid}`}
          onPress={() => onUndo(crossing.ulid)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('Undo')}
          style={[styles.undo, { borderColor: colors.border, opacity: busy ? 0.4 : 1 }]}
        >
          <Text style={[styles.undoText, { color: colors.text }]}>{t('Undo')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Modal opened from the Schengen badge: the 90/180 counter, the crossings (newest first) and the way to add one. */
export default function CrossingsScreen() {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const { data: schengen, error, isPending, refetch } = useSchengen();
  /** Set from the Undo tap until the undo settles (or the confirm is cancelled): a second tap does nothing. */
  const undoing = useRef(false);

  // The modal shows these errors inline (a toast would sit under the sheet on iOS).
  const undo = useApiMutation((ulid: Ulid, api) => api.undoCrossing(ulid), {
    invalidate: [queryKeys.schengen, queryKeys.cabin],
    success: 'Crossing removed.',
    toastError: false,
    area: 'crossing.undo',
  });

  function confirmUndo(plan: EuCrossing[]): void {
    const entered = plan.find((crossing) => crossing.direction === 'enter');
    const exited = plan.find((crossing) => crossing.direction === 'exit');
    const first = plan[0];
    const message =
      plan.length > 1 && entered && exited
        ? t('This removes the whole stay: entered :entered, exited :exited.', {
            entered: happenedAt(entered.occurred_at, entered.occurred_timezone, t.locale),
            exited: happenedAt(exited.occurred_at, exited.occurred_timezone, t.locale),
          })
        : `${first.direction === 'enter' ? t('Entered') : t('Exited')} · ${happenedAt(first.occurred_at, first.occurred_timezone, t.locale)}`;
    Alert.alert(
      t('Undo this crossing?'),
      message,
      [
        { text: t('Cancel'), style: 'cancel', onPress: release },
        {
          text: t('Undo'),
          style: 'destructive',
          onPress: () => {
            haptic('warning');
            undo.mutate(plan[0].ulid, { onSettled: release });
          },
        },
      ],
      { onDismiss: release },
    );
  }

  function release(): void {
    undoing.current = false;
  }

  /** One Undo at a time: asks the server what the undo removes, then confirms. */
  function pressUndo(ulid: Ulid): void {
    if (undoing.current) {
      return;
    }
    undoing.current = true;
    plan.mutate(ulid, { onError: release });
  }

  const plan = useApiMutation((ulid: Ulid, api) => api.crossingRemovalPlan(ulid), {
    invalidate: [],
    toastError: false,
    area: 'crossing.removal_plan',
    onSuccess: (crossings, ulid) => {
      if (crossings.length > 0) {
        confirmUndo(orderedPlan(crossings, ulid));
      } else {
        release();
      }
    },
  });

  /** The tapped crossing first, so the confirmed undo is called with the crossing the driver pressed. */
  function orderedPlan(crossings: EuCrossing[], ulid: Ulid): EuCrossing[] {
    return [...crossings].sort((a, b) => Number(b.ulid === ulid) - Number(a.ulid === ulid));
  }

  const failure = plan.error ?? undo.error;
  const newestFirst = [...(schengen?.crossings ?? [])].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

  return (
    <>
      <Stack.Screen
        options={{
          title: t('EU crossings'),
          headerRight: () => (
            <Pressable testID="close-crossings" onPress={() => router.back()} hitSlop={8} accessibilityRole="button">
              <Text style={{ color: colors.tint, fontSize: 17 }}>{t('Close')}</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        style={{ backgroundColor: colors.groupedBackground }}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        data={newestFirst}
        keyExtractor={(crossing) => crossing.ulid}
        ListHeaderComponent={
          schengen ? (
            <View style={styles.header}>
              <UsageCard schengen={schengen} />
              <BigButton testID="add-crossing" label={t('Add a crossing')} onPress={() => router.push('/add-crossing')} />
              {failure ? (
                <Text testID="crossings-error" style={[styles.error, { color: colors.danger }]}>
                  {errorText(failure, t)}
                </Text>
              ) : null}
              <Text accessibilityRole="header" style={[styles.caption, styles.sectionCaption, { color: colors.secondaryText }]}>
                {t('Crossings')}
              </Text>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => <CrossingRow crossing={item} busy={plan.isPending || undo.isPending} onUndo={pressUndo} />}
        ListEmptyComponent={
          schengen ? (
            <Text testID="crossings-empty" style={[styles.empty, { color: colors.secondaryText }]}>
              {t('No crossings yet.')}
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
  row: { minHeight: 56, marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  rowTexts: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 17 },
  rowTime: { fontSize: 15, fontVariant: ['tabular-nums'] },
  undo: { minHeight: 44, minWidth: 72, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderRadius: 10 },
  undoText: { fontSize: 17 },
  empty: { marginHorizontal: 32, fontSize: 15 },
});
