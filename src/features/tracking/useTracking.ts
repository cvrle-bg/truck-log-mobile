import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { useCabin, usePauseKinds } from '@/api/queries';

import { syncTracking, targetFromCabin } from './controller';
import type { TrackingTarget } from './rules';
import { loadFencePoint, loadPausePoint, onPointsChange, type SavedFencePoint, type SavedPausePoint } from './store';

interface Points { fence: SavedFencePoint | null; pause: SavedPausePoint | null }

/** The saved points, read on mount and again whenever one is saved; `undefined` until first read. */
function useSavedPoints(): Points | undefined {
  const [points, setPoints] = useState<Points>();
  useEffect(() => {
    let active = true;
    const reload = () => {
      void Promise.all([loadFencePoint(), loadPausePoint()]).then(([fence, pause]) => {
        if (active) setPoints({ fence, pause });
      });
    };
    reload();
    const stop = onPointsChange(reload);
    return () => {
      active = false;
      stop();
    };
  }, []);
  return points;
}

/**
 * Keeps the system's watching in line with the cabin (mounted while logged in): a pause with movement alerts and a
 * standing status are watched, anything else is not. It waits until the cabin, the saved points and — with a pause
 * open — the pause kinds are known, so a half-loaded screen never stops tracking that should run.
 */
export function useTracking(): void {
  const { data: cabin } = useCabin();
  const { data: kinds } = usePauseKinds(cabin?.active?.ulid ?? null);
  const points = useSavedPoints();

  const pauseOpen = cabin?.active?.open_pause != null;
  const ready = cabin !== undefined && points !== undefined && (!pauseOpen || kinds !== undefined);
  const target = ready ? targetFromCabin(cabin, kinds, points.fence, points.pause) : undefined;
  // The target as a key (its regions follow from it): the effect runs only when what is watched changes, not on
  // every cabin refetch.
  const key = target === undefined ? null : JSON.stringify(target);

  useEffect(() => {
    if (key === null) {
      return;
    }
    const sync = () => void syncTracking(JSON.parse(key) as TrackingTarget | null);
    sync();
    // Back in the app: sync again, so what the background could not do (start location updates) is done now.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => subscription.remove();
  }, [key]);
}
