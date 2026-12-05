import { useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { Image, Platform, ScrollView, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';

import type { CmrFile, Pdfjs } from '@/api/types';

import { pageMessage, pdfjsOrigin, pdfjsPage } from './pdfjsPage';

const PDF_PREFIX = 'data:application/pdf;base64,';

/** The part of the WebView's ref the Android viewer uses. */
interface WebViewHandle { postMessage: (data: string) => void }
const WebViewWithRef = WebView as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

/**
 * Whether this phone can show the file: images everywhere, a PDF on iPhone, and a PDF on Android when the cabin's
 * pdf.js pins are usable (`https:` URLs and base64 hashes).
 */
export function canShowCmr(file: CmrFile, pdfjs: Pdfjs): boolean {
  if (file.mime !== 'application/pdf' || Platform.OS === 'ios') {
    return true;
  }
  return pdfjsOrigin(pdfjs) !== null;
}

/**
 * The CMR file, shown in the screen only: nothing is saved, shared or opened elsewhere. An image zooms by pinch
 * (iOS `ScrollView` zoom). A PDF on iPhone opens in a WebView that runs no script and loads nothing but its own
 * `data:` URL; on Android in the server's pdf.js page (see `pdfjsPage`). `onFail` is called when the Android page
 * cannot show the file; a file this phone cannot show renders nothing.
 */
export function CmrViewer({ file, pdfjs, onFail }: { file: CmrFile; pdfjs: Pdfjs; onFail: () => void }) {
  const [size, setSize] = useState({ width: 0, height: 0 });

  if (!canShowCmr(file, pdfjs)) {
    return null;
  }

  if (file.mime === 'application/pdf') {
    if (Platform.OS !== 'ios') {
      return <PdfjsViewer base64={file.base64} pdfjs={pdfjs} onFail={onFail} />;
    }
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

/**
 * Android: the pdf.js page at the module's https origin (a secure context, so the page can hash the worker). The page
 * may load nothing else as a document; the file goes in only by `postMessage` once the page has loaded, never in the
 * HTML or a URL. The page answers `ready` or `error`; anything else is ignored and nothing from it is shown or logged.
 */
function PdfjsViewer({ base64, pdfjs, onFail }: { base64: string; pdfjs: Pdfjs; onFail: () => void }) {
  const webview = useRef<WebViewHandle>(null);
  const page = useMemo(() => ({ html: pdfjsPage(pdfjs), baseUrl: pdfjsOrigin(pdfjs) ?? '' }), [pdfjs]);
  const origin = page.baseUrl;

  return (
    <WebViewWithRef
      ref={webview}
      source={page}
      originWhitelist={[origin]}
      javaScriptEnabled
      onShouldStartLoadWithRequest={(request) => request.url === origin || request.url === `${origin}/`}
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      incognito
      cacheEnabled={false}
      onLoadEnd={(event) => {
        // A failed load ends here too (its event has a `code`): the file goes only to the page that loaded.
        if (!('code' in event.nativeEvent)) {
          webview.current?.postMessage(base64);
        }
      }}
      onMessage={(event) => {
        if (pageMessage(event.nativeEvent.data) === 'error') {
          onFail();
        }
      }}
      onError={onFail}
      onRenderProcessGone={onFail}
      style={styles.fill}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  zoomContent: { flexGrow: 1 },
});
