import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { ActionSheetIOS, Alert, Platform } from 'react-native';

import type { LocalFile } from '@/api/types';
import { t } from '@/i18n/t';
import { toast } from '@/ui/toast';

/** Longest edge of an uploaded CMR photo, in pixels: readable, but small enough for a mobile connection. */
export const CMR_MAX_EDGE = 1600;
const JPEG_QUALITY = 0.8;

type CmrSource = 'camera' | 'library' | 'pdf';

const SOURCES: Array<{ source: CmrSource; label: string }> = [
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

/** A photo shrunk to `CMR_MAX_EDGE` and saved as JPEG; the untouched original when the resize fails. */
async function shrinkPhoto(asset: ImagePicker.ImagePickerAsset): Promise<LocalFile> {
  const baseName = (asset.fileName ?? 'cmr').replace(/\.[^.]+$/, '');
  try {
    let context = ImageManipulator.manipulate(asset.uri);
    if (Math.max(asset.width, asset.height) > CMR_MAX_EDGE) {
      context = asset.width >= asset.height ? context.resize({ width: CMR_MAX_EDGE }) : context.resize({ height: CMR_MAX_EDGE });
    }
    const saved = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
    return { uri: saved.uri, name: `${baseName}.jpg`, mime: 'image/jpeg' };
  } catch {
    return { uri: asset.uri, name: asset.fileName ?? 'cmr.jpg', mime: asset.mimeType ?? 'image/jpeg' };
  }
}

async function pickPhoto(source: 'camera' | 'library'): Promise<LocalFile | null> {
  if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    toast(t('Camera access is off. Allow it in Settings to photograph the CMR.'), 'error');
    return null;
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? null : result.assets[0];
  return asset ? shrinkPhoto(asset) : null;
}

async function pickPdf(): Promise<LocalFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
  const asset = result.canceled ? null : result.assets[0];
  return asset ? { uri: asset.uri, name: asset.name, mime: asset.mimeType ?? 'application/pdf' } : null;
}

/**
 * Lets the driver attach the signed CMR: asks where from (camera, photo library or a PDF), then returns the
 * file — photos shrunk to ~1600 px — or `null` when the driver cancels at any step.
 */
export async function pickCmr(): Promise<LocalFile | null> {
  const source = await chooseSource();
  if (source === null) {
    return null;
  }
  return source === 'pdf' ? pickPdf() : pickPhoto(source);
}
