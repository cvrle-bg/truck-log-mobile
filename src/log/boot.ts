/**
 * Imported first by the app's entry (`index.ts`): logging, Sentry included, starts before the background tasks are
 * defined, so a headless start (a location or zone event after the process was killed) is logged too.
 */
import { installLogging } from '@/log/install';

installLogging();
