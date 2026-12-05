import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { errorText } from '@/api/errors';
import type { TwoFactorAnswer } from '@/api/types';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { useColors } from '@/ui/theme';

interface TwoFactorStepProps {
  onSubmit: (answer: TwoFactorAnswer) => void;
  onBack: () => void;
  pending: boolean;
  /** The last failed answer (an ApiError, or anything else the call threw); `null` or `undefined` for none. */
  error: unknown;
  /** That answer was refused after the challenge expired: say so instead of the error's own text. */
  expired: boolean;
}

const CODE_LENGTH = 6;

/** The server forgets a challenge after this; a refused answer later than that means the request expired. */
export const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;

/**
 * Step 2 of the login: the six-digit authenticator code (sent by itself with the sixth digit) or, in the other mode,
 * a recovery code with a Confirm button. The challenge is not here: the login screen holds it.
 */
export function TwoFactorStep({ onSubmit, onBack, pending, error, expired }: TwoFactorStepProps) {
  const t = useT();
  const colors = useColors();
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [code, setCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');

  // A refused answer empties the field, so the driver types a new one.
  const [seenError, setSeenError] = useState(error);
  if (error !== seenError) {
    setSeenError(error);
    if (error) {
      setCode('');
      setRecoveryCode('');
    }
  }

  const changeCode = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH && !pending) {
      onSubmit({ code: digits });
    }
  };
  const canConfirm = !pending && (recoveryMode ? recoveryCode.trim() !== '' : code.length === CODE_LENGTH);
  const confirm = () => {
    if (!canConfirm) {
      return;
    }
    onSubmit(recoveryMode ? { recovery_code: recoveryCode.trim() } : { code });
  };
  const inputStyle = [styles.input, { color: colors.text, backgroundColor: colors.card, borderColor: colors.border }];

  return (
    <>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          {t('Two-factor code')}
        </Text>
        <Text style={[styles.subtitle, { color: colors.secondaryText }]}>{t('Enter the 6-digit code from your authenticator app.')}</Text>
      </View>

      <View style={styles.field}>
        {recoveryMode ? (
          <>
            <Text nativeID="two-factor-recovery-label" style={[styles.label, { color: colors.text }]}>
              {t('Recovery code')}
            </Text>
            <TextInput
              testID="two-factor-recovery"
              accessibilityLabelledBy="two-factor-recovery-label"
              accessibilityLabel={t('Recovery code')}
              value={recoveryCode}
              onChangeText={setRecoveryCode}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              onSubmitEditing={confirm}
              style={inputStyle}
            />
          </>
        ) : (
          <>
            <Text nativeID="two-factor-code-label" style={[styles.label, { color: colors.text }]}>
              {t('Two-factor code')}
            </Text>
            <TextInput
              testID="two-factor-code"
              accessibilityLabelledBy="two-factor-code-label"
              accessibilityLabel={t('Two-factor code')}
              value={code}
              onChangeText={changeCode}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              maxLength={CODE_LENGTH}
              style={inputStyle}
            />
          </>
        )}
      </View>

      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.error, { color: colors.danger }]}>
          {expired ? t('The code request has expired. Go back and enter your password again.') : errorText(error, t)}
        </Text>
      ) : null}

      <View style={styles.button}>
        <BigButton testID="two-factor-confirm" label={t('Confirm')} onPress={confirm} disabled={!canConfirm} loading={pending} />
      </View>

      <Pressable
        onPress={() => {
          setRecoveryMode((on) => !on);
          setCode('');
          setRecoveryCode('');
        }}
        accessibilityRole="button"
        accessibilityLabel={recoveryMode ? t('Use the authenticator code') : t('Use a recovery code')}
        style={styles.textButton}
      >
        <Text style={[styles.textButtonLabel, { color: colors.tint }]}>
          {recoveryMode ? t('Use the authenticator code') : t('Use a recovery code')}
        </Text>
      </Pressable>
      <Pressable testID="two-factor-back" onPress={onBack} accessibilityRole="button" accessibilityLabel={t('Back')} style={styles.textButton}>
        <Text style={[styles.textButtonLabel, { color: colors.tint }]}>{t('Back')}</Text>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  heading: { marginHorizontal: 24, gap: 6 },
  title: { fontSize: 28, fontWeight: '700' },
  subtitle: { fontSize: 16 },
  field: { marginHorizontal: 24, gap: 6 },
  label: { fontSize: 15, fontWeight: '500' },
  input: { minHeight: 52, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 14, fontSize: 17 },
  error: { marginHorizontal: 24, fontSize: 15 },
  button: { marginTop: 4, marginHorizontal: 8 },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginHorizontal: 24 },
  textButtonLabel: { fontSize: 16, fontWeight: '500' },
});
