import { useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { WebView } from 'react-native-webview';

import type { CmrFile, Pdfjs } from '@/api/types';

const PDF_PREFIX = 'data:application/pdf;base64,';

/** Whether this phone can show the file: images everywhere, a PDF on iPhone (Android's pdf.js viewer comes later). */
export function canShowCmr(file: CmrFile): boolean {
  return file.mime !== 'application/pdf' || Platform.OS === 'ios';
}

/**
 * The CMR file, shown in the screen only: nothing is saved, shared or opened elsewhere. An image zooms by pinch
 * (iOS `ScrollView` zoom); a PDF opens in a WebView that runs no script and loads nothing but its own `data:` URL.
 * `pdfjs` is for the Android PDF viewer (not built yet); a file this phone cannot show renders nothing.
 */
export function CmrViewer({ file }: { file: CmrFile; pdfjs: Pdfjs }) {
  const [size, setSize] = useState({ width: 0, height: 0 });

  if (!canShowCmr(file)) {
    return null;
  }

  if (file.mime === 'application/pdf') {
    const uri = `${PDF_PREFIX}${file.base64}`;
    return (
      <WebView
        source={{ uri }}
        originWhitelist={['data:*']}
        javaScriptEnabled={false}
        onShouldStartLoadWithRequest={(request) => request.url.startsWith(PDF_PREFIX)}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        incognito
        style={styles.fill}
      />
    );
  }

  function onLayout(event: LayoutChangeEvent): void {
    setSize(event.nativeEvent.layout);
  }

  return (
    <ScrollView style={styles.fill} onLayout={onLayout} maximumZoomScale={4} minimumZoomScale={1} centerContent bouncesZoom contentContainerStyle={styles.zoomContent}>
      <Image testID="cmr-image" source={{ uri: `data:${file.mime};base64,${file.base64}` }} resizeMode="contain" style={{ width: size.width, height: size.height }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  zoomContent: { flexGrow: 1 },
});
