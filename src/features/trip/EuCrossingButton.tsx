import { useRef } from 'react';

import { queryKeys, useApiMutation } from '@/api/queries';
import type { CrossingDirection } from '@/api/types';
import { haptic } from '@/device/haptics';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';

interface EuCrossingButtonProps {
  /** The driver is in the EU now: „Exited the EU” is offered only when the server also allows it. */
  inEu: boolean;
  /** The server allows entering now: offer „Entered the EU”. */
  canEnterEu: boolean;
  /** The server allows exiting now: offer „Exited the EU”. No allowed direction: nothing is shown. */
  canExitEu: boolean;
}

/** One tap records the border crossing at the current time; the server then flips the Schengen counter. */
export function EuCrossingButton({ inEu, canEnterEu, canExitEu }: EuCrossingButtonProps) {
  const t = useT();
  const recording = useRef(false);
  const record = useApiMutation((direction: CrossingDirection, api) => api.recordBorderCrossing(direction), {
    invalidate: [queryKeys.cabin, queryKeys.schengen],
    area: 'crossing.border',
    success: (_result, direction) => (direction === 'enter' ? t('Entered the EU.') : t('Exited the EU.')),
  });

  /** Two taps in one frame record one crossing (the server would refuse the second with an error). */
  function press(direction: CrossingDirection): void {
    if (recording.current) {
      return;
    }
    recording.current = true;
    haptic('success');
    record.mutate(direction, { onSettled: () => (recording.current = false) });
  }

  const direction: CrossingDirection | null = inEu ? (canExitEu ? 'exit' : null) : canEnterEu ? 'enter' : null;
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
      onPress={() => press(direction)}
    />
  );
}
