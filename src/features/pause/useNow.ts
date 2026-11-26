import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

const REFRESH_MS = 30_000;

/**
 * The current time, refreshed every 30 s and whenever the app comes back to the foreground (timers stop in the
 * background), so elapsed durations stay current without a fast timer.
 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), REFRESH_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setNow(Date.now());
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return now;
}
