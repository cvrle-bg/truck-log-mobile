import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { ApiError, errorText } from '@/api/errors';
import { useCabin, useCmrFile } from '@/api/queries';
import { canShowCmr, CmrViewer } from '@/features/cmr/CmrViewer';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { CloseButton } from '@/ui/CloseButton';
import { useColors } from '@/ui/theme';

/** The active trip's CMR, shown inside the app (a modal): no share, no save, no „open in browser”. */
export default function CmrScreen() {
  const t = useT();
  const colors = useColors();
  const router = useRouter();
  const cabin = useCabin();
  const tripUlid = cabin.data?.active?.ulid ?? '';
  const cmr = useCmrFile(tripUlid);
  /** The Android pdf.js page said it could not show the file. */
  const [viewerFailed, setViewerFailed] = useState(false);

  /** The trip is gone from the cabin (completed meanwhile): the CMR cannot be fetched, which is „not found”. */
  const error = cabin.error ?? cmr.error ?? (cabin.data && !cabin.data.active ? new ApiError('not_found') : null);

  /** A file in hand that could not be shown asks for the cabin again (it may carry newer pdf.js pins) and reopens the viewer. */
  function retry(): void {
    setViewerFailed(false);
    void (tripUlid === '' || cmr.data ? cabin.refetch() : cmr.refetch());
  }

  function body() {
    if (cabin.data && cmr.data && !viewerFailed && canShowCmr(cmr.data, cabin.data.pdfjs)) {
      return <CmrViewer file={cmr.data} pdfjs={cabin.data.pdfjs} onFail={() => setViewerFailed(true)} />;
    }
    if (error || cmr.data) {
      // Unknown error (e.g. an answer that is not a file) or a file this phone cannot show: say the CMR cannot be opened.
      const unreadable = cmr.data !== undefined || (error instanceof ApiError && error.code === 'unknown');
      return (
        <View style={styles.message}>
          {error ? <Text testID="cmr-error" style={[styles.text, { color: colors.text }]}>{errorText(error, t, 'cmr.view')}</Text> : null}
          {unreadable ? <Text style={[styles.text, { color: colors.secondaryText }]}>{t('The CMR could not be opened.')}</Text> : null}
          <BigButton tone="neutral" label={t('Try again')} onPress={retry} />
        </View>
      );
    }
    return <ActivityIndicator testID="cmr-loading" style={styles.loading} />;
  }

  return (
    <>
      <Stack.Screen options={{ title: t('CMR'), headerLargeTitleEnabled: false, headerRight: () => <CloseButton testID="close-cmr" onPress={() => router.back()} /> }} />
      <View style={[styles.fill, { backgroundColor: colors.groupedBackground }]}>{body()}</View>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
  message: { gap: 12, paddingVertical: 24 },
  text: { marginHorizontal: 16, fontSize: 17 },
});
