import * as Device from 'expo-device';

import { deviceName } from '../deviceName';

describe('deviceName', () => {
  it('names the token after the phone model, with a fallback', () => {
    const model = jest.replaceProperty(Device, 'modelName', 'iPhone 15');
    expect(deviceName()).toBe('iPhone 15');
    model.replaceValue(null);
    expect(deviceName()).toBe('Truck Log mobile');
  });
});
