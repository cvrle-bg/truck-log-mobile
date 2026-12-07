import { createHash } from 'crypto';

import { pageMessage, pdfjsPage, PDFJS_SCRIPT_SHA256, sha256Base64, type PdfjsFiles } from '@/features/cmr/pdfjsPage';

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

  it('reports each drawn page and never throws when the bridge to the app is missing', () => {
    const script = pageScript(pdfjsPage(FILES));

    expect(script).toContain("post({ type: 'progress' })");
    expect(script).toContain('if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(');
  });
});

describe('pageMessage', () => {
  it('reads only the three messages the page sends', () => {
    expect(pageMessage('{"type":"ready","pages":2}')).toBe('ready');
    expect(pageMessage('{"type":"progress"}')).toBe('progress');
    expect(pageMessage('{"type":"error"}')).toBe('error');
  });

  it.each(['', 'not json', 'null', '"error"', '[]', '{"type":"other"}', '{"kind":"error"}'])('ignores %s', (data) => {
    expect(pageMessage(data)).toBeNull();
  });
});
