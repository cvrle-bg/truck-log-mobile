import { queryKeys, useApiMutation } from '@/api/queries';
import type { CrossingDirection } from '@/api/types';
import { haptic } from '@/device/haptics';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';

interface EuCrossingButtonProps {
  /** The driver is in the EU now: offer „Exited the EU”. */
  inEu: boolean;
  /** The server allows entering now: offer „Entered the EU”. Neither flag: nothing is shown. */
  canEnterEu: boolean;
}

/** One tap records the border crossing at the current time; the server then flips the Schengen counter. */
export function EuCrossingButton({ inEu, canEnterEu }: EuCrossingButtonProps) {
  const t = useT();
  const record = useApiMutation((direction: CrossingDirection, api) => api.recordBorderCrossing(direction), {
    invalidate: [queryKeys.cabin, queryKeys.schengen],
    success: (_result, direction) => (direction === 'enter' ? t('Entered the EU') : t('Exited the EU')),
  });

  const direction: CrossingDirection | null = inEu ? 'exit' : canEnterEu ? 'enter' : null;
  if (direction === null) {
    return null;
  }
  return (
    <BigButton
      testID="eu-crossing"
      tone="neutral"
      icon="eu"
      label={direction === 'exit' ? t('Exited the EU') : t('Entered the EU')}
      loading={record.isPending}
      onPress={() => {
        haptic('success');
        record.mutate(direction);
      }}
    />
  );
}
