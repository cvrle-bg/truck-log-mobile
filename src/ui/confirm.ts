import { Alert } from 'react-native';

interface ConfirmOptions {
  title: string;
  message?: string;
  /** Label of the confirming button (already translated). */
  confirmLabel: string;
  cancelLabel: string;
  /** Red confirming button on iOS (decline, leave). */
  destructive?: boolean;
  onConfirm: () => void;
}

/** The system confirm: an `Alert` with Cancel and one confirming button. */
export function confirm({ title, message, confirmLabel, cancelLabel, destructive = false, onConfirm }: ConfirmOptions): void {
  Alert.alert(title, message, [
    { text: cancelLabel, style: 'cancel' },
    { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: onConfirm },
  ]);
}
