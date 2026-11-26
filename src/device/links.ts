import { Linking } from 'react-native';

/** Opens the dialer with the number filled in (the driver still presses call). */
export async function callNumber(phone: string): Promise<void> {
  await Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`);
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
  await Linking.openURL(url);
}
