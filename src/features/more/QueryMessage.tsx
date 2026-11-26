import { ActivityIndicator, StyleSheet, Text } from 'react-native';

import { errorText } from '@/api/errors';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { useColors } from '@/ui/theme';

/** The loading spinner of a screen that has no data yet. */
export function QueryLoading({ testID }: { testID: string }) {
  return <ActivityIndicator testID={testID} />;
}

/** The translated server error of a screen that could not load, with a retry. */
export function QueryError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useT();
  const colors = useColors();
  return (
    <>
      <Text style={[styles.message, { color: colors.secondaryText }]}>{errorText(error, t)}</Text>
      <BigButton tone="neutral" label={t('Try again')} onPress={onRetry} />
    </>
  );
}

/** A plain line of text (an empty state). */
export function EmptyMessage({ text, testID }: { text: string; testID?: string }) {
  const colors = useColors();
  return (
    <Text testID={testID} style={[styles.message, { color: colors.secondaryText }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  message: { marginHorizontal: 16, fontSize: 17 },
});
