import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';

import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { ActionSheetIOS, Alert, Platform } from 'react-native';

import * as toastModule from '@/ui/toast';

import { CMR_MAX_BYTES, CMR_MAX_EDGE, pickCmr } from '../CmrPicker';

const photo = (width: number, height: number, fileName = 'IMG_1.heic') => ({ canceled: false, assets: [{ uri: `file:///tmp/${fileName}`, width, height, fileName, mimeType: 'image/heic' }] }) as never;

function chooseSheetButton(index: number) {
  return jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_options, callback) => callback(index));
}

function manipulation() {
  const [context] = jest.mocked(ImageManipulator.manipulate).mock.results.map((result) => result.value);
  return context as { resize: jest.Mock };
}

describe('pickCmr on iOS', () => {
  it('lists camera, library and PDF in an action sheet', async () => {
    const sheet = chooseSheetButton(3);

    expect(await pickCmr()).toBeNull();

    expect(sheet.mock.calls[0][0].options).toEqual(['Take a photo', 'Choose from library', 'Choose a PDF', 'Cancel']);
  });

  it('shrinks a landscape camera photo to 1600 px wide and returns it as JPEG', async () => {
    chooseSheetButton(0);
    jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValueOnce(photo(4032, 3024));

    const file = await pickCmr();

    expect(file).toEqual({ uri: 'file:///tmp/IMG_1-small.jpg', name: 'IMG_1.jpg', mime: 'image/jpeg' });
    expect(manipulation().resize).toHaveBeenCalledWith({ width: CMR_MAX_EDGE });
  });

  it('shrinks a portrait library photo to 1600 px high', async () => {
    chooseSheetButton(1);
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce(photo(3024, 4032));

    await pickCmr();

    expect(manipulation().resize).toHaveBeenCalledWith({ height: CMR_MAX_EDGE });
  });

  it('does not enlarge a small photo', async () => {
    chooseSheetButton(1);
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce(photo(1200, 900));

    await pickCmr();

    expect(manipulation().resize).not.toHaveBeenCalled();
  });

  it('never attaches the original photo (HEIC, EXIF location) when shrinking fails: an error instead', async () => {
    const toast = jest.spyOn(toastModule, 'toast').mockImplementation(() => undefined);
    chooseSheetButton(0);
    jest.mocked(ImageManipulator.manipulate).mockImplementationOnce(() => {
      throw new Error('out of memory');
    });
    jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValueOnce(photo(4032, 3024, 'IMG_2.jpg'));

    expect(await pickCmr()).toBeNull();
    expect(toast).toHaveBeenCalledWith('The photo could not be prepared. Try again.', 'error');
  });

  it('returns null when the camera is cancelled', async () => {
    chooseSheetButton(0);

    expect(await pickCmr()).toBeNull();
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);
  });

  it('returns null and opens no camera when camera access is refused', async () => {
    chooseSheetButton(0);
    jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({ status: 'denied' as never, granted: false, canAskAgain: false, expires: 'never' });

    expect(await pickCmr()).toBeNull();
    expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('returns null when the library is cancelled', async () => {
    chooseSheetButton(1);

    expect(await pickCmr()).toBeNull();
  });

  it('returns a picked PDF as it is', async () => {
    chooseSheetButton(2);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///cache/c.pdf', name: 'c.pdf', mimeType: 'application/pdf', size: 1, lastModified: 0 }] });

    expect(await pickCmr()).toEqual({ uri: 'file:///cache/c.pdf', name: 'c.pdf', mime: 'application/pdf' });
    expect(DocumentPicker.getDocumentAsync).toHaveBeenCalledWith(expect.objectContaining({ type: 'application/pdf' }));
  });

  it('refuses a PDF over 10 MB before uploading, and says why', async () => {
    const toast = jest.spyOn(toastModule, 'toast').mockImplementation(() => undefined);
    chooseSheetButton(2);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///cache/big.pdf', name: 'big.pdf', mimeType: 'application/pdf', size: CMR_MAX_BYTES + 1, lastModified: 0 }] });

    expect(await pickCmr()).toBeNull();
    expect(toast).toHaveBeenCalledWith('The CMR may not be larger than 10 MB.', 'error');
  });

  it('takes a PDF of exactly 10 MB', async () => {
    chooseSheetButton(2);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///cache/ok.pdf', name: 'ok.pdf', mimeType: 'application/pdf', size: CMR_MAX_BYTES, lastModified: 0 }] });

    expect(await pickCmr()).toEqual({ uri: 'file:///cache/ok.pdf', name: 'ok.pdf', mime: 'application/pdf' });
  });

  it('returns null when the PDF picker is cancelled', async () => {
    chooseSheetButton(2);

    expect(await pickCmr()).toBeNull();
  });
});

describe('pickCmr on Android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('asks in a dialog with the three sources, and the back button cancels', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, _buttons, options) => options?.onDismiss?.());

    expect(await pickCmr()).toBeNull();

    expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(['Take a photo', 'Choose from library', 'Choose a PDF']);
    expect(alert.mock.calls[0][3]).toMatchObject({ cancelable: true });
  });

  it('picks a PDF from the dialog', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[2].onPress?.());
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///cache/c.pdf', name: 'c.pdf', size: 1, lastModified: 0 }] });

    expect(await pickCmr()).toEqual({ uri: 'file:///cache/c.pdf', name: 'c.pdf', mime: 'application/pdf' });
  });
});

let events: LogEvent[] = [];
let removeSink: () => void;
beforeEach(() => {
  events = [];
  removeSink = addSink({ write: (event) => void events.push(event) });
});
afterEach(() => removeSink());

describe('pickCmr logging', () => {
  it('shrinkPhoto failure logs cmr.prepare and returns null', async () => {
    jest.spyOn(toastModule, 'toast').mockImplementation(() => undefined);
    chooseSheetButton(0);
    jest.mocked(ImageManipulator.manipulate).mockImplementationOnce(() => {
      throw new Error('out of memory');
    });
    jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValueOnce(photo(4032, 3024, 'IMG_3.jpg'));

    expect(await pickCmr()).toBeNull();
    expect(events.filter((e) => e.severity !== 'info')).toMatchObject([{ severity: 'error', source: 'os', area: 'cmr.prepare', error: { message: 'out of memory' } }]);
  });

  it('camera refused logs cmr.camera_permission', async () => {
    jest.spyOn(toastModule, 'toast').mockImplementation(() => undefined);
    chooseSheetButton(0);
    jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({ status: 'denied' as never, granted: false, canAskAgain: false, expires: 'never' });

    expect(await pickCmr()).toBeNull();
    const problems = events.filter((e) => e.severity !== 'info');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ severity: 'warn', source: 'os', area: 'cmr.camera_permission' });
    expect(problems[0].error).toBeUndefined();
  });

  it('logs what was picked by kind only, never the file name or path; and a cancelled choice', async () => {
    chooseSheetButton(0);
    jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValueOnce(photo(4032, 3024, 'IMG_Marko.jpg'));
    await pickCmr();

    expect(events.find((e) => e.area === 'cmr.pick')).toMatchObject({ severity: 'info', source: 'ui', message: 'CMR file picked', attributes: { from: 'camera', mime: 'image/jpeg' } });
    expect(JSON.stringify(events)).not.toMatch(/IMG_Marko|file:\/\//);
  });
});
