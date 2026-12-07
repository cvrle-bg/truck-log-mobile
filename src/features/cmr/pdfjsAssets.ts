import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

import type { PdfjsFiles } from './pdfjsPage';

/**
 * The pdf.js that ships inside the app (Android CMR viewer): pdfjs-dist's legacy build — it polyfills what older
 * Android System WebViews lack — copied into `assets/pdfjs/` byte for byte (a test checks it against `node_modules`).
 * The scripts are `.txt` and the decoders `.wasm` assets (`metro.config.js`), so Metro copies them into the app as
 * files: nothing is fetched from a server. `asset` / `source` are paths from the project root and from pdfjs-dist.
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

/** The bundled file on the phone: copied out of the app bundle into the cache (expo-asset), or a failure. */
async function bundled(module: number): Promise<File> {
  const asset = await Asset.fromModule(module).downloadAsync();
  if (!asset.localUri) {
    throw new Error('pdf.js file not available');
  }
  return new File(asset.localUri);
}

/** Reads the bundled pdf.js for one page: the scripts as text, the decoders as base64. Rejects if any file fails. */
export async function loadPdfjsFiles(): Promise<PdfjsFiles> {
  const [worker, library, wasm] = await Promise.all([
    bundled(WORKER).then((file) => file.text()),
    bundled(LIBRARY).then((file) => file.text()),
    Promise.all(DECODERS.map(async ({ name, module }) => ({ name, base64: await (await bundled(module)).base64() }))),
  ]);
  return { worker, library, wasm };
}
