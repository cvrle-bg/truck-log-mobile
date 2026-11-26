import { ActivityIndicator, Platform, Pressable, StyleSheet, Text } from 'react-native';

import type { IconName } from './icons';
import { PlatformIcon } from './PlatformIcon';
import { useColors } from './theme';

export type ButtonTone = 'primary' | 'success' | 'danger' | 'neutral';

interface BigButtonProps {
  /** Already translated. */
  label: string;
  onPress: () => void;
  /** Color only for meaning: `success` complete, `danger` decline; `primary` the main action; `neutral` outlined. */
  tone?: ButtonTone;
  icon?: IconName;
  disabled?: boolean;
  /** Shows a spinner and blocks presses (e.g. while the mutation is pending). */
  loading?: boolean;
  testID?: string;
}

/** A full-width, tall (60pt) button for the cab — easy to hit with gloves. */
export function BigButton({ label, onPress, tone = 'primary', icon, disabled = false, loading = false, testID }: BigButtonProps) {
  const colors = useColors();
  const filled = tone !== 'neutral';
  const background = tone === 'success' ? colors.success : tone === 'danger' ? colors.danger : tone === 'primary' ? colors.tint : 'transparent';
  const foreground = filled ? colors.onTint : colors.text;
  const blocked = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={blocked}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: blocked, busy: loading }}
      android_ripple={{ color: colors.separator }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, borderColor: filled ? background : colors.border },
        blocked && styles.blocked,
        pressed && Platform.OS === 'ios' && styles.pressed,
      ]}
    >
      {loading ? <ActivityIndicator color={foreground} /> : icon ? <PlatformIcon name={icon} color={foreground} /> : null}
      <Text style={[styles.label, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 60,
    marginHorizontal: 16,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: Platform.OS === 'ios' ? 14 : 30,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    overflow: 'hidden',
  },
  blocked: { opacity: 0.45 },
  pressed: { opacity: 0.75 },
  label: { fontSize: 18, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
});
