import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';

import type { CmrFile, Pdfjs } from '@/api/types';

import { pageMessage, pdfjsOrigin, pdfjsPage } from './pdfjsPage';

const PDF_PREFIX = 'data:application/pdf;base64,';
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
 * `data:` URL; on Android in the server's pdf.js page (see `pdfjsPage`). `onFail` is called when a viewer cannot
 * show the file (a load error, a crashed web process, an image that does not decode); a file this phone cannot show
 * renders nothing. Every WebView error goes to our own callback, so the library never `console.warn`s the event
 * (its URL is the whole `data:` file on iPhone).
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
 * Android: the pdf.js page at the module's https origin (a secure context, so the page can hash the worker). The page
 * may load nothing else as a document; the file goes in only by `postMessage` once the page has loaded, never in the
 * HTML or a URL. The page answers `progress` (a page drawn), `ready` or `error`; anything else is ignored and nothing
 * from it is shown or logged. A spinner covers the page until `ready`; 30 s without a word (counted from mount, from
 * the load and from each drawn page) is a failure.
 */
function PdfjsViewer({ base64, pdfjs, onFail }: { base64: string; pdfjs: Pdfjs; onFail: () => void }) {
  const webview = useRef<WebViewHandle>(null);
  const silence = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** `ready` or a failure came: later messages change nothing. */
  const settled = useRef(false);
  const [ready, setReady] = useState(false);
  const page = useMemo(() => ({ html: pdfjsPage(pdfjs), baseUrl: pdfjsOrigin(pdfjs) ?? '' }), [pdfjs]);
  const origin = page.baseUrl;

  /** The wait starts on mount, so a page whose load never ends (a module request that hangs) still fails at 30 s. */
  const startWaiting = useEffectEvent(() => waitForPage());
  useEffect(() => {
    startWaiting();
    const timer = silence;
    return () => {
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
      <WebViewWithRef
        ref={webview}
        source={page}
        originWhitelist={EVERY_URL_TO_OUR_CHECK}
        javaScriptEnabled
        onShouldStartLoadWithRequest={(request) => request.url === origin || request.url === `${origin}/`}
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
      {ready ? null : <ActivityIndicator testID="cmr-pdf-loading" style={StyleSheet.absoluteFill} pointerEvents="none" />}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  zoomContent: { flexGrow: 1 },
});
