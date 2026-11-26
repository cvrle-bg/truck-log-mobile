import { StyleSheet, Text } from 'react-native';

import { useT } from '@/i18n/useT';
import { Screen } from '@/ui/Screen';
import { useColors } from '@/ui/theme';

/** Placeholder until a later task builds this screen. */
export default function CrossingsScreen() {
  const t = useT();
  const colors = useColors();
  return (
    <Screen title={t('EU crossings')}>
      <Text style={[styles.text, { color: colors.secondaryText }]}>{t('This screen is coming soon.')}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  text: { marginHorizontal: 16, fontSize: 17 },
});
