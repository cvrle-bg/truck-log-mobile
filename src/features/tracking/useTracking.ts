import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { useApi } from '@/api/ApiContext';
import { useCabin, usePauseKinds } from '@/api/queries';
import type { Cabin, Ulid } from '@/api/types';
import { zoneCentre } from '@/device/location';
import { log } from '@/log/logger';

import { standingStatusUlid, syncTracking, targetFromCabin, watchAttributes } from './controller';
import { flushOutbox } from './outbox';
import type { TrackingTarget } from './rules';
import {
  loadFencePoint,
  loadPausePoint,
  loadPendingFence,
  onPointsChange,
  saveFencePoint,
  savePendingFence,
  type SavedFencePoint,
  type SavedPausePoint,
} from './store';

interface Points { fence: SavedFencePoint | null; pause: SavedPausePoint | null }

let retrying: Promise<void> | null = null;

/** What the pending zone centre needs from the cabin: the current standing status and the active trip's statuses not reached yet. */
interface FenceView { standing: Ulid | null; unreached: Ulid[] }

function fenceViewOf(cabin: Cabin): FenceView {
  return {
    standing: standingStatusUlid(cabin),
    unreached: cabin.active?.statuses.filter((status) => status.reached_at === null).map((status) => status.ulid) ?? [],
  };
}

/**
 * One try at a time: the status waiting for a zone centre gets one when it is still `standing` (the saved point
 * then starts its zone through the points listener). A status not reached yet in this cabin (one from before the
 * refetch after marking it) keeps waiting, untouched; a status that is past (or not in the active trip) stops waiting.
 */
function retryPendingFence(view: FenceView): Promise<void> {
  retrying ??= (async () => {
    const pending = await loadPendingFence();
    if (pending === null || view.unreached.includes(pending)) {
      return;
    }
    if (pending !== view.standing) {
      await savePendingFence(null);
      return;
    }
    const centre = await zoneCentre(null);
    if (centre && (await loadPendingFence()) === pending) {
      await saveFencePoint(pending, centre);
    }
  })().finally(() => {
    retrying = null;
  });
  return retrying;
}

/**
 * The saved points, read on mount and again whenever one is saved; `undefined` until first read. `'cleared'` once the
 * store was cleared under this hook: the session is over (only that clears it) and the hook is about to unmount, so
 * nothing is read or watched again until it mounts anew.
 */
function useSavedPoints(): Points | 'cleared' | undefined {
  const [points, setPoints] = useState<Points | 'cleared'>();
  useEffect(() => {
    let active = true;
    let cleared = false;
    const reload = (storeCleared = false) => {
      if (storeCleared) {
        cleared = true;
        setPoints('cleared');
        return;
      }
      void Promise.all([loadFencePoint(), loadPausePoint()]).then(([fence, pause]) => {
        if (active && !cleared) setPoints({ fence, pause });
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
  const api = useApi();
  const { data: cabin } = useCabin();
  const { data: kinds } = usePauseKinds(cabin?.active?.ulid ?? null);
  const points = useSavedPoints();

  const pauseOpen = cabin?.active?.open_pause != null;
  const ready = cabin !== undefined && points !== undefined && points !== 'cleared' && (!pauseOpen || kinds !== undefined);
  const target = ready ? targetFromCabin(cabin, kinds, points.fence, points.pause) : undefined;
  // The target as a key (its regions follow from it): the effect runs only when what is watched changes, not on
  // every cabin refetch.
  const key = target === undefined ? null : JSON.stringify(target);

  // Why that is (or is not) watched, logged whenever it changes: e.g. a pause whose kind has no movement alerts.
  const why = ready ? JSON.stringify(watchAttributes(cabin, kinds, points.fence, points.pause)) : null;
  useEffect(() => {
    if (why !== null) {
      log.info({ source: 'os', area: 'tracking.watch', message: 'what the cabin asks to watch', attributes: JSON.parse(why) as Record<string, string | boolean> });
    }
  }, [why]);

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

  // A standing status marked without a good zone centre: read one again at start, whenever the cabin shows another
  // status reached and whenever the app comes back to the front, while it is still the current standing status (a
  // status that moved on stops waiting).
  const fenceView = cabin === undefined ? null : JSON.stringify(fenceViewOf(cabin));
  useEffect(() => {
    if (fenceView === null) {
      return;
    }
    const retry = () => void retryPendingFence(JSON.parse(fenceView) as FenceView);
    retry();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') retry();
    });
    return () => subscription.remove();
  }, [fenceView]);

  // What the outbox kept (no signal earlier) is sent when the app starts and whenever it comes back to the front.
  useEffect(() => {
    void flushOutbox(api);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flushOutbox(api);
    });
    return () => subscription.remove();
  }, [api]);
}
