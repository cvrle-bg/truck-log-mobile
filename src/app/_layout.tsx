// The background tasks are defined by the app's entry (`index.ts`), not here: a headless start never loads a route.
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, SplashScreen, Stack, ThemeProvider, type ErrorBoundaryProps } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, loadSavedScenario, mock } from '@/api';
import { ApiProvider } from '@/api/ApiContext';
import { ApiError, codeText, ERROR_KEYS, errorText } from '@/api/errors';
import { useMe } from '@/api/queries';
import { appQueryClient, useRefetchOnAppFocus } from '@/api/queryClient';
import { registerSessionClient } from '@/api/session';
import { useTokenRefresh } from '@/api/useTokenRefresh';
import { stopTracking } from '@/features/tracking/controller';
import { useTracking } from '@/features/tracking/useTracking';
import { loadLanguageChoice, resolveLocale } from '@/i18n/languagePreference';
import { setLocale } from '@/i18n/t';
import { useT } from '@/i18n/useT';
import { installLogging } from '@/log/install';
import { log } from '@/log/logger';
import { useAppLogging } from '@/log/useAppLogging';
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

/** A full-screen error with a retry: the profile could not be loaded, or a screen crashed. `text` is already translated. */
function FullScreenError({ text, onRetry, testID }: { text: string; onRetry: () => void; testID: string }) {
  const t = useT();
  const colors = useColors();
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.groupedBackground }]}>
      <View testID={testID} style={styles.error}>
        <Text style={[styles.message, { color: colors.text }]}>{text}</Text>
        <BigButton tone="neutral" label={t('Try again')} onPress={onRetry} />
      </View>
    </SafeAreaView>
  );
}

/** A screen that throws while rendering shows the generic error with a retry instead of a crash. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const t = useT();
  // One `fatal` per error, after the screen is shown (`fatal` is never dropped, so it is logged here and nowhere else).
  useEffect(() => {
    log.fatal({ source: 'ui', area: 'app.render', message: 'screen crashed while rendering', cause: error });
  }, [error]);
  // The text is taken without `errorText`, which would log the same crash a second time as `error`.
  const text = error instanceof ApiError ? codeText(error.code, error.params, t) : t(ERROR_KEYS.unknown);
  return <FullScreenError testID="error-boundary" text={text} onRetry={() => void retry()} />;
}

/** Mounted only while logged in, so the token is refreshed for a signed-in driver and never at the login screen. */
function TokenRefresh(): null {
  useTokenRefresh();
  return null;
}

/** Mounted only while logged in: a pause with movement alerts and a standing status are watched in the background. */
function Tracking(): null {
  useTracking();
  return null;
}

/**
 * Mounted when the root settles on „logged out”: a session can end without a sign-out (the token refused in the
 * background, no token at start), so tracking left running is stopped and its store cleared, once.
 */
function StopTrackingWhenSignedOut(): null {
  useEffect(() => {
    void stopTracking();
  }, []);
  return null;
}

/**
 * Logged in → the tabs (and the crossings modal); logged out → only the login screen. When the profile cannot be
 * loaded (no signal at start), the driver is not sent to login — a stored token may be fine — but gets a retry.
 */
export function RootNavigator() {
  const t = useT();
  const { data: me, isPending, isError, error, refetch } = useMe();
  const queryClient = useQueryClient();

  // A background task that sees the session end signs the driver out here first (see `endSession`).
  useEffect(() => registerSessionClient(queryClient), [queryClient]);

  useEffect(() => {
    if (!isPending) {
      SplashScreen.hide();
    }
  }, [isPending]);

  if (isPending) {
    return null;
  }
  if (isError && me === undefined) {
    return <FullScreenError testID="me-error" text={errorText(error, t)} onRetry={() => void refetch()} />;
  }

  const loggedIn = Boolean(me);
  return (
    <>
      {loggedIn && <TokenRefresh />}
      {loggedIn && <Tracking />}
      {!loggedIn && <StopTrackingWhenSignedOut />}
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
    </>
  );
}

export default function RootLayout() {
  const scenarioReady = useMockScenarioReady();
  const languageReady = useLanguageReady();
  const ready = scenarioReady && languageReady;
  const scheme = useScheme();
  useRefetchOnAppFocus();
  useAppLogging();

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
