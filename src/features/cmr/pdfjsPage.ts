import type { Pdfjs } from '@/api/types';

/**
 * The Android PDF page: an HTML document that runs the server's pdf.js only after checking its pinned hashes, then waits
 * for the CMR (base64) by message and draws every page on a canvas. The page never carries the file itself.
 *
 * pdf.js loading: the module comes from `<script type="module" integrity>` (the browser refuses it on a hash mismatch);
 * the inline script waits for that tag's `load` and only then calls `import(module_url)`, which takes the already verified
 * module from the module map (no second, unchecked fetch). The worker is fetched, its SHA-384 compared with the pin, and
 * only then started from a blob of the very bytes that were checked.
 */

/**
 * An `https:` URL of plain characters only (no quotes, spaces, credentials or markup), so it is safe in HTML and JS.
 * The only port allowed is an explicit `:443`, dropped from the origin (the WebView reports the plain origin).
 */
const HTTPS_URL = /^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::443)?(?:\/[A-Za-z0-9._~%/-]*)?(?:\?[A-Za-z0-9._~%=&-]*)?$/i;
/** A SHA-384 in base64: exactly 64 characters, no padding. */
const SHA384_BASE64 = /^[A-Za-z0-9+/]{64}$/;

function httpsOrigin(url: string): string | null {
  const match = HTTPS_URL.exec(url);
  return match ? `https://${match[1].toLowerCase()}` : null;
}

/** The origins of usable pins, or null when a URL is not `https:` (default port) or a hash is not a base64 SHA-384. */
function readPins(pdfjs: Pdfjs): { module: string; worker: string } | null {
  const module = httpsOrigin(pdfjs.module_url);
  const worker = httpsOrigin(pdfjs.worker_url);
  if (!module || !worker || !SHA384_BASE64.test(pdfjs.module_sha384) || !SHA384_BASE64.test(pdfjs.worker_sha384)) {
    return null;
  }
  return { module, worker };
}

/** The page's origin (the pdf.js module's origin), or null when the pins cannot be used and no page may be built. */
export function pdfjsOrigin(pdfjs: Pdfjs): string | null {
  return readPins(pdfjs)?.module ?? null;
}

function attribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The inline script; its exact text is hashed into the CSP. Plain ASCII, no template literals in the page code. */
function inlineScript(pdfjs: Pdfjs): string {
  const pins = JSON.stringify({ module: pdfjs.module_url, worker: pdfjs.worker_url, workerSha384: pdfjs.worker_sha384 }).replace(/</g, '\\u003c');
  return `
(async () => {
  const pins = ${pins};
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
  const loaded = new Promise((resolve, reject) => {
    const tag = document.getElementById('pdfjs');
    tag.addEventListener('load', resolve, { once: true });
    tag.addEventListener('error', reject, { once: true });
  });
  loaded.catch(() => undefined);
  const toBase64 = (bytes) => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
    return btoa(text);
  };
  try {
    const response = await fetch(pins.worker, { credentials: 'omit', cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw new Error('worker');
    const worker = await response.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-384', worker);
    if (toBase64(new Uint8Array(digest)) !== pins.workerSha384) throw new Error('worker');
    await loaded;
    const pdfjsLib = await import(pins.module);
    pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([worker], { type: 'text/javascript' })), { type: 'module' });
    const data = await file;
    if (typeof data !== 'string') throw new Error('file');
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const pdf = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 }).promise;
    const width = document.documentElement.clientWidth;
    const ratio = window.devicePixelRatio || 1;
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * ratio });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      pages.appendChild(canvas);
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
      post({ type: 'progress' });
    }
    post({ type: 'ready', pages: pdf.numPages });
  } catch {
    pages.textContent = '';
    post({ type: 'error' });
  }
})();
`;
}

const STYLE = 'html,body{margin:0;padding:0;background:#d9d9d9}canvas{display:block;width:100%;margin:0 0 8px;background:#fff}';

/**
 * The Android PDF page for these pins. Throws for pins that are not `https:` URLs and base64 hashes: check
 * `pdfjsOrigin` first and show the error state instead.
 */
export function pdfjsPage(pdfjs: Pdfjs): string {
  const origins = readPins(pdfjs);
  if (!origins) {
    throw new Error('pdfjs pins are not usable');
  }
  const script = inlineScript(pdfjs);
  const policy = [
    "default-src 'none'",
    `script-src ${origins.module} 'sha256-${sha256Base64(script)}'`,
    'worker-src blob:',
    `connect-src ${origins.worker}`,
    'img-src blob: data:',
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${attribute(policy)}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">',
    `<style>${STYLE}</style>`,
    `<script type="module" id="pdfjs" src="${attribute(pdfjs.module_url)}" integrity="sha384-${pdfjs.module_sha384}" crossorigin="anonymous"></script>`,
    '</head>',
    '<body>',
    '<div id="pages"></div>',
    `<script>${script}</script>`,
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
