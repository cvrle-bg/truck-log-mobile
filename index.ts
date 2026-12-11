/**
 * The app's entry (package.json `main`). Logging starts first, then the background tasks are defined: Android may
 * start the JS with no screen (a location or zone event after the process was killed), and then no route module, the
 * root layout included, is ever loaded. Expo Router's entry is imported last, as its custom entry pattern requires.
 */
import './src/log/boot';
import './src/features/tracking/task';

import 'expo-router/entry';
