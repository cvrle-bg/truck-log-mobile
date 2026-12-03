import { QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, SplashScreen, Stack, ThemeProvider, type ErrorBoundaryProps } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, loadSavedScenario, mock } from '@/api';
import { ApiProvider } from '@/api/ApiContext';
import { errorText } from '@/api/errors';
import { useMe } from '@/api/queries';
import { appQueryClient, useRefetchOnAppFocus } from '@/api/queryClient';
import { loadLanguageChoice, resolveLocale } from '@/i18n/languagePreference';
import { setLocale } from '@/i18n/t';
import { useT } from '@/i18n/useT';
import { installLogging } from '@/log/install';
import { log } from '@/log/logger';
import { BigButton } from '@/ui/BigButton';
import { useColors, useScheme } from '@/ui/theme';
import { ToastHost } from '@/ui/toast';

installLogging();

SplashScreen.preventAutoHideAsync().catch((e) => log.debug({ source: 'os', area: 'app.splash', message: 'splash could not be held', cause: e }));

/** In mock mode, the scenario picked in Settings → Test scenario survives a restart. */
function useMockScenarioReady(): boolean {
  const [ready, setReady] = useState(mock === null);
  useEffect(() => {
    const scenarioApi = mock;
    if (!scenarioApi) {
      return;
    }
    let cancelled = false;
    loadSavedScenario().then((id) => {
      if (!cancelled) {
        scenarioApi.reset(id);
        setReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return ready;
}

/** The language picked in Settings (or the phone's, for "System") is applied before anything renders. */
function useLanguageReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadLanguageChoice().then((choice) => {
      if (!cancelled) {
        setLocale(resolveLocale(choice));
        setReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return ready;
}

/** A full-screen error with a retry: the profile could not be loaded, or a screen crashed. */
function FullScreenError({ error, onRetry, testID }: { error: unknown; onRetry: () => void; testID: string }) {
  const t = useT();
  const colors = useColors();
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.groupedBackground }]}>
      <View testID={testID} style={styles.error}>
        <Text style={[styles.message, { color: colors.text }]}>{errorText(error, t)}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={onRetry} />
      </View>
    </SafeAreaView>
  );
}

/** A screen that throws while rendering shows the generic error with a retry instead of a crash. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  // `fatal` is never dropped by the once-per-error rule, so the boundary itself logs once per error across re-renders.
  // It logs before `FullScreenError` renders, which keeps `errorText` silent for this error.
  const reported = useRef<unknown>(undefined);
  if (reported.current !== error) {
    reported.current = error;
    log.fatal({ source: 'ui', area: 'app.render', message: 'screen crashed while rendering', cause: error });
  }
  return <FullScreenError testID="error-boundary" error={error} onRetry={() => void retry()} />;
}

/**
 * Logged in → the tabs (and the crossings modal); logged out → only the login screen. When the profile cannot be
 * loaded (no signal at start), the driver is not sent to login — a stored token may be fine — but gets a retry.
 */
export function RootNavigator() {
  const { data: me, isPending, isError, error, refetch } = useMe();

  useEffect(() => {
    if (!isPending) {
      SplashScreen.hide();
    }
  }, [isPending]);

  if (isPending) {
    return null;
  }
  if (isError && me === undefined) {
    return <FullScreenError testID="me-error" error={error} onRetry={() => void refetch()} />;
  }

  const loggedIn = Boolean(me);
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={loggedIn} redirectTo="/login">
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="crossings" options={{ presentation: 'modal', headerShown: true }} />
        <Stack.Screen name="add-crossing" options={{ presentation: 'formSheet', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true, headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!loggedIn}>
        <Stack.Screen name="login" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const scenarioReady = useMockScenarioReady();
  const languageReady = useLanguageReady();
  const ready = scenarioReady && languageReady;
  const scheme = useScheme();
  useRefetchOnAppFocus();

  if (!ready) {
    return null;
  }

  return (
    <ApiProvider api={api}>
      <QueryClientProvider client={appQueryClient}>
        <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
          <RootNavigator />
          <ToastHost />
        </ThemeProvider>
      </QueryClientProvider>
    </ApiProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  error: { flex: 1, justifyContent: 'center', gap: 16 },
  message: { marginHorizontal: 24, fontSize: 17, textAlign: 'center' },
});
