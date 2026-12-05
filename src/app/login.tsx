import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useApi } from '@/api/ApiContext';
import { ApiError, errorText } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { queryKeys } from '@/api/queries';
import type { Driver, TwoFactorAnswer } from '@/api/types';
import { TWO_FACTOR_CHALLENGE_TTL_MS, TwoFactorStep } from '@/features/auth/TwoFactorStep';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { PlatformIcon } from '@/ui/PlatformIcon';
import { useColors, useScheme } from '@/ui/theme';

/** The web's Toura logo (mark + name), 156×48; the dark one has a white name. @2x / @3x are picked per screen. */
const LOGO = {
  light: require('../../assets/images/toura-logo.png'),
  dark: require('../../assets/images/toura-logo-dark.png'),
};

/**
 * Email + password login. On success the profile goes into the `['me']` query; the root layout's protected
 * routes then leave this screen for the tabs.
 */
export default function LoginScreen() {
  const api = useApi();
  const queryClient = useQueryClient();
  const t = useT();
  const colors = useColors();
  const scheme = useScheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // Only here: never in a route param, never logged, and gone with „Back”.
  const [challenge, setChallenge] = useState<string | null>(null);
  // When the challenge arrived (never logged): a refused answer past its lifetime means the request expired.
  const [challengeAt, setChallengeAt] = useState<number | null>(null);
  const [codeRequestExpired, setCodeRequestExpired] = useState(false);
  const passwordInput = useRef<TextInputInstance>(null);

  const signIn = (driver: Driver) => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.me[0] });
    queryClient.setQueryData(queryKeys.me, driver);
  };

  const login = useMutation({
    meta: { area: 'auth.login' },
    mutationFn: () => api.login(email.trim(), password),
    onSuccess: (result) => {
      if (result.kind === 'two_factor') {
        setChallenge(result.challenge);
        setChallengeAt(Date.now());
        setCodeRequestExpired(false);
        return;
      }
      signIn(result.driver);
    },
  });

  const twoFactor = useMutation({
    meta: { area: 'auth.two_factor' },
    mutationFn: (variables: { challenge: string; answer: TwoFactorAnswer }) => api.loginTwoFactor(variables.challenge, variables.answer),
    onSuccess: signIn,
    onError: (error) => {
      // The server refuses an expired challenge with the same code as a wrong one; only the clock tells them apart.
      setCodeRequestExpired(
        error instanceof ApiError && error.code === 'auth.two_factor_invalid'
          && challengeAt !== null && Date.now() - challengeAt >= TWO_FACTOR_CHALLENGE_TTL_MS,
      );
    },
  });

  const backToPassword = () => {
    setChallenge(null);
    setChallengeAt(null);
    setCodeRequestExpired(false);
    setPassword('');
    setShowPassword(false);
    login.reset();
    twoFactor.reset();
  };

  const canSubmit = email.trim() !== '' && password !== '' && !login.isPending;
  const submit = () => {
    if (canSubmit) {
      login.mutate();
    }
  };
  const inputStyle = [styles.input, { color: colors.text, backgroundColor: colors.card, borderColor: colors.border }];

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.groupedBackground }]}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Image source={LOGO[scheme]} accessible accessibilityRole="image" accessibilityLabel="Toura" style={styles.logo} />

          {challenge === null ? (
            <>
              <View style={styles.heading}>
                <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
                  {t('Log in to your account')}
                </Text>
                <Text style={[styles.subtitle, { color: colors.secondaryText }]}>{t('Enter your email and password below to log in')}</Text>
              </View>

              <View style={styles.field}>
                <Text nativeID="email-label" style={[styles.label, { color: colors.text }]}>
                  {t('Email address')}
                </Text>
                <TextInput
                  testID="login-email"
                  accessibilityLabelledBy="email-label"
                  accessibilityLabel={t('Email address')}
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="username"
                  keyboardType="email-address"
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => passwordInput.current?.focus()}
                  style={inputStyle}
                />
              </View>

              <View style={styles.field}>
                <Text nativeID="password-label" style={[styles.label, { color: colors.text }]}>
                  {t('Password')}
                </Text>
                <View style={[inputStyle, styles.passwordBox]}>
                  <TextInput
                    ref={passwordInput}
                    testID="login-password"
                    accessibilityLabelledBy="password-label"
                    accessibilityLabel={t('Password')}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!showPassword}
                    autoComplete="current-password"
                    textContentType="password"
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="go"
                    onSubmitEditing={submit}
                    style={[styles.passwordInput, { color: colors.text }]}
                  />
                  <Pressable
                    testID="login-password-toggle"
                    onPress={() => setShowPassword((shown) => !shown)}
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? t('Hide password') : t('Show password')}
                    style={styles.eye}
                  >
                    <PlatformIcon name={showPassword ? 'eyeOff' : 'eye'} size={22} color={colors.secondaryText} />
                  </Pressable>
                </View>
              </View>

              {login.isError ? (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.error, { color: colors.danger }]}>
                  {errorText(login.error, t)}
                </Text>
              ) : null}

              <View style={styles.button}>
                <BigButton testID="login-submit" label={t('Log in')} onPress={submit} disabled={!canSubmit} loading={login.isPending} />
              </View>

              {api instanceof MockApi ? (
                <Text style={[styles.hint, { color: colors.secondaryText }]}>{t('Test mode — any email and password')}</Text>
              ) : null}
            </>
          ) : (
            <TwoFactorStep
              onSubmit={(answer) => twoFactor.mutate({ challenge, answer })}
              onBack={backToPassword}
              pending={twoFactor.isPending}
              error={twoFactor.error}
              expired={codeRequestExpired}
            />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingVertical: 32, gap: 20 },
  logo: { width: 156, height: 48, alignSelf: 'center', marginBottom: 8 },
  heading: { marginHorizontal: 24, gap: 6 },
  title: { fontSize: 28, fontWeight: '700' },
  subtitle: { fontSize: 16 },
  field: { marginHorizontal: 24, gap: 6 },
  label: { fontSize: 15, fontWeight: '500' },
  input: { minHeight: 52, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 14, fontSize: 17 },
  /** The password field's border holds the input and the eye; the eye's 44×44 area sits inside it, on the right. */
  passwordBox: { flexDirection: 'row', alignItems: 'center', paddingRight: 4 },
  passwordInput: { flex: 1, alignSelf: 'stretch', fontSize: 17 },
  eye: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  error: { marginHorizontal: 24, fontSize: 15 },
  button: { marginTop: 4, marginHorizontal: 8 },
  hint: { marginHorizontal: 24, fontSize: 14, textAlign: 'center' },
});
