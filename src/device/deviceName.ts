import * as Device from 'expo-device';

/** How the token is named on the server's list of the driver's devices: the phone model, e.g. „iPhone 15”. */
export function deviceName(): string {
  return Device.modelName ?? 'Truck Log mobile';
}
