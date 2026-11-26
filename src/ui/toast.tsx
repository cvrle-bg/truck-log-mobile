import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, ToastAndroid } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PlatformIcon } from './PlatformIcon';
import { useColors } from './theme';

export type ToastKind = 'success' | 'error';

interface ToastMessage {
  id: number;
  message: string;
  kind: ToastKind;
}

const VISIBLE_MS = 3000;
/** Mounted hosts, oldest first. Only the newest one shows a toast (the modal's, while a modal is open). */
const hosts: Array<(toast: ToastMessage) => void> = [];
let lastId = 0;

/**
 * A short confirmation or error. Android shows the system `ToastAndroid`; iOS has no system toast,
 * so a small banner is drawn at the top by `<ToastHost />` (in the root layout, and in a modal while it is open:
 * the most recently mounted host shows it, so one toast never appears twice).
 */
export function toast(message: string, kind: ToastKind = 'success'): void {
  if (Platform.OS === 'android') {
    ToastAndroid.show(message, ToastAndroid.SHORT);
    return;
  }
  lastId += 1;
  const next = { id: lastId, message, kind };
  hosts.at(-1)?.(next);
  AccessibilityInfo.announceForAccessibility(message);
}

/** The iOS banner for `toast()`; renders nothing on Android. The newest message replaces the previous one. */
export function ToastHost() {
  const [current, setCurrent] = useState<ToastMessage | null>(null);
  const insets = useSafeAreaInsets();
  const colors = useColors();

  useEffect(() => {
    const host = (next: ToastMessage) => setCurrent(next);
    hosts.push(host);
    return () => {
      hosts.splice(hosts.indexOf(host), 1);
    };
  }, []);

  useEffect(() => {
    if (!current) {
      return;
    }
    const timer = setTimeout(() => setCurrent(null), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [current]);

  if (!current) {
    return null;
  }

  const isError = current.kind === 'error';
  return (
    <Pressable
      testID="toast"
      accessibilityRole="alert"
      onPress={() => setCurrent(null)}
      style={[styles.banner, { top: insets.top + 8, backgroundColor: colors.banner, borderColor: isError ? colors.danger : colors.border }]}
    >
      <PlatformIcon name={isError ? 'warning' : 'check'} size={18} color={isError ? colors.danger : colors.success} />
      <Text style={[styles.text, { color: colors.text }]} numberOfLines={3}>
        {current.message}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 1000,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  text: { flex: 1, fontSize: 15 },
});
