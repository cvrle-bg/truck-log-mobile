import { Linking } from 'react-native';

/** Opens the dialer with the number filled in (the driver still presses call). */
export async function callNumber(phone: string): Promise<void> {
  await Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`);
}

/** Opens a web link or document in the system's default app. */
export async function openLink(url: string): Promise<void> {
  await Linking.openURL(url);
}
