import { createHash } from 'crypto';

import type { Pdfjs } from '@/api/types';
import { pageMessage, pdfjsOrigin, pdfjsPage, sha256Base64 } from '@/features/cmr/pdfjsPage';

const PDFJS: Pdfjs = {
  module_url: 'https://api.example.com/vendor/pdfjs/build/pdf.min.mjs',
  worker_url: 'https://api.example.com/vendor/pdfjs/build/pdf.worker.min.mjs',
  module_sha384: 'oqVuAfXRKap7fdgcCY5uykM6+R9GqQ8K/uxy9rx7HNQlGYl1kPzQho1wx4JwY8wC',
  worker_sha384: 'Xm2Y/7p+L4r0vB3aT1cQe9WdZk8sHnJ5uF6gR2yE0iO3wA7bC4xD1fG9hK2lM5nP',
};

/** The page's inline script: the one `<script>` without attributes. */
function inlineScript(html: string): string {
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!match) throw new Error('no inline script');
  return match[1];
}

function csp(html: string): string {
  const match = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  if (!match) throw new Error('no CSP');
  return match[1];
}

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
  it('loads the module only with its pinned sha384 and checks the worker hash before using it', () => {
    const html = pdfjsPage(PDFJS);

    expect(html).toContain(`<script type="module" id="pdfjs" src="${PDFJS.module_url}" integrity="sha384-${PDFJS.module_sha384}" crossorigin="anonymous"></script>`);
    const script = inlineScript(html);
    expect(script).toContain("crypto.subtle.digest('SHA-384'");
    expect(script).toContain(JSON.stringify(PDFJS.worker_sha384));
    expect(script).toContain(JSON.stringify(PDFJS.worker_url));
    expect(script).toContain('workerPort = new Worker(');
    // The hash check comes before the worker is created.
    expect(script.indexOf("crypto.subtle.digest('SHA-384'")).toBeLessThan(script.indexOf('workerPort = new Worker('));
  });

  it('never carries a PDF: the file comes later by message', () => {
    const html = pdfjsPage(PDFJS);

    expect(html).not.toContain('data:application/pdf');
    expect(html).not.toContain('JVBER');
    expect(inlineScript(html)).toContain("document.addEventListener('message'");
  });

  it('has a CSP that allows only the module origin and the hash of its own inline script', () => {
    const html = pdfjsPage(PDFJS);
    const hash = createHash('sha256').update(inlineScript(html), 'utf8').digest('base64');

    expect(csp(html)).toBe(
      `default-src 'none'; script-src https://api.example.com 'sha256-${hash}'; worker-src blob:; connect-src https://api.example.com; img-src blob: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`,
    );
    // The CSP comes before any script.
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'));
  });

  it('allows the worker origin for the worker fetch when it differs from the module origin', () => {
    const html = pdfjsPage({ ...PDFJS, worker_url: 'https://static.example.com/pdf.worker.min.mjs' });

    expect(csp(html)).toContain('connect-src https://static.example.com;');
  });

  it('reports each drawn page and never throws when the bridge to the app is missing', () => {
    const script = inlineScript(pdfjsPage(PDFJS));

    expect(script).toContain("post({ type: 'progress' })");
    expect(script).toContain('if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(');
  });

  it('refuses to build a page from values that are not https URLs or base64', () => {
    expect(() => pdfjsPage({ ...PDFJS, module_url: 'http://api.example.com/pdf.min.mjs' })).toThrow();
    expect(() => pdfjsPage({ ...PDFJS, module_sha384: 'abc"><script>' })).toThrow();
  });
});

describe('pdfjsOrigin', () => {
  it('is the module origin for usable pins', () => {
    expect(pdfjsOrigin(PDFJS)).toBe('https://api.example.com');
  });

  it('drops an explicit :443 (the plain origin is what the WebView reports)', () => {
    expect(pdfjsOrigin({ ...PDFJS, module_url: 'https://API.example.com:443/vendor/pdf.min.mjs' })).toBe('https://api.example.com');
    expect(pdfjsPage({ ...PDFJS, worker_url: 'https://api.example.com:443/pdf.worker.min.mjs' })).toContain('connect-src https://api.example.com;');
  });

  it.each<[string, Partial<Pdfjs>]>([
    ['a module URL on another port', { module_url: 'https://api.example.com:8443/pdf.min.mjs' }],
    ['a worker URL on another port', { worker_url: 'https://api.example.com:8443/pdf.worker.min.mjs' }],
    ['a short hash', { module_sha384: 'oqVuAfXRKap7fdgcCY5uykM6' }],
    ['a 65-character hash', { worker_sha384: `${PDFJS.worker_sha384}A` }],
    ['a padded hash', { worker_sha384: `${PDFJS.worker_sha384.slice(0, 62)}==` }],
    ['an empty module URL (the mock)', { module_url: '' }],
    ['an http module URL', { module_url: 'http://api.example.com/pdf.min.mjs' }],
    ['an http worker URL', { worker_url: 'http://api.example.com/pdf.worker.min.mjs' }],
    ['a javascript: URL', { module_url: 'javascript:alert(1)' }],
    ['a URL with a quote', { module_url: 'https://api.example.com/pdf.min.mjs"onload="x' }],
    ['a URL with credentials', { module_url: 'https://user:pass@api.example.com/pdf.min.mjs' }],
    ['a URL with a space', { worker_url: 'https://api.example.com/pdf worker.mjs' }],
    ['a hash with a quote', { module_sha384: 'abc"def' }],
    ['a worker hash with a quote', { worker_sha384: 'abc"def' }],
    ['an empty hash', { worker_sha384: '' }],
  ])('is null for %s', (_name, change) => {
    expect(pdfjsOrigin({ ...PDFJS, ...change })).toBeNull();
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
