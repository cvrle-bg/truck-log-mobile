import { useCabin } from '@/api/queries';
import { useT } from '@/i18n/useT';

export interface TabState {
  /** The app's name, „Toura”: the same in every language, with or without a trip on the road. */
  tripLabel: string;
  plannedLabel: string;
  /** Count of trips awaiting the driver's answer, as badge text; `null` hides the badge. */
  plannedBadge: string | null;
  pauseLabel: string;
  moreLabel: string;
}

/** Labels and badge of the bottom tabs, from the server's cabin summary. */
export function useTabState(): TabState {
  const t = useT();
  const { data: cabin } = useCabin();
  const awaiting = cabin?.awaiting_answer ?? 0;
  return {
    tripLabel: 'Toura',
    plannedLabel: t('Planned trips'),
    plannedBadge: awaiting > 0 ? String(awaiting) : null,
    pauseLabel: t('Pause'),
    moreLabel: t('More'),
  };
}
