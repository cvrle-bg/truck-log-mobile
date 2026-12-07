import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';

import type { CmrFile } from '@/api/types';

import { loadPdfjsFiles } from './pdfjsAssets';
import { pageMessage, pdfjsPage } from './pdfjsPage';

const PDF_PREFIX = 'data:application/pdf;base64,';
/**
 * The Android page's address. Its HTML is loaded with this base URL (react-native-webview's `loadDataWithBaseURL`):
 * no server origin, so relative URLs lead nowhere either, and it is the only address the page may be at.
 */
const PAGE_URL = 'about:blank';
/**
 * react-native-webview hands a URL outside `originWhitelist` to `Linking.openURL` (the browser, Mail, Phone) without
 * asking `onShouldStartLoadWithRequest`. `*` sends every URL to our exact check instead, which refuses all but the page.
 */
const EVERY_URL_TO_OUR_CHECK = ['*'];
/**
 * How long the Android page may stay silent (not loaded, or no page drawn yet) before the viewer gives up: counted
 * from mount, and again from the load and from each drawn page.
 */
const PAGE_SILENCE_MS = 30_000;
/**
 * Replaces the library's own error view (technical English: domain, code, description). A failure calls `onFail`
 * at once, which swaps the viewer for the screen's error state with Try again.
 */
const noErrorView = () => <View />;

/** The part of the WebView's ref the Android viewer uses. */
interface WebViewHandle { postMessage: (data: string) => void }
const WebViewWithRef = WebView as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

/**
 * The CMR file, shown in the screen only: nothing is saved, shared or opened elsewhere. An image zooms by pinch
 * (iOS `ScrollView` zoom). A PDF on iPhone opens in a WebView that runs no script and loads nothing but its own
 * `data:` URL; on Android in a page with the pdf.js bundled in the app (see `pdfjsPage`). `onFail` is called when a
 * viewer cannot show the file (a load error, a crashed web process, an image that does not decode, the bundled pdf.js
 * not readable). Every WebView error goes to our own callback, so the library never `console.warn`s the event (its URL
 * is the whole `data:` file on iPhone).
 */
export function CmrViewer({ file, onFail }: { file: CmrFile; onFail: () => void }) {
  const [size, setSize] = useState({ width: 0, height: 0 });

  if (file.mime === 'application/pdf') {
    if (Platform.OS !== 'ios') {
      return <PdfjsViewer base64={file.base64} onFail={onFail} />;
    }
    const uri = `${PDF_PREFIX}${file.base64}`;
    return (
      <WebView
        source={{ uri }}
        originWhitelist={EVERY_URL_TO_OUR_CHECK}
        javaScriptEnabled={false}
        onShouldStartLoadWithRequest={(request) => request.url === uri}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        incognito
        onError={onFail}
        onHttpError={onFail}
        onContentProcessDidTerminate={onFail}
        renderError={noErrorView}
        style={styles.fill}
      />
    );
  }

  function onLayout(event: LayoutChangeEvent): void {
    setSize(event.nativeEvent.layout);
  }

  return (
    <ScrollView style={styles.fill} onLayout={onLayout} maximumZoomScale={4} minimumZoomScale={1} centerContent bouncesZoom contentContainerStyle={styles.zoomContent}>
      <Image testID="cmr-image" source={{ uri: `data:${file.mime};base64,${file.base64}` }} resizeMode="contain" onError={onFail} style={{ width: size.width, height: size.height }} />
    </ScrollView>
  );
}

/**
 * Android: the page with the bundled pdf.js (read from the app bundle on mount; unreadable is a failure). The page may
 * load nothing else as a document; the file goes in only by `postMessage` once the page has loaded, never in the HTML
 * or a URL. The page answers `progress` (a page drawn), `ready` or `error`; anything else is ignored and nothing from
 * it is shown or logged. A spinner covers the page until `ready`; 30 s without a word (counted from mount, from the
 * load and from each drawn page) is a failure.
 */
function PdfjsViewer({ base64, onFail }: { base64: string; onFail: () => void }) {
  const webview = useRef<WebViewHandle>(null);
  const silence = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** `ready` or a failure came: later messages change nothing. */
  const settled = useRef(false);
  const [html, setHtml] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  /** One object per page, so a re-render (the spinner going away) never loads the page again. */
  const source = useMemo(() => (html === null ? null : { html, baseUrl: PAGE_URL }), [html]);

  /**
   * The wait starts on mount, so reading pdf.js or a page load that never ends still fails at 30 s. The page is built
   * once pdf.js is read; a read that fails is a failure at once.
   */
  const startWaiting = useEffectEvent(() => waitForPage());
  const showPage = useEffectEvent((page: string) => {
    if (!settled.current) setHtml(page);
  });
  const failToRead = useEffectEvent(() => {
    if (!settled.current) fail();
  });
  useEffect(() => {
    startWaiting();
    let mounted = true;
    loadPdfjsFiles()
      .then(pdfjsPage)
      .then(
        (page) => {
          if (mounted) showPage(page);
        },
        () => {
          if (mounted) failToRead();
        },
      );
    const timer = silence;
    return () => {
      mounted = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function stopWaiting(): void {
    if (silence.current) {
      clearTimeout(silence.current);
      silence.current = null;
    }
  }

  function fail(): void {
    settled.current = true;
    stopWaiting();
    onFail();
  }

  function waitForPage(): void {
    stopWaiting();
    silence.current = setTimeout(fail, PAGE_SILENCE_MS);
  }

  function onPageMessage(data: string): void {
    const message = pageMessage(data);
    if (settled.current || message === null) {
      return;
    }
    if (message === 'progress') {
      waitForPage();
    } else if (message === 'ready') {
      settled.current = true;
      stopWaiting();
      setReady(true);
    } else {
      fail();
    }
  }

  return (
    <View style={styles.fill}>
      {source === null ? null : (
        <WebViewWithRef
          ref={webview}
          source={source}
          originWhitelist={EVERY_URL_TO_OUR_CHECK}
          javaScriptEnabled
          onShouldStartLoadWithRequest={(request) => request.url === PAGE_URL}
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          incognito
          cacheEnabled={false}
          onLoadEnd={(event) => {
            // A failed load ends here too (its event has a `code`): the file goes only to the page that loaded.
            if (!('code' in event.nativeEvent) && !settled.current) {
              webview.current?.postMessage(base64);
              waitForPage();
            }
          }}
          onMessage={(event) => onPageMessage(event.nativeEvent.data)}
          onError={fail}
          onHttpError={fail}
          onRenderProcessGone={fail}
          renderError={noErrorView}
          style={styles.fill}
        />
      )}
      {ready ? null : <ActivityIndicator testID="cmr-pdf-loading" style={StyleSheet.absoluteFill} pointerEvents="none" />}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  zoomContent: { flexGrow: 1 },
});
