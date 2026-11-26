import { Platform, PlatformColor, useColorScheme, type ColorValue } from 'react-native';

export type Scheme = 'light' | 'dark';

/** Semantic colors. Neutral by default; `success` / `danger` only where the color carries meaning. */
export interface Palette {
  background: ColorValue;
  groupedBackground: ColorValue;
  card: ColorValue;
  text: ColorValue;
  secondaryText: ColorValue;
  separator: ColorValue;
  border: ColorValue;
  tint: ColorValue;
  onTint: ColorValue;
  success: ColorValue;
  danger: ColorValue;
  /** Banner surface for toasts. */
  banner: ColorValue;
}

const ios: Palette = {
  background: PlatformColor('systemBackground'),
  groupedBackground: PlatformColor('systemGroupedBackground'),
  card: PlatformColor('secondarySystemGroupedBackground'),
  text: PlatformColor('label'),
  secondaryText: PlatformColor('secondaryLabel'),
  separator: PlatformColor('separator'),
  border: PlatformColor('opaqueSeparator'),
  tint: PlatformColor('systemBlue'),
  onTint: '#FFFFFF',
  success: PlatformColor('systemGreen'),
  danger: PlatformColor('systemRed'),
  banner: PlatformColor('tertiarySystemBackground'),
};

/** Material 3 baseline roles. */
const android: Record<Scheme, Palette> = {
  light: {
    background: '#FEF7FF', groupedBackground: '#F3EDF7', card: '#FFFFFF', text: '#1D1B20', secondaryText: '#49454F',
    separator: '#CAC4D0', border: '#79747E', tint: '#6750A4', onTint: '#FFFFFF', success: '#1E7B34', danger: '#B3261E', banner: '#322F35',
  },
  dark: {
    background: '#141218', groupedBackground: '#1D1B20', card: '#2B2930', text: '#E6E0E9', secondaryText: '#CAC4D0',
    separator: '#49454F', border: '#938F99', tint: '#D0BCFF', onTint: '#381E72', success: '#7DDA8F', danger: '#F2B8B5', banner: '#E6E0E9',
  },
};

/** The palette for an OS and color scheme. iOS colors are dynamic system colors, so they follow the scheme themselves. */
export function palette(os: string, scheme: Scheme): Palette {
  return os === 'ios' ? ios : android[scheme];
}

export function useScheme(): Scheme {
  return useColorScheme() === 'dark' ? 'dark' : 'light';
}

/** The palette for the running OS, following the system light / dark setting. */
export function useColors(): Palette {
  return palette(Platform.OS, useScheme());
}
