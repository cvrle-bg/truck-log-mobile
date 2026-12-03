import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { errorText } from '@/api/errors';
import { queryKeys, useApiMutation, useSchengen } from '@/api/queries';
import type { CrossingDirection, NewCrossing } from '@/api/types';
import { haptic } from '@/device/haptics';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { CloseButton } from '@/ui/CloseButton';
import { PlatformIcon } from '@/ui/PlatformIcon';
import { useColors } from '@/ui/theme';

import { DateTimeField } from './DateTimeField';

type Option = 'stay' | CrossingDirection;

/** Form sheet: add a crossing the driver forgot to record — a whole stay (in and out) or a single entry / exit. */
export function AddCrossingSheet() {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const { data: schengen } = useSchengen();
  const [chosen, setChosen] = useState<Option | null>(null);
  const [at, setAt] = useState<Date | null>(null);
  const [exitAt, setExitAt] = useState<Date | null>(null);
  const sending = useRef(false);

  const options = schengen?.add_options ?? [];
  const option: Option | null = chosen && options.includes(chosen) ? chosen : (options[0] ?? null);
  const isStay = option === 'stay';

  const add = useApiMutation((input: NewCrossing, api) => api.addCrossing(input), {
    invalidate: [queryKeys.schengen, queryKeys.cabin],
    success: 'Crossing added.',
    onSuccess: () => router.back(),
    area: 'crossing.add',
    toastError: false,
  });

  function label(value: Option): string {
    return value === 'stay' ? t('Whole stay') : value === 'enter' ? t('Entered') : t('Exited');
  }

  function payload(): NewCrossing | null {
    if (!option || !at) {
      return null;
    }
    if (option === 'stay') {
      return exitAt ? { kind: 'stay', entered_at: at.toISOString(), exited_at: exitAt.toISOString() } : null;
    }
    return { kind: 'single', direction: option, at: at.toISOString() };
  }

  const input = payload();
  const now = new Date();

  function send(): void {
    if (sending.current || !input) {
      return;
    }
    sending.current = true;
    haptic('warning');
    add.mutate(input, { onSettled: () => (sending.current = false) });
  }

  return (
    <View style={styles.sheet}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          {t('Add a crossing')}
        </Text>
        <CloseButton testID="close-add-crossing" onPress={() => router.back()} />
      </View>
      <Text style={[styles.hint, { color: colors.secondaryText }]}>{t('Add a crossing you forgot to record. Ask your carrier to correct a mistake.')}</Text>
      <View style={styles.block}>
        <Text style={[styles.caption, { color: colors.secondaryText }]}>{t('Direction')}</Text>
        {options.map((value) => (
          <Pressable
            key={value}
            testID={`option-${value}`}
            onPress={() => setChosen(value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: value === option }}
            style={[styles.option, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Text style={[styles.optionText, { color: colors.text }]}>{label(value)}</Text>
            {value === option ? <PlatformIcon name="check" size={20} color={colors.text} /> : null}
          </Pressable>
        ))}
      </View>
      {option ? (
        <View style={styles.block}>
          <DateTimeField
            testID="crossing-at"
            label={isStay ? t('Entered (your time)') : t('When (your time)')}
            value={at}
            onChange={setAt}
            maximumDate={now}
          />
          {isStay ? <DateTimeField testID="crossing-exit-at" label={t('Exited (your time)')} value={exitAt} onChange={setExitAt} maximumDate={now} /> : null}
        </View>
      ) : null}
      {add.error ? (
        <Text testID="add-crossing-error" style={[styles.error, { color: colors.danger }]}>
          {errorText(add.error, t)}
        </Text>
      ) : null}
      <BigButton testID="send-crossing" label={t('Send')} disabled={!input} loading={add.isPending} onPress={send} />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: 12, paddingTop: 16, paddingBottom: 24, paddingHorizontal: 0 },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
  title: { flex: 1, marginHorizontal: 16, fontSize: 22, fontWeight: '700' },
  hint: { marginHorizontal: 16, fontSize: 15 },
  block: { marginHorizontal: 16, gap: 8 },
  caption: { fontSize: 13 },
  option: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  optionText: { fontSize: 17 },
  error: { marginHorizontal: 16, fontSize: 15 },
});
