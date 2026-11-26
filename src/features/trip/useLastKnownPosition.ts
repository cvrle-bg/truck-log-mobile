import { useQuery } from '@tanstack/react-query';

import { getLastKnownCoords } from '@/device/location';

export const lastKnownPositionKey = ['lastKnownPosition'] as const;

/** The phone's last known fix for showing air distances — read without prompting, refreshed after a status reading. */
export function useLastKnownPosition() {
  return useQuery({ queryKey: lastKnownPositionKey, queryFn: getLastKnownCoords, staleTime: 60_000 });
}
