import { Pressable, StyleSheet } from 'react-native';

import { useT } from '@/i18n/useT';

import { PlatformIcon } from './PlatformIcon';
import { useColors } from './theme';

interface CloseButtonProps {
  onPress: () => void;
  testID?: string;
}

/** The X in the top-right corner of a modal or sheet: closes it. A 44×44 hit area around a plain `xmark`. */
export function CloseButton({ onPress, testID }: CloseButtonProps) {
  const t = useT();
  const colors = useColors();
  return (
    <Pressable testID={testID} onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('Close')} style={styles.button}>
      <PlatformIcon name="close" size={20} color={colors.secondaryText} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
