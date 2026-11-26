import { useSyncExternalStore } from 'react';

import { getLocale, subscribeLocale, t, type T } from './t';

/** Re-renders the component when the locale changes; returns `t`. */
export function useT(): T {
  useSyncExternalStore(subscribeLocale, getLocale);
  return t;
}
