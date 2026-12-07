import { createHash } from 'crypto';
import { Asset } from 'expo-asset';
import { readFileSync } from 'fs';
import { join } from 'path';

import { loadPdfjsFiles, PDFJS_ASSETS } from '@/features/cmr/pdfjsAssets';
import { PDFJS_SCRIPT_SHA256 } from '@/features/cmr/pdfjsPage';

jest.mock('expo-asset', () => ({ Asset: { fromModule: jest.fn() } }));
// Each bundled file stands for its own name here, so the test can see which file was read for what.
jest.mock('../../../../assets/pdfjs/pdf.worker.min.mjs.txt', () => 'pdf.worker.min.mjs.txt');
jest.mock('../../../../assets/pdfjs/pdf.min.mjs.txt', () => 'pdf.min.mjs.txt');
jest.mock('../../../../assets/pdfjs/jbig2.wasm', () => 'jbig2.wasm');
jest.mock('../../../../assets/pdfjs/openjpeg.wasm', () => 'openjpeg.wasm');

const ROOT = join(__dirname, '../../../..');
const read = (path: string): Buffer => readFileSync(join(ROOT, path));

/** `Asset.fromModule(name)` downloads to `file:///cache/<name>`, or fails for the names given. */
function assetsAt(failing: string[] = [], withoutUri: string[] = []) {
  jest.mocked(Asset.fromModule).mockImplementation((module) => {
    const name = String(module);
    const asset: { localUri: string | null; downloadAsync: () => Promise<unknown> } = {
      localUri: null,
      downloadAsync: jest.fn(() => {
        if (failing.includes(name)) return Promise.reject(new Error('copy failed'));
        asset.localUri = withoutUri.includes(name) ? null : `file:///cache/${name}`;
        return Promise.resolve(asset);
      }),
    };
    return asset as unknown as Asset;
  });
}

describe('loadPdfjsFiles', () => {
  it('reads the bundled pdf.js scripts as text and the decoders as base64, from the app bundle', async () => {
    assetsAt();

    // The File mock (jest.setup.ts) answers `text of <uri>` and `base64 of <uri>`.
    await expect(loadPdfjsFiles()).resolves.toEqual({
      worker: 'text of file:///cache/pdf.worker.min.mjs.txt',
      library: 'text of file:///cache/pdf.min.mjs.txt',
      wasm: [
        { name: 'jbig2.wasm', base64: 'base64 of file:///cache/jbig2.wasm' },
        { name: 'openjpeg.wasm', base64: 'base64 of file:///cache/openjpeg.wasm' },
      ],
    });
  });

  it('fails when a file cannot be copied out of the bundle', async () => {
    assetsAt(['pdf.min.mjs.txt']);

    await expect(loadPdfjsFiles()).rejects.toThrow();
  });

  it('fails when a file has no local copy after the download', async () => {
    assetsAt([], ['jbig2.wasm']);

    await expect(loadPdfjsFiles()).rejects.toThrow();
  });
});

describe('the bundled pdf.js files', () => {
  it.each(PDFJS_ASSETS)('$asset is pdfjs-dist’s $source, byte for byte (update both together)', ({ asset, source }) => {
    expect(read(asset).equals(read(`node_modules/pdfjs-dist/${source}`))).toBe(true);
  });

  it('are the legacy build (older Android WebViews) at the version in package.json', () => {
    const installed = JSON.parse(read('node_modules/pdfjs-dist/package.json').toString('utf8')) as { version: string };
    const library = read('assets/pdfjs/pdf.min.mjs.txt').toString('utf8');

    expect(PDFJS_ASSETS.every(({ source }) => source.startsWith('legacy/build/') || source.startsWith('wasm/'))).toBe(true);
    expect(library).toContain(`"${installed.version}"`);
  });

  it('have the SHA-256 pinned in the page CSP, so the WebView runs these exact scripts or nothing', () => {
    expect(PDFJS_SCRIPT_SHA256.worker).toBe(createHash('sha256').update(read('assets/pdfjs/pdf.worker.min.mjs.txt')).digest('base64'));
    expect(PDFJS_SCRIPT_SHA256.library).toBe(createHash('sha256').update(read('assets/pdfjs/pdf.min.mjs.txt')).digest('base64'));
  });

  it('are safe to put inside a <script> element and set the globals the page uses', () => {
    const bytes = [read('assets/pdfjs/pdf.worker.min.mjs.txt'), read('assets/pdfjs/pdf.min.mjs.txt')];
    const [worker, library] = bytes.map((file) => file.toString('utf8'));

    bytes.forEach((file, i) => {
      const script = [worker, library][i];
      expect(script).not.toMatch(/<\/script|<!--/i);
      // The CSP hash is of the text as the page parses it: valid UTF-8 without a BOM, and no carriage returns or NULs
      // that the parser would change.
      expect(Buffer.from(script, 'utf8').equals(file)).toBe(true);
      expect(script.charCodeAt(0)).not.toBe(0xfeff);
      expect(script).not.toMatch(/[\r\0]/);
    });
    expect(worker).toContain('globalThis.pdfjsWorker=');
    expect(library).toContain('globalThis.pdfjsLib=');
  });
});
