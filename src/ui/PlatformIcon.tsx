import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Platform, type ColorValue } from 'react-native';

import { icons, type IconName } from './icons';
import { useColors } from './theme';

interface PlatformIconProps {
  name: IconName;
  size?: number;
  color?: ColorValue;
}

/** The expo-symbols name for this OS: an SF Symbol on iOS, a Material Symbol on Android. */
export function symbolName(name: IconName, os: string = Platform.OS): SymbolViewProps['name'] {
  return os === 'ios' ? icons[name].ios : { android: icons[name].android };
}

/** A neutral system icon: SF Symbol on iOS, Material Symbol on Android (both through expo-symbols, bundled in Expo Go). */
export function PlatformIcon({ name, size = 22, color }: PlatformIconProps) {
  const colors = useColors();
  return <SymbolView name={symbolName(name)} size={size} tintColor={color ?? colors.secondaryText} accessible={false} />;
}
