import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import { ActionSheetIOS, Alert, Linking } from 'react-native';

import { ApiError } from '@/api/errors';
import { setLocale } from '@/i18n/t';
import { keepStatusReport } from '@/test/keepStatusReport';
import { markStatuses } from '@/test/markStatuses';
import { renderTripRoutes } from '@/test/renderTripRoutes';
import { headerTitles } from '@/test/renderWithProviders';

/** The iOS action sheet answers with the button at `index` (0 camera, 1 library, 2 PDF, 3 cancel). */
function chooseSheetButton(index: number): void {
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_options, callback) => callback(index));
}

/** The confirm dialog: presses its button named `text`. */
function pressAlertButton(text: string): void {
  const [, , buttons] = jest.mocked(Alert.alert).mock.calls.at(-1)!;
  buttons!.find((button) => button.text === text)?.onPress?.();
}

async function renderComplete() {
  const view = await renderTripRoutes('on_the_road', '/trip/complete', markStatuses);
  await screen.findByTestId('pick-cmr');
  return view;
}

beforeEach(() => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

describe('complete trip screen', () => {
  it('cancels the pause reminder once the trip is completed, and not when completing is refused', async () => {
    const { api, queryClient } = await renderComplete();
    const cabin = await api.cabin();
    queryClient.setQueryData(['cabin'], { ...cabin, active: { ...cabin.active!, cmr_required_to_complete: false } });
    jest.spyOn(api, 'completeTrip').mockRejectedValueOnce(new ApiError('trip.not_active'));

    await screen.findByText('Optional — you can upload it after completing. JPG, JPEG or PDF, up to 10 MB.');
    await fireEvent.press(screen.getByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');
    await screen.findByText('Trip is not active.');
    expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');

    await waitFor(() => expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('pause-reminder'));
  });

  it('a status movement report still waiting in the outbox goes out before the trip is completed (TM-012)', async () => {
    const { api, queryClient } = await renderComplete();
    const cabin = await api.cabin();
    queryClient.setQueryData(['cabin'], { ...cabin, active: { ...cabin.active!, cmr_required_to_complete: false } });
    const order = await keepStatusReport(api, 'completeTrip');

    await screen.findByText('Optional — you can upload it after completing. JPG, JPEG or PDF, up to 10 MB.');
    await fireEvent.press(screen.getByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');

    await waitFor(() => expect(order).toEqual(['movement', 'completeTrip']));
  });

  it('cannot complete without a CMR when the server requires one', async () => {
    const { api } = await renderComplete();
    const complete = jest.spyOn(api, 'completeTrip');

    expect(headerTitles()).toContain('Complete trip');
    expect(screen.getByText('Attach the signed CMR to complete the trip. JPG, JPEG or PDF, up to 10 MB.')).toBeOnTheScreen();
    expect(screen.getByText('Not attached')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Complete' })).toBeDisabled();

    await fireEvent.press(screen.getByRole('button', { name: 'Complete' }));

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it('can complete without a CMR when the server does not require one', async () => {
    const { api, queryClient } = await renderComplete();
    const cabin = await api.cabin();
    queryClient.setQueryData(['cabin'], { ...cabin, active: { ...cabin.active!, cmr_required_to_complete: false } });
    const complete = jest.spyOn(api, 'completeTrip');

    expect(await screen.findByText('Optional — you can upload it after completing. JPG, JPEG or PDF, up to 10 MB.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Complete' })).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');

    await waitFor(() => expect(complete).toHaveBeenCalledWith(cabin.active!.ulid, null));
  });

  it.each([
    ['camera', 0, () => jest.mocked(ImagePicker.launchCameraAsync)],
    ['library', 1, () => jest.mocked(ImagePicker.launchImageLibraryAsync)],
  ] as const)('sends a %s photo, shrunk to JPEG, after the confirmation', async (_name, button, launcher) => {
    chooseSheetButton(button);
    launcher().mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/IMG_0042.heic', width: 4032, height: 3024, fileName: 'IMG_0042.heic', mimeType: 'image/heic' }] });
    const { api } = await renderComplete();
    const complete = jest.spyOn(api, 'completeTrip');

    await fireEvent.press(screen.getByTestId('pick-cmr'));
    expect(await screen.findByText('IMG_0042.jpg')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Complete' })).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Complete' }));
    expect(Alert.alert).toHaveBeenCalledWith('Complete trip', 'Mark 6046059 · TR-2026-0142 (Beograd → München) as completed?', expect.any(Array));
    pressAlertButton('Complete');

    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(complete).toHaveBeenCalledWith(expect.any(String), { uri: 'file:///tmp/IMG_0042-small.jpg', name: 'IMG_0042.jpg', mime: 'image/jpeg' });
    expect(await screen.findByText('Trip completed.')).toBeOnTheScreen();
  });

  it('sends a PDF picked from the documents', async () => {
    chooseSheetButton(2);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/cmr-0142.pdf', name: 'cmr-0142.pdf', mimeType: 'application/pdf', size: 120_000, lastModified: 0 }],
    });
    const { api } = await renderComplete();
    const complete = jest.spyOn(api, 'completeTrip');

    await fireEvent.press(screen.getByTestId('pick-cmr'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');

    await waitFor(() => expect(complete).toHaveBeenCalledWith(expect.any(String), { uri: 'file:///cache/cmr-0142.pdf', name: 'cmr-0142.pdf', mime: 'application/pdf' }));
  });

  it('sends nothing and keeps Complete blocked when the picker is cancelled', async () => {
    chooseSheetButton(0);
    const { api } = await renderComplete();
    const complete = jest.spyOn(api, 'completeTrip');

    await fireEvent.press(screen.getByTestId('pick-cmr'));

    await waitFor(() => expect(ImagePicker.launchCameraAsync).toHaveBeenCalled());
    expect(screen.getByText('Not attached')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Complete' })).toBeDisabled();
    expect(complete).not.toHaveBeenCalled();
  });

  it('does not complete when the confirmation is cancelled', async () => {
    chooseSheetButton(2);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/cmr.pdf', name: 'cmr.pdf', mimeType: 'application/pdf', size: 1, lastModified: 0 }],
    });
    const { api } = await renderComplete();
    const complete = jest.spyOn(api, 'completeTrip');

    await fireEvent.press(screen.getByTestId('pick-cmr'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Complete' }));
    pressAlertButton('Cancel');

    expect(complete).not.toHaveBeenCalled();
  });

  it('shows the server error as text and keeps the screen when completing fails', async () => {
    chooseSheetButton(2);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/cmr.pdf', name: 'cmr.pdf', mimeType: 'application/pdf', size: 1, lastModified: 0 }],
    });
    const { api, getPathname } = await renderComplete();
    jest.spyOn(api, 'completeTrip').mockRejectedValueOnce(new ApiError('trip.cmr_required'));

    await fireEvent.press(screen.getByTestId('pick-cmr'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');

    expect(await screen.findByText('Attach the signed CMR.')).toBeOnTheScreen();
    expect(getPathname()).toBe('/trip/complete');
  });

  it('a trip with a status still unmarked is refused: the server says to mark them first, and the trip stays', async () => {
    const { api, queryClient } = await renderTripRoutes('on_the_road', '/trip/complete');
    await screen.findByTestId('pick-cmr');
    const cabin = await api.cabin();
    queryClient.setQueryData(['cabin'], { ...cabin, active: { ...cabin.active!, cmr_required_to_complete: false } });

    await screen.findByText('Optional — you can upload it after completing. JPG, JPEG or PDF, up to 10 MB.');
    await fireEvent.press(screen.getByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');

    expect(await screen.findByText('Mark all statuses first.')).toBeOnTheScreen();
    expect((await api.cabin()).active).not.toBeNull();
  });

  it('goes back to the cabin after completing, which now has no trip, and refreshes every cached trip', async () => {
    const { api, getPathname, queryClient } = await renderTripRoutes('on_the_road', '/trip', markStatuses);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    chooseSheetButton(2);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/cmr.pdf', name: 'cmr.pdf', mimeType: 'application/pdf', size: 1, lastModified: 0 }],
    });
    jest.spyOn(api, 'completeTrip');

    await fireEvent.press(await screen.findByTestId('complete-trip'));
    await waitFor(() => expect(getPathname()).toBe('/trip/complete'));
    await fireEvent.press(await screen.findByTestId('pick-cmr'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Complete' }));
    pressAlertButton('Complete');

    await waitFor(() => expect(getPathname()).toBe('/trip'));
    expect(await screen.findByText('No trips to drive.')).toBeOnTheScreen();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['trip'] });
  });

  it('shows the uploaded CMR with its file name, and pressing it opens the CMR screen (never the browser)', async () => {
    const { api, queryClient, getPathname } = await renderComplete();
    const cabin = await api.cabin();
    queryClient.setQueryData(['cabin'], {
      ...cabin,
      active: { ...cabin.active!, cmr_required_to_complete: false, cmr: { ulid: 'D1', type: 'cmr', file_name: 'cmr-0142.pdf', mime: 'application/pdf', uploaded_at: '2026-11-26T08:00:00Z' } },
    });

    expect(await screen.findByText('cmr-0142.pdf')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('cmr-uploaded'));

    await waitFor(() => expect(getPathname()).toBe('/trip/cmr'));
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('says there is no trip when none is active', async () => {
    await renderTripRoutes('no_trip', '/trip/complete');

    expect(await screen.findByText('No trips to drive.')).toBeOnTheScreen();
    expect(screen.queryByTestId('confirm-complete')).toBeNull();
  });

  it('is in Serbian when the locale is sr', async () => {
    setLocale('sr');
    await renderComplete();

    expect(await screen.findByText('Nije priložen')).toBeOnTheScreen();
    expect(screen.getByText('Priloži potpisani CMR da završiš turu. JPG, JPEG ili PDF, do 10 MB.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Završi' })).toBeOnTheScreen();
  });
});
