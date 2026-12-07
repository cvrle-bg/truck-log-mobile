import type { PdfjsFiles } from './pdfjsPage';

/**
 * Every platform but Android (Metro picks `pdfjsAssets.android.ts` there): no pdf.js is bundled, so the iOS app does
 * not carry its 2 MiB. iOS shows a PDF natively and never calls this; if something did, it fails like an unreadable
 * file (the viewer's error state with „Try again”).
 */
export function loadPdfjsFiles(): Promise<PdfjsFiles> {
  return Promise.reject(new Error('pdf.js is bundled only for Android'));
}
