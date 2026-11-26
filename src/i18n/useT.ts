import { useSyncExternalStore } from 'react';

import { getLocale, subscribeLocale, translatorFor, type T } from './t';

/**
 * The translator for the current language; the component re-renders when the language changes, and gets a
 * different `t` then (so compiled memoization does not keep the old language's text).
 */
export function useT(): T {
  return translatorFor(useSyncExternalStore(subscribeLocale, getLocale));
}
