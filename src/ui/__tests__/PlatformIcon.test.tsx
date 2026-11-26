import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { icons } from '@/ui/icons';
import { PlatformIcon, symbolName } from '@/ui/PlatformIcon';

const originalOS = Platform.OS;

function setOS(os: typeof Platform.OS): void {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

describe('PlatformIcon', () => {
  afterEach(() => setOS(originalOS));

  it('asks for the SF Symbol on iOS', async () => {
    setOS('ios');
    await render(<PlatformIcon name="truck" size={30} color="#123456" />);

    const symbol = screen.getByTestId('symbol-view');
    expect(symbol.props.name).toBe('truck.box');
    expect(symbol.props.size).toBe(30);
    expect(symbol.props.tintColor).toBe('#123456');
  });

  it('asks for the Material Symbol on Android', async () => {
    setOS('android');
    await render(<PlatformIcon name="truck" />);

    expect(screen.getByTestId('symbol-view').props.name).toEqual({ android: 'local_shipping' });
  });

  it('maps every icon to an iOS and an Android glyph', () => {
    for (const name of Object.keys(icons) as (keyof typeof icons)[]) {
      expect(symbolName(name, 'ios')).toBe(icons[name].ios);
      expect(symbolName(name, 'android')).toEqual({ android: icons[name].android });
    }
    expect(symbolName('eu', 'ios')).toBe('globe.europe.africa');
    expect(symbolName('eu', 'android')).toEqual({ android: 'public' });
  });
});
