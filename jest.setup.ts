/**
 * Shared device-module mocks for every test. Each mocked function is a `jest.fn()` with a sensible default;
 * a test overrides it per case, e.g. `jest.mocked(Location.getCurrentPositionAsync).mockRejectedValueOnce(...)`.
 * Before each test, calls are cleared and `jest.spyOn` spies restored (`clearMocks` + `restoreMocks`); the module
 * mocks keep their defaults, so override them with `…Once` variants. Locale (`en`), the remembered language choice,
 * time zone (Europe/Belgrade), device language (en) and the app state (`active`) are reset before each test.
 */
import { CalendarIdentifier, getCalendars, getLocales, Weekday } from 'expo-localization';
import { AppState, Linking } from 'react-native';

import { resetLanguageChoiceMemory } from '@/i18n/languagePreference';
import { setLocale } from '@/i18n/t';

jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));

jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  notificationAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
}));

const mockGranted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };

/** Background location tasks the system runs now (geofencing and location updates): started by name, stopped by name. */
const mockStartedLocationTasks = new Set<string>();

/**
 * As strict as the native module: stopping a task that does not run rejects (Android's TaskNotFoundException), and
 * Android refuses to start the location service while the app is not in the foreground.
 */
jest.mock('expo-location', () => {
  const start = (name: string) => {
    mockStartedLocationTasks.add(name);
    return Promise.resolve();
  };
  const stop = (name: string) => {
    if (!mockStartedLocationTasks.has(name)) {
      return Promise.reject(new Error(`TaskNotFoundException: task '${name}' not found`));
    }
    mockStartedLocationTasks.delete(name);
    return Promise.resolve();
  };
  const startUpdates = (name: string) => {
    const { AppState, Platform } = jest.requireActual<typeof import('react-native')>('react-native');
    if (Platform.OS === 'android' && AppState.currentState !== 'active') {
      return Promise.reject(new Error('ForegroundServiceStartNotAllowedException: the app is in the background'));
    }
    return start(name);
  };
  const started = (name: string) => Promise.resolve(mockStartedLocationTasks.has(name));
  return {
    ...jest.requireActual('expo-location'),
    requestForegroundPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
    getForegroundPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
    getBackgroundPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
    requestBackgroundPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
    getLastKnownPositionAsync: jest.fn(() => Promise.resolve({ coords: { latitude: 44.8125, longitude: 20.4012, accuracy: 20 }, timestamp: Date.now() })),
    getCurrentPositionAsync: jest.fn(() => Promise.resolve({ coords: { latitude: 44.8125, longitude: 20.4012, accuracy: 20 }, timestamp: Date.now() })),
    startGeofencingAsync: jest.fn((name: string) => start(name)),
    stopGeofencingAsync: jest.fn((name: string) => stop(name)),
    hasStartedGeofencingAsync: jest.fn((name: string) => started(name)),
    startLocationUpdatesAsync: jest.fn((name: string) => startUpdates(name)),
    stopLocationUpdatesAsync: jest.fn((name: string) => stop(name)),
    hasStartedLocationUpdatesAsync: jest.fn((name: string) => started(name)),
    GeofencingEventType: { Enter: 1, Exit: 2 },
  };
});

/**
 * No native task manager in Jest: `defineTask` keeps each executor by name, so a test can run it with a fake event:
 * `jest.requireMock<{ executors: Map<string, (body: unknown) => Promise<unknown>> }>('expo-task-manager').executors`.
 */
type MockTaskExecutor = (taskBody: unknown) => Promise<unknown>;

jest.mock('expo-task-manager', () => {
  const executors = new Map<string, MockTaskExecutor>();
  return {
    executors,
    defineTask: jest.fn((name: string, executor: MockTaskExecutor) => void executors.set(name, executor)),
    isTaskDefined: jest.fn((name: string) => executors.has(name)),
  };
});

jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
  requestPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  deleteNotificationChannelAsync: jest.fn(() => Promise.resolve()),
  scheduleNotificationAsync: jest.fn(() => Promise.resolve('notification-id')),
  cancelScheduledNotificationAsync: jest.fn(() => Promise.resolve()),
  cancelAllScheduledNotificationsAsync: jest.fn(() => Promise.resolve()),
  setBadgeCountAsync: jest.fn(() => Promise.resolve(true)),
  getLastNotificationResponseAsync: jest.fn(() => Promise.resolve(null)),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
}));

jest.mock('expo-image-picker', () => ({
  ...jest.requireActual('expo-image-picker'),
  requestCameraPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
  requestMediaLibraryPermissionsAsync: jest.fn(() => Promise.resolve(mockGranted)),
  launchCameraAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })),
  launchImageLibraryAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })),
}));

/** Pretends to shrink: saves a `…-small.jpg` next to the source; `manipulate` and `resize` can be spied on. */
jest.mock('expo-image-manipulator', () => {
  const manipulate = jest.fn((uri: string) => {
    const context: { resize: jest.Mock; renderAsync: jest.Mock } = {
      resize: jest.fn(() => context),
      renderAsync: jest.fn(() => Promise.resolve({ saveAsync: jest.fn(() => Promise.resolve({ uri: uri.replace(/\.[^./]+$/, '-small.jpg'), width: 1600, height: 1200 })) })),
    };
    return context;
  });
  return { ImageManipulator: { manipulate }, SaveFormat: { JPEG: 'jpeg', PNG: 'png' } };
});

jest.mock('expo-document-picker', () => ({
  ...jest.requireActual('expo-document-picker'),
  getDocumentAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })),
}));

/**
 * A file on the phone, as expo-file-system's `File` (no native module in Jest): the uri it was made from, its name and
 * mime from the extension, `bytes()` — the Blob-like part Expo's fetch turns into multipart — and `text()`/`base64()`,
 * which answer `text of <uri>` / `base64 of <uri>` so a test can see which file was read how.
 */
jest.mock('expo-file-system', () => {
  const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' };
  class File {
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get name(): string {
      return this.uri.split('/').pop() ?? '';
    }
    get type(): string {
      return MIME[this.name.split('.').pop()?.toLowerCase() ?? ''] ?? '';
    }
    bytes(): Promise<Uint8Array> {
      return Promise.resolve(new Uint8Array([1, 2, 3]));
    }
    text(): Promise<string> {
      return Promise.resolve(`text of ${this.uri}`);
    }
    base64(): Promise<string> {
      return Promise.resolve(`base64 of ${this.uri}`);
    }
  }
  return { File };
});

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    ...jest.requireActual('expo-secure-store'),
    getItemAsync: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    setItemAsync: jest.fn((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    }),
    deleteItemAsync: jest.fn((key: string) => {
      store.delete(key);
      return Promise.resolve();
    }),
  };
});

/** Renders a plain View carrying the symbol name, so tests can read which glyph a component asked for. */
jest.mock('expo-symbols', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  // Typed loosely on purpose: the View carries the symbol's props (`name`, `tintColor`, `size`) for tests to read.
  const { View } = jest.requireActual<{ View: import('react').ComponentType<Record<string, unknown>> }>('react-native');
  return {
    SymbolView: (props: { name: unknown; tintColor?: unknown; size?: number }) =>
      createElement(View, { testID: 'symbol-view', name: props.name, tintColor: props.tintColor, size: props.size }),
  };
});

/**
 * A plain View carrying the props the CMR viewer locks down (`source`, `originWhitelist`, …), so tests can read them.
 * The ref's methods (`postMessage`) are `jest.fn()`s, also on the View as `methods`.
 */
jest.mock('react-native-webview', () => {
  const { createElement, useImperativeHandle, useMemo } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<{ View: import('react').ComponentType<Record<string, unknown>> }>('react-native');
  return {
    WebView: ({ ref, ...props }: Record<string, unknown> & { ref?: import('react').Ref<unknown> }) => {
      const methods = useMemo(() => ({ postMessage: jest.fn() }), []);
      useImperativeHandle(ref, () => methods, [methods]);
      return createElement(View, { ...props, methods, testID: 'webview' });
    },
  };
});

/** No native Sentry in Jest: every call is a `jest.fn()`, so a test can read what the sink sent. */
jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  setUser: jest.fn(),
  captureException: jest.fn(),
  flush: jest.fn(() => Promise.resolve(true)),
  reactNativeErrorHandlersIntegration: jest.fn((options: unknown) => ({ name: 'ReactNativeErrorHandlers', options })),
  logger: { trace: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), fatal: jest.fn() },
}));

jest.mock('expo-localization', () => ({
  ...jest.requireActual('expo-localization'),
  getCalendars: jest.fn(),
  getLocales: jest.fn(),
}));

beforeEach(() => {
  // The app runs in the foreground (React Native's jest mock leaves `currentState` a bare jest.fn); a test may set 'background'.
  AppState.currentState = 'active';
  mockStartedLocationTasks.clear();
  setLocale('en');
  resetLanguageChoiceMemory();
  jest.mocked(getCalendars).mockImplementation(() => [{ calendar: CalendarIdentifier.GREGORIAN, timeZone: 'Europe/Belgrade', uses24hourClock: true, firstWeekday: Weekday.MONDAY }]);
  jest.mocked(getLocales).mockImplementation(() => [
    { languageTag: 'en-US', languageCode: 'en', regionCode: 'US', textDirection: 'ltr', digitGroupingSeparator: ',', decimalSeparator: '.', measurementSystem: 'metric', currencyCode: 'USD', currencySymbol: '$', langageCurrencyCode: 'USD', langageCurrencySymbol: '$', temperatureUnit: 'celsius' } as unknown as ReturnType<typeof getLocales>[number],
  ]);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(true);
});
