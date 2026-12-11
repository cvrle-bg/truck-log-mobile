import { deviceContext } from '@/log/context';
import { consoleSink } from '@/log/consoleSink';
import { addSink, errorFields, getContext, log, setContext } from '@/log/logger';
import { sentLevel, sentrySink, startSentry } from '@/log/sentrySink';

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;

/** The part of React Native's `ErrorUtils` global that we use. */
declare const ErrorUtils:
  | { getGlobalHandler?: () => GlobalHandler | undefined; setGlobalHandler?: (handler: GlobalHandler) => void }
  | undefined;

/** The part of Hermes' `HermesInternal` global that we use. */
declare const HermesInternal:
  | {
      enablePromiseRejectionTracker?: (options: {
        allRejections: boolean;
        onUnhandled: (id: number, reason: unknown) => void;
      }) => void;
    }
  | undefined;

let installed = false;

function installGlobalHandler(): void {
  if (typeof ErrorUtils === 'undefined' || typeof ErrorUtils?.setGlobalHandler !== 'function') return;
  const previous = ErrorUtils.getGlobalHandler?.();
  ErrorUtils.setGlobalHandler((error, isFatal) => {
    log.fatal({
      source: 'app',
      area: 'app.unhandled',
      message: 'unhandled JS error',
      cause: error,
      attributes: { is_fatal: isFatal === true },
    });
    // Keeps React Native's own handling (the red box in development).
    previous?.(error, isFatal);
  });
}

/**
 * `HermesInternal` keeps one set of tracker options and has no getter, so React Native's own development tracker is
 * replaced by ours. It is not forwarded to: our console sink already produces the LogBox entry in development.
 */
function installRejectionTracker(): void {
  // Skipped on runtimes without Hermes' tracker (e.g. JSC, tests): nothing to hook into there.
  if (typeof HermesInternal === 'undefined') return;
  HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, reason) => {
      let error: ReturnType<typeof errorFields>;
      try {
        error = errorFields(reason);
      } catch {
        // e.g. `Object.create(null)`, which cannot be turned into a string
        error = { type: typeof reason, message: 'unserializable rejection reason' };
      }
      // `error`, not `cause`: an unhandled rejection of an already logged error is still a (new) fact worth an event.
      log.error({ source: 'app', area: 'app.unhandled_rejection', message: 'unhandled promise rejection', error });
    },
  });
}

/**
 * Sets the device context, adds the sinks (console in development, Sentry in a Release build with a DSN) and hooks
 * app-level errors. Safe to call more than once. Sentry starts before our global handler, so ours runs first and then
 * hands the error to Sentry's, which sends it before React Native takes the app down.
 */
export function installLogging(): void {
  if (installed) return;
  installed = true;
  setContext(deviceContext());
  if (__DEV__ && process.env.NODE_ENV !== 'test') addSink(consoleSink);
  if (!__DEV__ && startSentry(getContext(), process.env.EXPO_PUBLIC_SENTRY_DSN)) {
    addSink(sentrySink(sentLevel(process.env.EXPO_PUBLIC_LOG_LEVEL)));
  }
  installGlobalHandler();
  installRejectionTracker();
  log.info({
    source: 'app',
    area: 'app.start',
    message: 'app started',
    attributes: { environment: __DEV__ ? 'development' : 'production', ...(__DEV__ ? {} : { log_level: sentLevel(process.env.EXPO_PUBLIC_LOG_LEVEL) }) },
  });
}
