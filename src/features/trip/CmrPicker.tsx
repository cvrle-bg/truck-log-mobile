import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { ActionSheetIOS, Alert, Platform } from 'react-native';

import type { LocalFile } from '@/api/types';
import { t } from '@/i18n/t';
import { toast } from '@/ui/toast';
import { log } from '@/log/logger';

/** Longest edge of an uploaded CMR photo, in pixels: readable, but small enough for a mobile connection. */
export const CMR_MAX_EDGE = 1600;
const JPEG_QUALITY = 0.8;
/** The largest CMR file the server takes (the footer says „up to 10 MB”). */
export const CMR_MAX_BYTES = 10 * 1024 * 1024;

type CmrSource = 'camera' | 'library' | 'pdf';

const SOURCES: { source: CmrSource; label: string }[] = [
  { source: 'camera', label: 'Take a photo' },
  { source: 'library', label: 'Choose from library' },
  { source: 'pdf', label: 'Choose a PDF' },
];

/** iOS action sheet / Android dialog (three buttons is all Android allows; the back button cancels). */
function chooseSource(): Promise<CmrSource | null> {
  const title = t('Attach the signed CMR.');
  return new Promise((resolve) => {
    if (Platform.OS === 'ios') {
      const options = [...SOURCES.map((s) => t(s.label)), t('Cancel')];
      ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: SOURCES.length, title }, (index) =>
        resolve(index < SOURCES.length ? SOURCES[index].source : null),
      );
      return;
    }
    Alert.alert(
      title,
      undefined,
      SOURCES.map((s) => ({ text: t(s.label), onPress: () => resolve(s.source) })),
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
}

/**
 * A photo shrunk to `CMR_MAX_EDGE` and re-saved as JPEG (which also drops its EXIF: GPS, device). When that fails
 * the driver sees an error and nothing is attached — the untouched original (HEIC, maybe over 10 MB, with its
 * location in it) is never uploaded.
 */
async function shrinkPhoto(asset: ImagePicker.ImagePickerAsset): Promise<LocalFile | null> {
  const baseName = (asset.fileName ?? 'cmr').replace(/\.[^.]+$/, '');
  try {
    let context = ImageManipulator.manipulate(asset.uri);
    if (Math.max(asset.width, asset.height) > CMR_MAX_EDGE) {
      context = asset.width >= asset.height ? context.resize({ width: CMR_MAX_EDGE }) : context.resize({ height: CMR_MAX_EDGE });
    }
    const saved = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
    return { uri: saved.uri, name: `${baseName}.jpg`, mime: 'image/jpeg' };
  } catch (e) {
    log.error({ source: 'os', area: 'cmr.prepare', message: 'photo could not be prepared', cause: e });
    toast(t('The photo could not be prepared. Try again.'), 'error');
    return null;
  }
}

async function pickPhoto(source: 'camera' | 'library'): Promise<LocalFile | null> {
  if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    log.warn({ source: 'os', area: 'cmr.camera_permission', message: 'camera permission refused' });
    toast(t('Camera access is off. Allow it in Settings to photograph the CMR.'), 'error');
    return null;
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? null : result.assets[0];
  return asset ? shrinkPhoto(asset) : null;
}

/** A PDF as it is; one over 10 MB is refused here, before a long upload the server would refuse anyway. */
async function pickPdf(): Promise<LocalFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) {
    return null;
  }
  if (asset.size !== undefined && asset.size > CMR_MAX_BYTES) {
    toast(t('The CMR may not be larger than 10 MB.'), 'error');
    return null;
  }
  return { uri: asset.uri, name: asset.name, mime: asset.mimeType ?? 'application/pdf' };
}

/**
 * Lets the driver attach the signed CMR: asks where from (camera, photo library or a PDF), then returns the
 * file — photos shrunk to ~1600 px — or `null` when the driver cancels at any step.
 */
export async function pickCmr(): Promise<LocalFile | null> {
  const source = await chooseSource();
  if (source === null) {
    log.info({ source: 'ui', area: 'cmr.pick', message: 'CMR source not chosen' });
    return null;
  }
  const file = source === 'pdf' ? await pickPdf() : await pickPhoto(source);
  // The kind only: never the file's name or path.
  log.info({ source: 'ui', area: 'cmr.pick', message: file ? 'CMR file picked' : 'CMR pick cancelled', attributes: { from: source, ...(file ? { mime: file.mime } : {}) } });
  return file;
}
