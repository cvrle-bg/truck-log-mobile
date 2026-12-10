import { createHash } from 'crypto';

import {
  FILE_CHUNK_CHARS,
  fileChunk,
  fileChunkCount,
  pageMessage,
  pdfjsPage,
  PDFJS_SCRIPT_SHA256,
  sha256Base64,
  type PdfjsFiles,
} from '@/features/cmr/pdfjsPage';

/** Stand-ins for the bundled files: what the page does with them, not pdf.js itself. */
const FILES: PdfjsFiles = {
  worker: 'globalThis.pdfjsWorker = { WorkerMessageHandler: {} };',
  library: 'globalThis.pdfjsLib = { getDocument() {} };',
  wasm: [
    { name: 'jbig2.wasm', base64: 'AGFzbQEAAAA=' },
    { name: 'openjpeg.wasm', base64: 'AGFzbQEAAAB=' },
  ],
};

/** The text of every `<script type="module">`, in page order. */
function moduleScripts(html: string): string[] {
  return [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map((match) => match[1]);
}

/** The page's own script: the last module script, after pdf.js. */
function pageScript(html: string): string {
  const scripts = moduleScripts(html);
  return scripts[scripts.length - 1];
}

function csp(html: string): string {
  const match = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  if (!match) throw new Error('no CSP');
  return match[1];
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('base64');

describe('sha256Base64', () => {
  it('matches the standard test vectors', () => {
    expect(sha256Base64('')).toBe('47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=');
    expect(sha256Base64('abc')).toBe('ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
  });

  it('agrees with Node for multi-block and non-ASCII text', () => {
    for (const text of ['a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), 'Šofer č ć ž 🚚']) {
      expect(sha256Base64(text)).toBe(createHash('sha256').update(text, 'utf8').digest('base64'));
    }
  });
});

describe('pdfjsPage', () => {
  it('runs the bundled pdf.js inside the page: the worker, then the library, then the page script', () => {
    const html = pdfjsPage(FILES);

    const scripts = moduleScripts(html);
    expect(scripts).toHaveLength(3);
    expect(scripts[0]).toBe(FILES.worker);
    expect(scripts[1]).toBe(FILES.library);
    // No `<script src>`: nothing is loaded from anywhere.
    expect(html).not.toMatch(/<script[^>]*\ssrc=/);
  });

  it('sets up the worker without a URL: pdf.js uses the worker already in the page, no Worker is started', () => {
    const script = pageScript(pdfjsPage(FILES));

    expect(script).toContain('window.pdfjsWorker');
    expect(script).not.toContain('new Worker(');
    expect(script).not.toContain('workerSrc');
    expect(script).not.toContain('workerPort');
  });

  it('adds no http or https URL of its own (with stand-in pdf.js files; the real ones carry URL strings, inert under the CSP)', () => {
    expect(pdfjsPage(FILES)).not.toMatch(/https?:/i);
  });

  it('never carries a PDF: the file comes later by message', () => {
    const html = pdfjsPage(FILES);

    expect(html).not.toContain('data:application/pdf');
    expect(html).not.toContain('JVBER');
    expect(pageScript(html)).toContain("document.addEventListener('message'");
  });

  it('has a CSP that allows no request at all and runs only the bundled pdf.js and its own script, by hash', () => {
    const html = pdfjsPage(FILES);

    expect(csp(html)).toBe(
      "default-src 'none'; " +
        `script-src 'sha256-${PDFJS_SCRIPT_SHA256.worker}' 'sha256-${PDFJS_SCRIPT_SHA256.library}' 'sha256-${sha256(pageScript(html))}' 'wasm-unsafe-eval'; ` +
        "worker-src 'none'; img-src blob: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
    // No JS eval, no inline script without a hash, nothing to connect to.
    expect(csp(html)).not.toMatch(/connect-src|'unsafe-eval'|script-src[^;]*'unsafe-inline'|https?:/);
    // The CSP comes before any script.
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'));
  });

  it('gives pdf.js its decoders from the page (no fetch) and turns off everything that would load or run more', () => {
    const html = pdfjsPage(FILES);
    const script = pageScript(html);

    expect(html).toContain('<script type="application/octet-stream" data-file="jbig2.wasm">AGFzbQEAAAA=</script>');
    expect(html).toContain('<script type="application/octet-stream" data-file="openjpeg.wasm">AGFzbQEAAAB=</script>');
    expect(script).toContain('BinaryDataFactory: BundledFiles');
    expect(script).toContain('useWorkerFetch: false');
    expect(script).toContain('disableWorkerRendering: true');
    for (const option of ['wasmUrl:', 'cMapUrl', 'standardFontDataUrl', 'iccUrl', 'AnnotationLayer', 'TextLayer', 'enableScripting', 'XMLHttpRequest', 'import(']) {
      expect(script).not.toContain(option);
    }
    // The only `fetch` is the factory's own method, which reads the page; the global fetch is never called.
    expect(script).not.toMatch(/(await|return|=)\s*(window\.)?fetch\(/);
  });

  it('never throws when the bridge to the app is missing', () => {
    const script = pageScript(pdfjsPage(FILES));

    expect(script).toContain('if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(');
  });
});

/** A fake DOM element: just what the page script uses. */
interface FakeElement {
  tag: string;
  className: string;
  style: Record<string, string>;
  width: number;
  height: number;
  children: FakeElement[];
  parent: FakeElement | null;
  textContent: string;
  appendChild(child: FakeElement): void;
  remove(): void;
}

function element(tag: string): FakeElement {
  const self: FakeElement = {
    tag, className: '', style: {}, width: 0, height: 0, children: [], parent: null,
    get textContent() {
      return '';
    },
    set textContent(_value: string) {
      self.children = [];
    },
    appendChild(child) {
      child.parent = self;
      self.children.push(child);
    },
    remove() {
      if (self.parent) self.parent.children = self.parent.children.filter((c) => c !== self);
      self.parent = null;
    },
  };
  return self;
}

interface FakePage { getViewport: (o: { scale: number }) => { width: number; height: number }; render: jest.Mock; cleanup: jest.Mock }

/**
 * Runs the page's own script against a fake page and a fake pdf.js: pages of the given sizes (in PDF points), drawing
 * page `failAt` fails. Returns what the page posted, its pages element, the pages, the bytes pdf.js got, and a way to
 * send a message and to say which pages are near the screen.
 */
function runPage(options: { sizes?: { width: number; height: number }[]; ratio?: number; failAt?: number; documentFails?: boolean } = {}) {
  const sizes = options.sizes ?? [{ width: 600, height: 840 }];
  const posted: { type: string; pages?: number }[] = [];
  const listeners = new Set<(event: { data: string }) => void>();
  const root = element('div');
  let received: Uint8Array | null = null;
  const pages = new Map<number, FakePage>();
  const pageOf = (number: number): FakePage => {
    if (!pages.has(number)) {
      const size = sizes[number - 1];
      pages.set(number, {
        getViewport: ({ scale }) => ({ width: size.width * scale, height: size.height * scale }),
        render: jest.fn(() => ({ promise: number === options.failAt ? Promise.reject(new Error('draw')) : Promise.resolve() })),
        cleanup: jest.fn(),
      });
    }
    return pages.get(number)!;
  };
  const pdfjsLib = {
    getDocument: (params: { data: Uint8Array }) => {
      received = params.data;
      return { promise: options.documentFails ? Promise.reject(new Error('bad pdf')) : Promise.resolve({ numPages: sizes.length, getPage: async (n: number) => pageOf(n) }) };
    },
  };
  let observed: ((entries: { target: FakeElement; isIntersecting: boolean }[]) => void) | null = null;
  class FakeObserver {
    constructor(callback: (entries: { target: FakeElement; isIntersecting: boolean }[]) => void) {
      observed = callback;
    }
    observe(): void {}
  }
  const fakeDocument = {
    getElementById: () => root,
    createElement: element,
    querySelectorAll: () => [],
    documentElement: { clientWidth: 400 },
    addEventListener: (_type: string, listener: (event: { data: string }) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: { data: string }) => void) => listeners.delete(listener),
  };
  const fakeWindow = {
    pdfjsLib,
    pdfjsWorker: {},
    devicePixelRatio: options.ratio ?? 3,
    ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) },
  };
  // The page's own script, run against the fakes.
  new Function('window', 'document', 'atob', 'IntersectionObserver', pageScript(pdfjsPage(FILES)))(fakeWindow, fakeDocument, atob, FakeObserver);

  const settle = async () => {
    for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    posted,
    root,
    pageOf,
    received: () => received,
    send: async (data: string) => {
      [...listeners].forEach((listener) => listener({ data }));
      await settle();
    },
    near: async (index: number, isIntersecting: boolean) => {
      observed!([{ target: root.children[index], isIntersecting }]);
      await settle();
    },
  };
}

/** The whole file sent the way the viewer sends it: each piece after the page asks. */
async function sendFile(page: ReturnType<typeof runPage>, base64: string): Promise<void> {
  for (let i = 0; i < fileChunkCount(base64); i += 1) await page.send(fileChunk(base64, i));
}

const SMALL_PDF = Buffer.from('%PDF-1.4').toString('base64');

describe('the page script (run against fakes)', () => {
  it('puts the pieces together into the exact bytes, asking for each next piece', async () => {
    const bytes = new Uint8Array(400_000).map((_, i) => (i * 31 + 7) % 256);
    const base64 = Buffer.from(bytes).toString('base64');
    expect(fileChunkCount(base64)).toBe(2);
    const page = runPage();

    await page.send(fileChunk(base64, 0));
    expect(page.posted).toEqual([{ type: 'next' }]);
    expect(page.received()).toBeNull();

    await page.send(fileChunk(base64, 1));
    expect(page.received()).toEqual(bytes);
    expect(page.posted.filter((m) => m.type === 'next')).toHaveLength(1);
  });

  it('draws the first page at once, at most 2x pixels, then says ready; it releases the page afterwards', async () => {
    const page = runPage({ sizes: [{ width: 600, height: 840 }, { width: 600, height: 840 }, { width: 600, height: 840 }], ratio: 3 });

    await sendFile(page, SMALL_PDF);

    expect(page.posted).toEqual([{ type: 'ready', pages: 3 }]);
    const first = page.root.children[0];
    expect(first.style.height).toBe('560px');
    // 400 CSS px wide at 2x (not 3x): 800 x 1120.
    expect(first.children[0]).toMatchObject({ tag: 'canvas', width: 800, height: 1120 });
    expect(page.pageOf(1).cleanup).toHaveBeenCalledTimes(1);
  });

  it('a low-density screen is not drawn at 2x (ratio 1 stays 1)', async () => {
    const page = runPage({ ratio: 1 });
    await sendFile(page, SMALL_PDF);
    expect(page.root.children[0].children[0]).toMatchObject({ width: 400, height: 560 });
  });

  it('the other pages get their place and are drawn only near the screen; a page far away is dropped and drawn again', async () => {
    const page = runPage({ sizes: [{ width: 600, height: 840 }, { width: 600, height: 420 }, { width: 600, height: 840 }] });
    await sendFile(page, SMALL_PDF);

    expect(page.root.children.map((slot) => slot.style.height)).toEqual(['560px', '280px', '560px']);
    expect(page.pageOf(2).render).not.toHaveBeenCalled();
    expect(page.pageOf(3).render).not.toHaveBeenCalled();

    await page.near(1, true);
    expect(page.pageOf(2).render).toHaveBeenCalledTimes(1);
    const canvas = page.root.children[1].children[0];
    expect(canvas).toMatchObject({ tag: 'canvas', width: 800, height: 560 });

    await page.near(1, false);
    expect(page.root.children[1].children).toEqual([]);
    expect(canvas).toMatchObject({ width: 0, height: 0 });

    await page.near(1, true);
    expect(page.pageOf(2).render).toHaveBeenCalledTimes(2);
    expect(page.pageOf(3).render).not.toHaveBeenCalled();
  });

  it('the first page cannot be drawn: error, no ready', async () => {
    const page = runPage({ failAt: 1 });
    await sendFile(page, SMALL_PDF);
    expect(page.posted).toEqual([{ type: 'error' }]);
    expect(page.root.children).toEqual([]);
  });

  it('a later page cannot be drawn: error after ready', async () => {
    const page = runPage({ sizes: [{ width: 600, height: 840 }, { width: 600, height: 840 }], failAt: 2 });
    await sendFile(page, SMALL_PDF);
    await page.near(1, true);
    expect(page.posted).toEqual([{ type: 'ready', pages: 2 }, { type: 'error' }]);
  });

  it('a file pdf.js cannot open: error', async () => {
    const page = runPage({ documentFails: true });
    await sendFile(page, SMALL_PDF);
    expect(page.posted).toEqual([{ type: 'error' }]);
  });

  it.each([
    ['not JSON', 'JVBERi0xLjQ='],
    ['no size', JSON.stringify({ at: 0, last: true, chunk: SMALL_PDF })],
    ['a piece beyond the size', JSON.stringify({ at: 4, size: 8, last: true, chunk: SMALL_PDF })],
    ['not base64', JSON.stringify({ at: 0, size: 8, last: true, chunk: '!!!!' })],
  ])('a broken piece (%s): error, nothing opened', async (_name, data) => {
    const page = runPage();
    await page.send(data);
    expect(page.posted).toEqual([{ type: 'error' }]);
    expect(page.received()).toBeNull();
  });
});

describe('fileChunk', () => {
  it('cuts the file into pieces of whole base64 groups that put back together give the file, with the size in bytes', () => {
    expect(FILE_CHUNK_CHARS % 4).toBe(0);
    const base64 = 'QUJD'.repeat(FILE_CHUNK_CHARS / 4) + 'QQ==';
    const parts = [0, 1].map((i) => JSON.parse(fileChunk(base64, i)));

    expect(fileChunkCount(base64)).toBe(2);
    expect(parts.map((part) => [part.at, part.size, part.last])).toEqual([
      [0, (FILE_CHUNK_CHARS / 4) * 3 + 1, false],
      [(FILE_CHUNK_CHARS / 4) * 3, (FILE_CHUNK_CHARS / 4) * 3 + 1, true],
    ]);
    expect(parts.map((part) => part.chunk).join('')).toBe(base64);
  });

  it('a small file is one piece', () => {
    expect(fileChunkCount(SMALL_PDF)).toBe(1);
    expect(JSON.parse(fileChunk(SMALL_PDF, 0))).toEqual({ at: 0, size: 8, last: true, chunk: SMALL_PDF });
  });
});

describe('pageMessage', () => {
  it('reads only the three messages the page sends', () => {
    expect(pageMessage('{"type":"ready","pages":2}')).toBe('ready');
    expect(pageMessage('{"type":"next"}')).toBe('next');
    expect(pageMessage('{"type":"error"}')).toBe('error');
  });

  it.each(['', 'not json', 'null', '"error"', '[]', '{"type":"other"}', '{"type":"progress"}', '{"kind":"error"}'])('ignores %s', (data) => {
    expect(pageMessage(data)).toBeNull();
  });
});
