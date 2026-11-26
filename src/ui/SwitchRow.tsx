import { StyleSheet, Switch, Text, View } from 'react-native';

import { useColors } from './theme';

interface SwitchRowProps {
  /** Already translated. */
  title: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  testID?: string;
}

/** A row of a `ListSection` with a system switch on the right. */
export function SwitchRow({ title, value, onValueChange, disabled = false, testID }: SwitchRowProps) {
  const colors = useColors();
  return (
    <View style={styles.row}>
      <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
      <Switch testID={testID} accessibilityLabel={title} value={value} onValueChange={onValueChange} disabled={disabled} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  title: { flex: 1, fontSize: 17 },
});
