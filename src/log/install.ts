import { deviceContext } from '@/log/context';
import { consoleSink } from '@/log/consoleSink';
import { addSink, errorFields, log, setContext } from '@/log/logger';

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

function installGlobalHandler(): GlobalHandler | undefined {
  if (typeof ErrorUtils === 'undefined' || typeof ErrorUtils?.setGlobalHandler !== 'function') return undefined;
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
  return previous;
}

/**
 * `HermesInternal` keeps one set of tracker options and has no getter, so React Native's own development tracker
 * (`Libraries/promiseRejectionTrackingOptions`, which shows the LogBox "Uncaught (in promise)") cannot be fetched and
 * is replaced by ours. In development we reproduce what it does: pass the rejection to the global handler that was
 * installed before ours (React Native's `handleException`) as a non-fatal error with the reason as `cause`.
 */
function installRejectionTracker(previousHandler: GlobalHandler | undefined): void {
  // Skipped on runtimes without Hermes' tracker (e.g. JSC, tests): nothing to hook into there.
  if (typeof HermesInternal === 'undefined') return;
  HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, reason) => {
      // `error`, not `cause`: an unhandled rejection of an already logged error is still a (new) fact worth an event.
      log.error({ source: 'app', area: 'app.unhandled_rejection', message: 'unhandled promise rejection', error: errorFields(reason) });
      if (__DEV__) {
        try {
          previousHandler?.(new Error('Uncaught (in promise)', { cause: reason }), false);
        } catch {
          // the development warning must never break the app
        }
      }
    },
  });
}

/** Sets the device context, adds the development sinks and hooks app-level errors. Safe to call more than once. */
export function installLogging(): void {
  if (installed) return;
  installed = true;
  setContext(deviceContext());
  if (__DEV__ && process.env.NODE_ENV !== 'test') addSink(consoleSink);
  installRejectionTracker(installGlobalHandler());
  log.info({
    source: 'app',
    area: 'app.start',
    message: 'app started',
    attributes: { environment: __DEV__ ? 'development' : 'production' },
  });
}
