import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

import type { PdfjsFiles } from './pdfjsPage';

/**
 * Android only (Metro picks this file over `pdfjsAssets.ts` for Android; the iOS bundle never sees it or its assets).
 *
 * The pdf.js that ships inside the app (Android CMR viewer): pdfjs-dist's legacy build — it polyfills what older
 * Android System WebViews lack — copied into `assets/pdfjs/` byte for byte by `npm run vendor:pdfjs` (a test checks it
 * against `node_modules`). The scripts are `.txt` and the decoders `.wasm` assets (`metro.config.js`), so Metro copies
 * them into the app as files: nothing is fetched from a server. `asset` / `source` are paths from the project root and
 * from pdfjs-dist; `scripts/vendor-pdfjs.js` copies the same list (tested).
 */
export const PDFJS_ASSETS = [
  { asset: 'assets/pdfjs/pdf.worker.min.mjs.txt', source: 'legacy/build/pdf.worker.min.mjs' },
  { asset: 'assets/pdfjs/pdf.min.mjs.txt', source: 'legacy/build/pdf.min.mjs' },
  { asset: 'assets/pdfjs/jbig2.wasm', source: 'wasm/jbig2.wasm' },
  { asset: 'assets/pdfjs/openjpeg.wasm', source: 'wasm/openjpeg.wasm' },
] as const;

/* eslint-disable @typescript-eslint/no-require-imports -- Metro bundles an asset only through a static `require`; the
   Expo lint config allows it for image and font types, not for the `.txt`/`.wasm` assets added in metro.config.js. */
const WORKER = require('../../../assets/pdfjs/pdf.worker.min.mjs.txt');
const LIBRARY = require('../../../assets/pdfjs/pdf.min.mjs.txt');
/** pdf.js 6 decodes CCITT fax and JBIG2 (black-and-white scans) and JPEG 2000 only with these. */
const DECODERS = [
  { name: 'jbig2.wasm', module: require('../../../assets/pdfjs/jbig2.wasm') },
  { name: 'openjpeg.wasm', module: require('../../../assets/pdfjs/openjpeg.wasm') },
];
/* eslint-enable @typescript-eslint/no-require-imports */

/** The files after the first read that worked: they never change while the app runs. A failure is never kept. */
let loaded: PdfjsFiles | null = null;

/** Copies the file out of the app bundle into the cache (expo-asset), if not there yet, and reads it. */
async function readCopy(asset: Asset, as: 'text' | 'base64'): Promise<string> {
  await asset.downloadAsync();
  if (!asset.localUri) {
    throw new Error('pdf.js file not available');
  }
  const file = new File(asset.localUri);
  return as === 'text' ? file.text() : file.base64();
}

/**
 * One bundled file. If it cannot be read, its copy in the cache may be gone (Android „Clear cache” while the app runs)
 * while expo-asset still marks it downloaded and hands out the old path: forget the copy and make it again, once.
 */
async function read(module: number, as: 'text' | 'base64'): Promise<string> {
  const asset = Asset.fromModule(module);
  try {
    return await readCopy(asset, as);
  } catch {
    asset.downloaded = false;
    asset.localUri = null;
    return readCopy(asset, as);
  }
}

/**
 * The bundled pdf.js for the page: the scripts as text, the decoders as base64. Read once, then kept; rejects if any
 * file fails twice (the next call tries again).
 */
export async function loadPdfjsFiles(): Promise<PdfjsFiles> {
  if (loaded) {
    return loaded;
  }
  const [worker, library, wasm] = await Promise.all([
    read(WORKER, 'text'),
    read(LIBRARY, 'text'),
    Promise.all(DECODERS.map(async ({ name, module }) => ({ name, base64: await read(module, 'base64') }))),
  ]);
  loaded = { worker, library, wasm };
  return loaded;
}
