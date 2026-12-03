import { StyleSheet, Text, View } from 'react-native';

import type { TripStatus, Ulid } from '@/api/types';
import { happenedAt } from '@/format/time';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { useColors } from '@/ui/theme';

interface StatusTimelineProps {
  statuses: TripStatus[];
  /** The status the driver marks next, as the server computed it; `null` when all are done. */
  nextStatusUlid: Ulid | null;
  onAdvance: () => void;
  /** The advance call is running: the next-status button is blocked. */
  advancing: boolean;
}

/** Statuses in order: reached ones ticked with local time and place, the next one as a big button, the rest dimmed. */
export function StatusTimeline({ statuses, nextStatusUlid, onAdvance, advancing }: StatusTimelineProps) {
  const t = useT();
  const colors = useColors();
  const reached = statuses.filter((status) => status.reached_at !== null);
  const next = statuses.find((status) => status.reached_at === null && status.ulid === nextStatusUlid);
  const later = statuses.filter((status) => status.reached_at === null && status.ulid !== nextStatusUlid);

  return (
    <View style={styles.timeline}>
      {reached.length > 0 ? (
        <ListSection>
          {reached.map((status) => (
            <ListRow
              key={status.ulid}
              testID={`status-reached-${status.ulid}`}
              icon="check"
              iconColor={colors.success}
              title={t(status.name)}
              subtitle={[happenedAt(status.reached_at ?? '', status.reached_timezone, t.locale), status.place_name].filter(Boolean).join(' · ')}
            />
          ))}
        </ListSection>
      ) : null}
      {next ? (
        <View style={styles.next}>
          <Text style={[styles.caption, { color: colors.secondaryText }]}>{t('Next status')}</Text>
          <BigButton testID="next-status" label={t(next.name)} onPress={onAdvance} loading={advancing} />
        </View>
      ) : null}
      {later.length > 0 ? (
        <ListSection>
          {later.map((status) => (
            <ListRow key={status.ulid} testID={`status-later-${status.ulid}`} title={t(status.name)} disabled />
          ))}
        </ListSection>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  timeline: { gap: 16 },
  next: { gap: 6 },
  caption: { marginHorizontal: 32, fontSize: 13, textTransform: 'uppercase' },
});
