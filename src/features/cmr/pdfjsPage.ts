/**
 * The Android PDF page: one HTML document with the pdf.js bundled in the app (see `pdfjsAssets`) inside it, which waits
 * for the CMR (base64) by message and draws every page on a canvas. The page never carries the file itself, and it can
 * make no request: everything it runs is in the HTML, and its CSP allows no fetch, frame, worker or form.
 *
 * pdf.js runs without a worker URL: the worker script runs in the page first and sets `globalThis.pdfjsWorker`, so
 * pdf.js uses that in-page worker (its „fake worker”) and never starts a `Worker` or imports a file. pdf.js's own
 * downloads (decoders, fonts, CMaps) go through the page's `BinaryDataFactory`, which serves only the decoders carried
 * in the page and refuses everything else.
 */

/** The bundled pdf.js for one page: the two scripts as text, the wasm decoders as base64. */
export interface PdfjsFiles {
  worker: string;
  library: string;
  wasm: { name: string; base64: string }[];
}

/**
 * SHA-256 (base64) of the bundled scripts, as the CSP wants them: the WebView runs these exact files or nothing.
 * A test checks them against `assets/pdfjs/`. After changing the pdfjs-dist version, run `npm run vendor:pdfjs`: it
 * copies the files into `assets/pdfjs/` and prints the two values to paste here.
 */
export const PDFJS_SCRIPT_SHA256 = {
  worker: 'tMg1Pe0NiNLiAJV0op604MP/fpQuzfUe9fcVZqlmfzE=',
  library: 'UirSyDvIoAEOfwzGDQiSt3yNK/LJcC3BIogxHZQnD0I=',
} as const;

function attribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The page's own script; its exact text is hashed into the CSP. Plain ASCII, no template literals. A module script, so
 * it runs after the two pdf.js scripts before it (module scripts run in page order, after parsing). Its body is an
 * async function that is not awaited: the script ends at once, so the page's load never waits for the file, which the
 * app sends only after the load.
 *
 * pdf.js 6 has no `isEvalSupported` option and no `eval`/`new Function` path; the CSP has no `'unsafe-eval'`, so nothing
 * on the page can compile JavaScript from a string.
 */
const PAGE_SCRIPT = `
(async () => {
const pages = document.getElementById('pages');
const post = (message) => {
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
};
const file = new Promise((resolve) => {
  const once = (event) => {
    document.removeEventListener('message', once);
    resolve(event.data);
  };
  document.addEventListener('message', once);
});
const toBytes = (base64) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};
const decoders = new Map();
for (const block of document.querySelectorAll('script[type="application/octet-stream"]')) {
  decoders.set(block.dataset.file, block.textContent);
}
class BundledFiles {
  async fetch({ kind, filename }) {
    if (kind !== 'wasmUrl' || !decoders.has(filename)) throw new Error('not bundled');
    return toBytes(decoders.get(filename));
  }
}
try {
  const pdfjsLib = window.pdfjsLib;
  if (!pdfjsLib || !window.pdfjsWorker) throw new Error('pdfjs');
  const data = await file;
  if (typeof data !== 'string') throw new Error('file');
  const pdf = await pdfjsLib.getDocument({
    data: toBytes(data),
    BinaryDataFactory: BundledFiles,
    useWorkerFetch: false,
    disableWorkerRendering: true,
    verbosity: 0,
  }).promise;
  const width = document.documentElement.clientWidth;
  const ratio = window.devicePixelRatio || 1;
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    pages.appendChild(canvas);
    await page.render({ canvas, viewport }).promise;
    post({ type: 'progress' });
  }
  post({ type: 'ready', pages: pdf.numPages });
} catch {
  pages.textContent = '';
  post({ type: 'error' });
}
})();
`;

const STYLE = 'html,body{margin:0;padding:0;background:#d9d9d9}canvas{display:block;width:100%;margin:0 0 8px;background:#fff}';

/**
 * The CSP. Scripts: only the three inline scripts, by hash (a script injected any other way does not run), and
 * `'wasm-unsafe-eval'`, which lets pdf.js compile its decoders and PostScript functions to WebAssembly (no JS eval;
 * wasm reaches nothing but what pdf.js hands it). No request of any kind: `default-src 'none'` with no `connect-src`,
 * `font-src`, `frame-src` or `media-src`; no worker; images only from `blob:`/`data:`, which pdf.js makes itself.
 */
function policy(pageScriptSha256: string): string {
  return [
    "default-src 'none'",
    `script-src 'sha256-${PDFJS_SCRIPT_SHA256.worker}' 'sha256-${PDFJS_SCRIPT_SHA256.library}' 'sha256-${pageScriptSha256}' 'wasm-unsafe-eval'`,
    "worker-src 'none'",
    'img-src blob: data:',
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** Computed once: the page script never changes while the app runs. */
let pageScriptSha256: string | null = null;

/** The Android PDF page with the bundled pdf.js in it. */
export function pdfjsPage(files: PdfjsFiles): string {
  pageScriptSha256 ??= sha256Base64(PAGE_SCRIPT);
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${attribute(policy(pageScriptSha256))}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">',
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<div id="pages"></div>',
    // Data, not code: a script of this type never runs, and base64 cannot end the element.
    ...files.wasm.map(({ name, base64 }) => `<script type="application/octet-stream" data-file="${attribute(name)}">${base64}</script>`),
    `<script type="module">${files.worker}</script>`,
    `<script type="module">${files.library}</script>`,
    `<script type="module">${PAGE_SCRIPT}</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * What the page said: `progress` (one more page drawn), `ready`, `error`, or null for anything else (ignored; nothing
 * from the page is shown or logged).
 */
export function pageMessage(data: string): 'progress' | 'ready' | 'error' | null {
  try {
    const message: unknown = JSON.parse(data);
    if (typeof message === 'object' && message !== null && 'type' in message) {
      if (message.type === 'progress') return 'progress';
      if (message.type === 'ready') return 'ready';
      if (message.type === 'error') return 'error';
    }
  } catch {
    // Not JSON: ignored.
  }
  return null;
}

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function utf8(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    } else {
      bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    }
  }
  return bytes;
}

function base64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += BASE64_ALPHABET[(chunk >> 18) & 63] + BASE64_ALPHABET[(chunk >> 12) & 63];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[(chunk >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? BASE64_ALPHABET[chunk & 63] : '=';
  }
  return out;
}

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

/** SHA-256 of the UTF-8 text, base64 (as a CSP `'sha256-…'` source wants it). Only for the page's own inline script. */
export function sha256Base64(text: string): string {
  const bytes = utf8(text);
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (const word of [Math.floor(bitLength / 0x100000000), bitLength >>> 0]) {
    bytes.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
  }

  const hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array<number>(64);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const at = offset + i * 4;
      w[i] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => {
      hash[i] = (hash[i] + value) | 0;
    });
  }

  const digest: number[] = [];
  for (const word of hash) {
    digest.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
  }
  return base64(digest);
}
