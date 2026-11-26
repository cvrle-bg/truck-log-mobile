import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { dayAndTime } from '@/format/time';
import { useT } from '@/i18n/useT';
import { useColors } from '@/ui/theme';

interface DateTimeFieldProps {
  /** Already translated. */
  label: string;
  value: Date | null;
  onChange: (value: Date) => void;
  /** Comfort only (nothing is in the future): the server checks the time again. */
  maximumDate: Date;
  testID: string;
}

/**
 * A date-and-time field using the system picker. iOS: tapping the row sets „now” and opens a wheel picker below it;
 * Android has no combined picker, so the system date dialog is followed by the system time dialog.
 */
export function DateTimeField({ label, value, onChange, maximumDate, testID }: DateTimeFieldProps) {
  const t = useT();
  const colors = useColors();
  const [open, setOpen] = useState(false);

  function press(): void {
    const start = value ?? new Date();
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: start,
        mode: 'date',
        maximumDate,
        onValueChange: (_event, picked) => {
          DateTimePickerAndroid.open({ value: picked, mode: 'time', is24Hour: true, onValueChange: (_timeEvent, withTime) => onChange(withTime) });
        },
      });
      return;
    }
    if (!value) {
      onChange(start);
    }
    setOpen((current) => !current);
  }

  return (
    <View>
      <Pressable
        testID={testID}
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        <Text style={[styles.label, { color: colors.secondaryText }]}>{label}</Text>
        <Text style={[styles.value, { color: colors.text }]}>{value ? dayAndTime(value.toISOString(), null, t.locale) : t('Not set')}</Text>
      </Pressable>
      {open && Platform.OS === 'ios' ? (
        <DateTimePicker
          testID={`${testID}-picker`}
          value={value ?? new Date()}
          mode="datetime"
          display="spinner"
          maximumDate={maximumDate}
          onValueChange={(_event, picked) => onChange(picked)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  label: { fontSize: 15, flexShrink: 1 },
  value: { fontSize: 17, fontVariant: ['tabular-nums'] },
});
