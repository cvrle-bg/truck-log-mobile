import { useRouter } from 'expo-router';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { queryKeys, useApiMutation, useNotifications } from '@/api/queries';
import type { AppNotification, Ulid } from '@/api/types';
import { EmptyMessage, QueryError, QueryLoading } from '@/features/more/QueryMessage';
import { notificationHref } from '@/features/more/notificationHref';
import { dayAndTime } from '@/format/time';
import { useT } from '@/i18n/useT';
import { Screen } from '@/ui/Screen';
import { useRefreshControl } from '@/ui/useRefreshControl';
import { useColors } from '@/ui/theme';

/** Server messages, newest first; unread ones are bold with a dot. Tapping marks one read and opens what it is about. */
export default function NotificationsScreen() {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const { data: notifications, error, isPending, refetch } = useNotifications();
  const markRead = useApiMutation((ulid: Ulid, api) => api.markNotificationRead(ulid), { invalidate: [queryKeys.notifications], area: 'notifications.read' });
  const refreshControl = useRefreshControl();

  function open(notification: AppNotification): void {
    if (notification.read_at === null) {
      markRead.mutate(notification.ulid);
    }
    const href = notificationHref(notification.target);
    if (href) {
      router.navigate(href);
    }
  }

  if (isPending || !notifications) {
    return (
      <Screen title={t('Notifications')}>
        {isPending ? <QueryLoading testID="notifications-loading" /> : <QueryError error={error} onRetry={() => void refetch()} />}
      </Screen>
    );
  }

  const newestFirst = [...notifications].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <Screen title={t('Notifications')} scroll={false}>
      <FlatList
        data={newestFirst}
        keyExtractor={(notification) => notification.ulid}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        refreshControl={refreshControl}
        ListEmptyComponent={<EmptyMessage testID="notifications-empty" text={t('No notifications.')} />}
        renderItem={({ item }) => {
          const unread = item.read_at === null;
          return (
            <Pressable
              testID={`notification-${item.ulid}`}
              accessibilityRole="button"
              accessibilityState={{ selected: unread }}
              onPress={() => open(item)}
              style={[styles.row, { backgroundColor: colors.card }]}
            >
              <View testID={unread ? `unread-${item.ulid}` : undefined} style={[styles.dot, unread && { backgroundColor: colors.tint }]} />
              <View style={styles.texts}>
                <Text style={[styles.title, { color: colors.text, fontWeight: unread ? '700' : '400' }]}>{item.title}</Text>
                <Text style={[styles.body, { color: colors.secondaryText }]}>{item.body}</Text>
                <Text style={[styles.time, { color: colors.secondaryText }]}>{dayAndTime(item.created_at, null, t.locale)}</Text>
              </View>
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 10 },
  row: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 12, alignItems: 'flex-start' },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 7 },
  texts: { flex: 1, gap: 3 },
  title: { fontSize: 17 },
  body: { fontSize: 15 },
  time: { fontSize: 13 },
});
