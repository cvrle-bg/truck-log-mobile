import type { AndroidSymbol, SFSymbol } from 'expo-symbols';

/**
 * One app icon name → the native glyph per platform: an SF Symbol on iOS and a Material Symbol on Android
 * (the same names `NativeTabs.Trigger.Icon` takes as `sf` / `md`). Icons stay neutral; color is for meaning only.
 */
export const icons = {
  truck: { ios: 'truck.box', android: 'local_shipping' },
  calendar: { ios: 'calendar', android: 'event' },
  pause: { ios: 'pause.circle', android: 'pause_circle' },
  play: { ios: 'play.circle', android: 'play_circle' },
  more: { ios: 'ellipsis.circle', android: 'more_horiz' },
  check: { ios: 'checkmark.circle.fill', android: 'check_circle' },
  phone: { ios: 'phone', android: 'phone' },
  map: { ios: 'map', android: 'map' },
  doc: { ios: 'doc.text', android: 'description' },
  camera: { ios: 'camera', android: 'photo_camera' },
  bell: { ios: 'bell', android: 'notifications' },
  building: { ios: 'building.2', android: 'business' },
  inbox: { ios: 'tray', android: 'inbox' },
  gear: { ios: 'gearshape', android: 'settings' },
  eu: { ios: 'globe.europe.africa', android: 'public' },
  close: { ios: 'xmark', android: 'close' },
  eye: { ios: 'eye', android: 'visibility' },
  eyeOff: { ios: 'eye.slash', android: 'visibility_off' },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'warning' },
  pencil: { ios: 'pencil', android: 'edit' },
  trash: { ios: 'trash', android: 'delete' },
} as const satisfies Record<string, { ios: SFSymbol; android: AndroidSymbol }>;

export type IconName = keyof typeof icons;
