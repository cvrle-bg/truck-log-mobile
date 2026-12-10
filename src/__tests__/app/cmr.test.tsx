import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';

import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/queries';
import type { Cabin, CmrFile, DocumentFile, Pdfjs } from '@/api/types';
import { loadPdfjsFiles } from '@/features/cmr/pdfjsAssets';
import { FILE_CHUNK_CHARS, type PdfjsFiles } from '@/features/cmr/pdfjsPage';
import { renderTripRoutes } from '@/test/renderTripRoutes';

/** The bundled pdf.js, read from the app bundle (expo-asset + expo-file-system): stand-ins here. */
jest.mock('@/features/cmr/pdfjsAssets', () => ({ loadPdfjsFiles: jest.fn() }));

const DOCUMENT: DocumentFile = { ulid: 'D1', type: 'cmr', file_name: 'cmr-0142.pdf', mime: 'application/pdf', uploaded_at: '2026-11-26T08:00:00Z' };
const PDF: CmrFile = { mime: 'application/pdf', base64: 'JVBERi0xLjQ=' };
const PDFJS_FILES: PdfjsFiles = {
  worker: 'globalThis.pdfjsWorker = { WorkerMessageHandler: {} };',
  library: 'globalThis.pdfjsLib = { getDocument() {} };',
  wasm: [{ name: 'jbig2.wasm', base64: 'AGFzbQEAAAA=' }],
};
/** The Android page's address: its HTML is loaded with no base URL of its own. */
const PAGE_URL = 'about:blank';

beforeEach(() => {
  jest.mocked(loadPdfjsFiles).mockResolvedValue(PDFJS_FILES);
});

/** The cabin with the CMR attached, as the server shows it (and answers it again) once the file is uploaded. */
async function withCmr(view: Awaited<ReturnType<typeof renderTripRoutes>>, pdfjs?: Pdfjs) {
  const cabin = await view.api.cabin();
  const withFile: Cabin = { ...cabin, pdfjs: pdfjs ?? cabin.pdfjs, active: { ...cabin.active!, cmr: DOCUMENT } };
  jest.spyOn(view.api, 'cabin').mockResolvedValue(withFile);
  view.queryClient.setQueryData<Cabin>(queryKeys.cabin, withFile);
  return cabin.active!.ulid;
}

async function renderCmr(file: CmrFile | ApiError, pdfjs?: Pdfjs) {
  const view = await renderTripRoutes('on_the_road', '/trip');
  const spy = jest.spyOn(view.api, 'cmrFile');
  if (file instanceof ApiError) {
    spy.mockRejectedValue(file);
  } else {
    spy.mockResolvedValue(file);
  }
  const tripUlid = await withCmr(view, pdfjs);
  await fireEvent.press(await screen.findByTestId('cmr-uploaded'));
  await waitFor(() => expect(view.getPathname()).toBe('/trip/cmr'));
  return { ...view, spy, tripUlid };
}

describe('CMR screen', () => {
  it('opens from the CMR uploaded row and shows an image CMR as a data: image', async () => {
    await renderCmr({ mime: 'image/png', base64: 'iVBORw0KGgo=' });

    const image = await screen.findByTestId('cmr-image');
    expect(image.props.source.uri).toMatch(/^data:image\/png;base64,/);
    expect(image.props.resizeMode).toBe('contain');
    expect(screen.queryByTestId('webview')).toBeNull();
  });

  it('shows a PDF CMR on iPhone in a locked-down WebView that refuses every other address', async () => {
    await renderCmr({ mime: 'application/pdf', base64: 'JVBERi0xLjQ=' });

    const webview = await screen.findByTestId('webview');
    expect(webview.props.source.uri).toMatch(/^data:application\/pdf;base64,/);
    expect(webview.props.javaScriptEnabled).toBe(false);
    expect(webview.props.originWhitelist).toEqual(['*']);
    expect(webview.props.incognito).toBe(true);
    expect(webview.props.allowsLinkPreview).toBe(false);
    expect(webview.props.dataDetectorTypes).toBe('none');
    expect(webview.props.onShouldStartLoadWithRequest({ url: 'https://evil.example' })).toBe(false);
    expect(webview.props.onShouldStartLoadWithRequest({ url: webview.props.source.uri })).toBe(true);
    // Exact, not a prefix: another data: PDF is refused.
    expect(webview.props.onShouldStartLoadWithRequest({ url: `${webview.props.source.uri}AAAA` })).toBe(false);
  });

  it.each(['ios', 'android'] as const)('on %s no link leaves the viewer: every address goes to our check, which refuses it, and nothing opens outside', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    await renderCmr(PDF);

    const webview = await screen.findByTestId('webview');
    // `*` lets the library hand every URL to our callback instead of `Linking.openURL` (WebViewShared).
    expect(webview.props.originWhitelist).toEqual(['*']);
    for (const url of ['https://evil.example/', 'mailto:someone@example.com', 'tel:+381601234567']) {
      expect(webview.props.onShouldStartLoadWithRequest({ url })).toBe(false);
    }
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('shows a PDF CMR on Android in a page with the pdf.js bundled in the app, which may navigate nowhere', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await renderCmr(PDF);

    const webview = await screen.findByTestId('webview');
    expect(loadPdfjsFiles).toHaveBeenCalledTimes(1);
    expect(webview.props.source.baseUrl).toBe(PAGE_URL);
    expect(webview.props.source.html).toContain(`<script type="module">${PDFJS_FILES.worker}</script>`);
    expect(webview.props.source.html).toContain(`<script type="module">${PDFJS_FILES.library}</script>`);
    expect(webview.props.source.html).not.toContain(PDF.base64);
    // The page adds no URL of its own (the stand-in pdf.js has none; the real one carries URL strings, inert under the CSP).
    expect(webview.props.source.html).not.toMatch(/https?:/);
    expect(webview.props.javaScriptEnabled).toBe(true);
    expect(webview.props.originWhitelist).toEqual(['*']);
    expect(webview.props.setSupportMultipleWindows).toBe(false);
    expect(webview.props.allowFileAccess).toBe(false);
    expect(webview.props.incognito).toBe(true);
    expect(webview.props.cacheEnabled).toBe(false);
    expect(webview.props.onShouldStartLoadWithRequest({ url: PAGE_URL })).toBe(true);
    for (const url of [`${PAGE_URL}#x`, 'about:srcdoc', 'data:text/html,x', 'file:///android_asset/x.html', 'blob:null/1', 'https://evil.example', 'javascript:alert(1)']) {
      expect(webview.props.onShouldStartLoadWithRequest({ url })).toBe(false);
    }
  });

  it('shows the Android viewer whatever the cabin’s pdfjs field holds: the app ignores it', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await renderCmr(PDF, { module_url: 'http://x', worker_url: '', module_sha384: 'abc"><script>', worker_sha384: '' });

    const webview = await screen.findByTestId('webview');
    expect(webview.props.source.html).not.toContain('abc"><script>');
    expect(webview.props.source.html).not.toContain('http://x');
  });

  it('shows the error state with Try again when the bundled pdf.js cannot be read; Try again reads it again', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.mocked(loadPdfjsFiles).mockRejectedValueOnce(new Error('copy failed'));
    await renderCmr(PDF);

    expect(await screen.findByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
    expect(screen.queryByTestId('webview')).toBeNull();
    expect(screen.queryByTestId('cmr-pdf-loading')).toBeNull();

    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByTestId('webview')).toBeOnTheScreen();
    expect(loadPdfjsFiles).toHaveBeenCalledTimes(2);
  });

  it('sends the file to the Android page only by message, once the page has loaded', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await renderCmr(PDF);

    const webview = await screen.findByTestId('webview');
    expect(webview.props.methods.postMessage).not.toHaveBeenCalled();

    // A failed load also ends in onLoadEnd: no file for it.
    webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL, code: -2, description: 'failed' } });
    expect(webview.props.methods.postMessage).not.toHaveBeenCalled();

    await act(async () => {
      webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
    });

    expect(webview.props.methods.postMessage).toHaveBeenCalledTimes(1);
    // A small file is one piece: where it goes, the whole size in bytes („%PDF-1.4”), the last one.
    expect(JSON.parse(webview.props.methods.postMessage.mock.calls[0][0])).toEqual({ at: 0, size: 8, last: true, chunk: PDF.base64 });

    // A second load end sends nothing again.
    await act(async () => {
      webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
    });
    expect(webview.props.methods.postMessage).toHaveBeenCalledTimes(1);
  });

  it('ignores Android page messages other than ready and error', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await renderCmr(PDF);

    const webview = await screen.findByTestId('webview');
    await act(async () => {
      for (const data of ['{"type":"ready","pages":2}', 'not json', '{"type":"other"}', '"error"']) {
        webview.props.onMessage({ nativeEvent: { data } });
      }
    });

    expect(screen.getByTestId('webview')).toBeOnTheScreen();
    expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
  });

  it('shows the error state with Try again when the Android page says error; Try again asks for the cabin and opens the viewer again', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const view = await renderCmr(PDF);
    const cabinSpy = jest.mocked(view.api.cabin);

    const webview = await screen.findByTestId('webview');
    cabinSpy.mockClear();
    await act(async () => {
      webview.props.onMessage({ nativeEvent: { data: '{"type":"error"}' } });
    });

    expect(await screen.findByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.queryByTestId('webview')).toBeNull();

    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByTestId('webview')).toBeOnTheScreen();
    expect(cabinSpy).toHaveBeenCalled();
  });

  describe('Android: waiting for the page', () => {
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.replaceProperty(Platform, 'OS', 'android');
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    async function advance(ms: number): Promise<void> {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    }

    async function loadedPage() {
      await renderCmr(PDF);
      const webview = await screen.findByTestId('webview');
      expect(screen.getByTestId('cmr-pdf-loading')).toBeOnTheScreen();
      await act(async () => {
        webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
      });
      return webview;
    }

    async function say(webview: Awaited<ReturnType<typeof loadedPage>>, data: string): Promise<void> {
      await act(async () => {
        webview.props.onMessage({ nativeEvent: { data } });
      });
    }

    it('shows a spinner; once the file went in, the first page gets 60 s, then the error state with Try again', async () => {
      await loadedPage();

      await advance(59_900);
      expect(screen.getByTestId('cmr-pdf-loading')).toBeOnTheScreen();
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();

      await advance(100);
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
      expect(screen.getByText('Try again')).toBeOnTheScreen();
      expect(screen.queryByTestId('webview')).toBeNull();
      expect(screen.queryByTestId('cmr-pdf-loading')).toBeNull();
    });

    it(`a big file goes in pieces of ${FILE_CHUNK_CHARS} characters, the next only when the page asks; 30 s for each piece, 60 s after the last`, async () => {
      // Three pieces: two full ones and a short last one.
      const big: CmrFile = { mime: 'application/pdf', base64: 'QUJD'.repeat((FILE_CHUNK_CHARS * 2) / 4 + 2) };
      await renderCmr(big);
      const webview = await screen.findByTestId('webview');
      const sent = () => webview.props.methods.postMessage.mock.calls.map(([message]: [string]) => JSON.parse(message));
      await act(async () => {
        webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
      });
      const size = (big.base64.length / 4) * 3;
      expect(sent()).toEqual([{ at: 0, size, last: false, chunk: big.base64.slice(0, FILE_CHUNK_CHARS) }]);

      // No ask, no piece; 30 s of silence while the file goes in is a failure, but each piece starts it again.
      await advance(29_000);
      expect(sent()).toHaveLength(1);
      await say(webview, '{"type":"next"}');
      expect(sent()[1]).toEqual({ at: (FILE_CHUNK_CHARS / 4) * 3, size, last: false, chunk: big.base64.slice(FILE_CHUNK_CHARS, FILE_CHUNK_CHARS * 2) });
      await advance(29_000);
      await say(webview, '{"type":"next"}');
      expect(sent()[2]).toEqual({ at: ((FILE_CHUNK_CHARS * 2) / 4) * 3, size, last: true, chunk: big.base64.slice(FILE_CHUNK_CHARS * 2) });
      expect(sent().map((part: { chunk: string }) => part.chunk).join('')).toBe(big.base64);

      // A stray ask after the last piece sends nothing more.
      await say(webview, '{"type":"next"}');
      expect(sent()).toHaveLength(3);

      await advance(59_900);
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
      await advance(100);
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
    });

    it('a piece the page never asks for: the error state after 30 s', async () => {
      await renderCmr({ mime: 'application/pdf', base64: 'QUJD'.repeat(FILE_CHUNK_CHARS / 4 + 1) });
      const webview = await screen.findByTestId('webview');
      await act(async () => {
        webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
      });

      await advance(29_900);
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
      await advance(100);
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
    });

    it('hides the spinner on ready (the first page) and stops waiting', async () => {
      const webview = await loadedPage();

      await advance(5_000);
      await say(webview, '{"type":"ready","pages":3}');
      expect(screen.queryByTestId('cmr-pdf-loading')).toBeNull();

      // A late ask sends nothing and does not start the wait again.
      await say(webview, '{"type":"next"}');
      await advance(120_000);
      expect(webview.props.methods.postMessage).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
      expect(screen.getByTestId('webview')).toBeOnTheScreen();
    });

    it('a later page that cannot be drawn (error after ready): the error state with Try again, not a CMR with a page missing', async () => {
      const webview = await loadedPage();
      await say(webview, '{"type":"ready","pages":3}');

      await say(webview, '{"type":"error"}');

      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
      expect(screen.getByText('Try again')).toBeOnTheScreen();
      expect(screen.queryByTestId('webview')).toBeNull();
    });

    it('starts waiting on mount: a page that never ends loading fails after 30 s', async () => {
      await renderCmr(PDF);
      const webview = await screen.findByTestId('webview');
      expect(screen.getByTestId('cmr-pdf-loading')).toBeOnTheScreen();

      await advance(29_900);
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
      expect(webview.props.methods.postMessage).not.toHaveBeenCalled();

      await advance(100);
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
      expect(screen.getByText('Try again')).toBeOnTheScreen();
      expect(screen.queryByTestId('webview')).toBeNull();
    });

    it('fails after 30 s, with Try again, when the bundled pdf.js never finishes loading', async () => {
      jest.mocked(loadPdfjsFiles).mockReturnValueOnce(new Promise(() => undefined));
      await renderCmr(PDF);
      expect(await screen.findByTestId('cmr-pdf-loading')).toBeOnTheScreen();
      expect(screen.queryByTestId('webview')).toBeNull();

      await advance(29_900);
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();

      await advance(100);
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
      expect(screen.getByText('Try again')).toBeOnTheScreen();
      expect(screen.queryByTestId('cmr-pdf-loading')).toBeNull();
    });

    it('starts the wait again when the page has loaded (a one-piece file: 60 s for the first page)', async () => {
      await renderCmr(PDF);
      const webview = await screen.findByTestId('webview');

      await advance(20_000);
      await act(async () => {
        webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
      });
      await advance(59_900);
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();

      await advance(100);
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
    });

    it('stops waiting when the page says error: the old wait never brings the error back after Try again', async () => {
      const webview = await loadedPage();

      await say(webview, '{"type":"error"}');
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();

      // The new viewer waits on its own; its page loads at 20 s, so it may wait until 80 s. A leftover wait of the
      // old viewer (due at 60 s) is the only thing that could fail it before then.
      await fireEvent.press(screen.getByText('Try again'));
      const again = await screen.findByTestId('webview');
      await advance(20_000);
      await act(async () => {
        again.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
      });
      await advance(59_900);
      expect(screen.getByTestId('webview')).toBeOnTheScreen();
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();

      // Its own wait still ends it.
      await advance(100);
      expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
    });

    it('stops waiting when the viewer goes away (unmount)', async () => {
      const { queryClient, tripUlid } = await renderCmr(PDF);
      const webview = await screen.findByTestId('webview');
      await act(async () => {
        webview.props.onLoadEnd({ nativeEvent: { url: PAGE_URL } });
      });

      // The file is replaced by an image while the screen stays: the PDF viewer unmounts.
      await act(async () => {
        queryClient.setQueryData(queryKeys.cmr(tripUlid), { mime: 'image/png', base64: 'iVBORw0KGgo=' });
      });
      expect(await screen.findByTestId('cmr-image')).toBeOnTheScreen();

      await advance(120_000);
      expect(screen.getByTestId('cmr-image')).toBeOnTheScreen();
      expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
    });
  });

  it.each(['onError', 'onHttpError', 'onContentProcessDidTerminate'])('shows the error state with Try again, not a blank or technical view, on the iPhone PDF WebView’s %s', async (callback) => {
    await renderCmr(PDF);

    const webview = await screen.findByTestId('webview');
    await act(async () => {
      webview.props[callback]({ nativeEvent: { url: webview.props.source.uri, code: -1, description: 'failed' } });
    });

    expect(await screen.findByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
    expect(screen.queryByTestId('webview')).toBeNull();
  });

  it.each(['ios', 'android'] as const)('on %s the library’s own error view (technical text) is never drawn', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    await renderCmr(PDF);

    const webview = await screen.findByTestId('webview');
    expect(webview.props.renderError).toEqual(expect.any(Function));
    render(webview.props.renderError('NSURLErrorDomain', -1100, 'The requested URL was not found'));
    expect(screen.queryByText(/Error loading page|NSURLErrorDomain|-1100|not found/)).toBeNull();
  });

  it.each(['ios', 'android'] as const)('on %s an image that cannot be decoded shows the error state with Try again', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    await renderCmr({ mime: 'image/png', base64: 'iVBORw0KGgo=' });

    const image = await screen.findByTestId('cmr-image');
    await act(async () => {
      image.props.onError({ nativeEvent: { error: 'decode failed' } });
    });

    expect(await screen.findByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
    expect(screen.queryByTestId('cmr-image')).toBeNull();
  });

  it('does not download the file again when the app comes back to the foreground with the screen open', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { spy } = await renderCmr({ mime: 'image/png', base64: 'iVBORw0KGgo=' });
      await screen.findByTestId('cmr-image');
      expect(spy).toHaveBeenCalledTimes(1);

      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
        await jest.advanceTimersByTimeAsync(1000);
      });

      expect(spy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('cmr-image')).toBeOnTheScreen();
    } finally {
      focusManager.setFocused(undefined);
      jest.useRealTimers();
    }
  });

  it.each(['onError', 'onHttpError', 'onRenderProcessGone'])('shows the error state, not a blank WebView, on the Android WebView’s %s', async (callback) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await renderCmr(PDF);

    const webview = await screen.findByTestId('webview');
    await act(async () => {
      webview.props[callback]({ nativeEvent: {} });
    });

    expect(await screen.findByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
    expect(screen.queryByTestId('webview')).toBeNull();
  });

  it('says so and offers Try again when the answer is not a file; Try again asks the server again', async () => {
    const { spy, tripUlid } = await renderCmr(new ApiError('unknown'));

    expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
    expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.queryByTestId('webview')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockResolvedValue({ mime: 'image/png', base64: 'iVBORw0KGgo=' });
    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByTestId('cmr-image')).toBeOnTheScreen();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(tripUlid);
  });

  it('shows only the server-side reason for a CMR that is gone (not found), with Try again', async () => {
    await renderCmr(new ApiError('not_found'));

    expect(await screen.findByText('This is no longer available. Pull down to refresh.')).toBeOnTheScreen();
    expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
  });

  it('closes with the X and the file leaves memory', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { queryClient, tripUlid, getPathname } = await renderCmr({ mime: 'image/png', base64: 'iVBORw0KGgo=' });
      await screen.findByTestId('cmr-image');
      expect(queryClient.getQueryData(queryKeys.cmr(tripUlid))).toBeDefined();

      await fireEvent.press(screen.getByTestId('close-cmr'));
      await waitFor(() => expect(getPathname()).toBe('/trip'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });

      expect(queryClient.getQueryData(queryKeys.cmr(tripUlid))).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });
});
