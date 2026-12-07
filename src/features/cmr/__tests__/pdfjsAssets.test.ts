import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { loadPdfjsFiles as loadOnOtherPlatforms } from '@/features/cmr/pdfjsAssets';
import { PDFJS_ASSETS } from '@/features/cmr/pdfjsAssets.android';
import { PDFJS_SCRIPT_SHA256 } from '@/features/cmr/pdfjsPage';

/** The cache directory: the copies expo-asset has made, which a read can find. „Clear cache” empties it. */
const mockCache = new Set<string>();
/** Copies that fail to be made (by file name), for as many attempts as listed. */
const mockCopyFailures: string[] = [];

jest.mock('expo-asset', () => ({ Asset: { fromModule: jest.fn() } }));
jest.mock('expo-file-system', () => {
  const read = (uri: string, how: string) => (mockCache.has(uri) ? Promise.resolve(`${how} of ${uri}`) : Promise.reject(new Error('no such file')));
  class File {
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    text = jest.fn(() => read(this.uri, 'text'));
    base64 = jest.fn(() => read(this.uri, 'base64'));
  }
  return { File };
});
// Each bundled file stands for its own name here, so the test can see which file was read for what.
jest.mock('../../../../assets/pdfjs/pdf.worker.min.mjs.txt', () => 'pdf.worker.min.mjs.txt');
jest.mock('../../../../assets/pdfjs/pdf.min.mjs.txt', () => 'pdf.min.mjs.txt');
jest.mock('../../../../assets/pdfjs/jbig2.wasm', () => 'jbig2.wasm');
jest.mock('../../../../assets/pdfjs/openjpeg.wasm', () => 'openjpeg.wasm');

const ROOT = join(__dirname, '../../../..');
const read = (path: string): Buffer => readFileSync(join(ROOT, path));

type Loader = typeof import('@/features/cmr/pdfjsAssets.android');
interface FakeAsset { localUri: string | null; downloaded: boolean; downloadAsync: jest.Mock<Promise<FakeAsset>> }

/**
 * The Android loader with fresh module state (nothing read yet), and its expo-asset. Each asset behaves as expo-asset's:
 * one object per file; `downloadAsync` copies into the cache unless `downloaded`, which then stays true.
 */
function freshLoader() {
  let loader!: Loader;
  let fromModule!: jest.Mock;
  jest.isolateModules(() => {
    // The loader itself (its imports still get this file's mocks) and the expo-asset mock of the same registry.
    loader = jest.requireActual<Loader>('@/features/cmr/pdfjsAssets.android');
    fromModule = jest.requireMock<{ Asset: { fromModule: jest.Mock } }>('expo-asset').Asset.fromModule;
  });
  const assets = new Map<string, FakeAsset>();
  fromModule.mockImplementation((module: string) => {
    if (!assets.has(module)) {
      const asset: FakeAsset = {
        localUri: null,
        downloaded: false,
        downloadAsync: jest.fn(async () => {
          if (asset.downloaded) return asset;
          const failure = mockCopyFailures.indexOf(module);
          if (failure >= 0) {
            mockCopyFailures.splice(failure, 1);
            throw new Error('copy failed');
          }
          asset.localUri = `file:///cache/${module}`;
          mockCache.add(asset.localUri);
          asset.downloaded = true;
          return asset;
        }),
      };
      assets.set(module, asset);
    }
    return assets.get(module);
  });
  const copies = () => [...assets.values()].reduce((count, asset) => count + asset.downloadAsync.mock.calls.length, 0);
  return { loadPdfjsFiles: loader.loadPdfjsFiles, fromModule, copies };
}

const FILES = {
  worker: 'text of file:///cache/pdf.worker.min.mjs.txt',
  library: 'text of file:///cache/pdf.min.mjs.txt',
  wasm: [
    { name: 'jbig2.wasm', base64: 'base64 of file:///cache/jbig2.wasm' },
    { name: 'openjpeg.wasm', base64: 'base64 of file:///cache/openjpeg.wasm' },
  ],
};

beforeEach(() => {
  mockCache.clear();
  mockCopyFailures.length = 0;
});

describe('loadPdfjsFiles (Android)', () => {
  it('reads the bundled pdf.js scripts as text and the decoders as base64, from the app bundle', async () => {
    const { loadPdfjsFiles } = freshLoader();

    await expect(loadPdfjsFiles()).resolves.toEqual(FILES);
  });

  it('reads the files only once: a second open uses what the first read', async () => {
    const { loadPdfjsFiles, fromModule, copies } = freshLoader();
    const first = await loadPdfjsFiles();
    const calls = { fromModule: fromModule.mock.calls.length, copies: copies() };

    // Even with the copies gone from the cache, nothing is read again.
    mockCache.clear();
    await expect(loadPdfjsFiles()).resolves.toBe(first);
    expect(fromModule.mock.calls.length).toBe(calls.fromModule);
    expect(copies()).toBe(calls.copies);
  });

  it('copies a file again when its copy is gone from the cache (Android „Clear cache” while the app runs)', async () => {
    const { loadPdfjsFiles } = freshLoader();
    // A first open fails after the copies were made (one copy fails); then the cache is cleared.
    mockCopyFailures.push('jbig2.wasm', 'jbig2.wasm');
    await expect(loadPdfjsFiles()).rejects.toThrow();
    mockCache.clear();

    // expo-asset still marks the other three as downloaded, at paths that no longer exist: they are copied again.
    await expect(loadPdfjsFiles()).resolves.toEqual(FILES);
  });

  it('tries a failing file once more before failing: a first failure then a success is a success', async () => {
    const { loadPdfjsFiles } = freshLoader();
    mockCopyFailures.push('pdf.min.mjs.txt');

    await expect(loadPdfjsFiles()).resolves.toEqual(FILES);
  });

  it('never keeps a failure: the next open reads again', async () => {
    const { loadPdfjsFiles, copies } = freshLoader();
    mockCopyFailures.push('pdf.min.mjs.txt', 'pdf.min.mjs.txt');

    await expect(loadPdfjsFiles()).rejects.toThrow('copy failed');
    const afterFailure = copies();

    await expect(loadPdfjsFiles()).resolves.toEqual(FILES);
    expect(copies()).toBeGreaterThan(afterFailure);
  });

  it('fails when a file has no local copy after the download, twice', async () => {
    const { loadPdfjsFiles, fromModule } = freshLoader();
    const real = fromModule.getMockImplementation()!;
    fromModule.mockImplementation((module: string) => {
      const asset = real(module);
      if (module === 'openjpeg.wasm') asset.downloadAsync.mockImplementation(async () => asset);
      return asset;
    });

    await expect(loadPdfjsFiles()).rejects.toThrow('pdf.js file not available');
  });
});

describe('loadPdfjsFiles (every other platform)', () => {
  it('has no pdf.js and fails (iOS shows a PDF natively and never asks)', async () => {
    await expect(loadOnOtherPlatforms()).rejects.toThrow('pdf.js is bundled only for Android');
  });

  it('keeps the iOS bundle free of pdf.js: only the Android loader requires assets/pdfjs, and only tests name it', () => {
    const sources = (readdirSync(join(ROOT, 'src'), { recursive: true }) as string[]).filter((path) => /\.tsx?$/.test(path)).sort();
    const reaching = sources.filter((path) => /require\('[^']*assets\/pdfjs\/|['"][^'"]*pdfjsAssets\.android['"]/.test(read(`src/${path}`).toString('utf8')));

    expect(reaching).toEqual(['features/cmr/__tests__/pdfjsAssets.test.ts', 'features/cmr/pdfjsAssets.android.ts']);
  });
});

describe('the bundled pdf.js files', () => {
  it.each(PDFJS_ASSETS)('$asset is pdfjs-dist’s $source, byte for byte (npm run vendor:pdfjs)', ({ asset, source }) => {
    expect(read(asset).equals(read(`node_modules/pdfjs-dist/${source}`))).toBe(true);
  });

  it('are the files the vendor script copies', () => {
    const { FILES: copied } = jest.requireActual<{ FILES: unknown }>('../../../../scripts/vendor-pdfjs.js');

    expect(copied).toEqual(PDFJS_ASSETS);
  });

  it('are the legacy build (older Android WebViews) of the exact pdfjs-dist version in package.json', () => {
    const project = JSON.parse(read('package.json').toString('utf8')) as { devDependencies: Record<string, string> };
    const installed = JSON.parse(read('node_modules/pdfjs-dist/package.json').toString('utf8')) as { version: string };
    const library = read('assets/pdfjs/pdf.min.mjs.txt').toString('utf8');

    expect(project.devDependencies['pdfjs-dist']).toBe(installed.version);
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
