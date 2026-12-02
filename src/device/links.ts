import { Linking } from 'react-native';

import { log } from '@/log/logger';

/** A link could not be opened. Carries only the URL scheme: the URL itself may hold a phone number, coordinates or an address. */
export class LinkOpenError extends Error {
  constructor(scheme: string) {
    super(`Could not open a ${scheme} link`);
    this.name = 'LinkOpenError';
  }
}

/** `Linking.openURL` that, on failure, logs the scheme and the error type (never the URL or its message) and throws a `LinkOpenError`. */
export async function openUrl(url: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch (e) {
    const scheme = url.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase() ?? 'unknown';
    const failure = new LinkOpenError(scheme);
    log.error({
      source: 'os',
      area: 'device.link',
      message: 'link could not be opened',
      attributes: { scheme },
      error: { type: e instanceof Error ? e.name : typeof e, message: 'link open failed' },
      cause: failure,
    });
    throw failure;
  }
}

/** Opens the dialer with the number filled in (the driver still presses call). */
export async function callNumber(phone: string): Promise<void> {
  await openUrl(`tel:${phone.replace(/[^\d+]/g, '')}`);
}

/** Whether a link from the server may be opened: `https://` only (plain `http://` in development). */
export function isOpenableLink(url: string): boolean {
  return url.startsWith('https://') || (__DEV__ && url.startsWith('http://'));
}

/**
 * Opens a web link or document (the CMR) in the system's default app. Anything that is not a web link — an app
 * scheme such as `trucklog://`, `sms:`, `intent:` or an empty URL — is refused with an error, never opened.
 */
export async function openLink(url: string): Promise<void> {
  if (!isOpenableLink(url)) {
    throw new Error('Refused to open a link that is not https.');
  }
  await openUrl(url);
}
