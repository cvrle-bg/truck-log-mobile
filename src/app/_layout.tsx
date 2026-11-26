import { QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, SplashScreen, Stack, ThemeProvider } from 'expo-router';
import { useEffect, useState } from 'react';

import { api, loadSavedScenario, mock } from '@/api';
import { ApiProvider } from '@/api/ApiContext';
import { useMe } from '@/api/queries';
import { appQueryClient, useRefetchOnAppFocus } from '@/api/queryClient';
import { loadLanguageChoice, resolveLocale } from '@/i18n/languagePreference';
import { setLocale } from '@/i18n/t';
import { useScheme } from '@/ui/theme';
import { ToastHost } from '@/ui/toast';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** In mock mode, the scenario picked in Settings → Demo survives a restart. */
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

/** Logged in → the tabs (and the crossings modal); logged out → only the login screen. */
export function RootNavigator() {
  const { data: me, isPending } = useMe();

  useEffect(() => {
    if (!isPending) {
      SplashScreen.hide();
    }
  }, [isPending]);

  if (isPending) {
    return null;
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
