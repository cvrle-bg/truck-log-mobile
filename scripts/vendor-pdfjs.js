/**
 * `npm run vendor:pdfjs`: copies the pdf.js the Android CMR viewer ships from `node_modules/pdfjs-dist` (a
 * devDependency at an exact version) into `assets/pdfjs/`, and prints the SHA-256 of the two scripts to paste into
 * `PDFJS_SCRIPT_SHA256` (src/features/cmr/pdfjsPage.ts). Run it after changing the pdfjs-dist version; the tests fail
 * until the copies and the hashes match the installed package.
 */
const { createHash } = require('crypto');
const { copyFileSync, readFileSync } = require('fs');
const { join } = require('path');

const ROOT = join(__dirname, '..');
const PACKAGE = join(ROOT, 'node_modules/pdfjs-dist');

/** `asset` (from the project root) ← `source` (from pdfjs-dist). The same list as `PDFJS_ASSETS` (tested). */
const FILES = [
  { asset: 'assets/pdfjs/pdf.worker.min.mjs.txt', source: 'legacy/build/pdf.worker.min.mjs' },
  { asset: 'assets/pdfjs/pdf.min.mjs.txt', source: 'legacy/build/pdf.min.mjs' },
  { asset: 'assets/pdfjs/jbig2.wasm', source: 'wasm/jbig2.wasm' },
  { asset: 'assets/pdfjs/openjpeg.wasm', source: 'wasm/openjpeg.wasm' },
];

/** The licenses that go with the copies (kept in the repo, not bundled). */
const LICENSES = ['LICENSE', 'wasm/LICENSE_JBIG2', 'wasm/LICENSE_PDFJS_JBIG2', 'wasm/LICENSE_OPENJPEG', 'wasm/LICENSE_PDFJS_OPENJPEG'];

function sha256(asset) {
  return createHash('sha256').update(readFileSync(join(ROOT, asset))).digest('base64');
}

function vendor() {
  const { version } = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8'));
  for (const { asset, source } of FILES) {
    copyFileSync(join(PACKAGE, source), join(ROOT, asset));
  }
  for (const license of LICENSES) {
    copyFileSync(join(PACKAGE, license), join(ROOT, 'assets/pdfjs', license.split('/').pop()));
  }
  console.log(`Copied pdfjs-dist ${version} into assets/pdfjs/. Paste into PDFJS_SCRIPT_SHA256 (src/features/cmr/pdfjsPage.ts):`);
  console.log(`  worker: '${sha256(FILES[0].asset)}',`);
  console.log(`  library: '${sha256(FILES[1].asset)}',`);
}

if (require.main === module) {
  vendor();
}

module.exports = { FILES };
