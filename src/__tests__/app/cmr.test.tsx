import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/queries';
import type { CmrFile, DocumentFile } from '@/api/types';
import { renderTripRoutes } from '@/test/renderTripRoutes';

const DOCUMENT: DocumentFile = { ulid: 'D1', type: 'cmr', file_name: 'cmr-0142.pdf', mime: 'application/pdf', uploaded_at: '2026-11-26T08:00:00Z' };

/** The cabin with the CMR attached, as the server shows it once the file is uploaded. */
async function withCmr(view: Awaited<ReturnType<typeof renderTripRoutes>>) {
  const cabin = await view.api.cabin();
  view.queryClient.setQueryData(queryKeys.cabin, { ...cabin, active: { ...cabin.active!, cmr: DOCUMENT } });
  return cabin.active!.ulid;
}

async function renderCmr(file: CmrFile | ApiError) {
  const view = await renderTripRoutes('on_the_road', '/trip');
  const spy = jest.spyOn(view.api, 'cmrFile');
  if (file instanceof ApiError) {
    spy.mockRejectedValue(file);
  } else {
    spy.mockResolvedValue(file);
  }
  const tripUlid = await withCmr(view);
  await fireEvent.press(await screen.findByTestId('cmr-uploaded'));
  await waitFor(() => expect(view.getPathname()).toBe('/trip/cmr'));
  return { ...view, spy, tripUlid };
}

describe('CMR screen', () => {
  it('opens from the CMR uploaded row and shows an image CMR as a data: image', async () => {
    await renderCmr({ mime: 'image/png', base64: 'iVBORw0KGgo=' });

    const image = await screen.findByTestId('cmr-image');
    expect(image.props.source.uri).toMatch(/^data:image\/png;base64,/);
    expect(image.props.resizeMode).toBe('contain');
    expect(screen.queryByTestId('webview')).toBeNull();
  });

  it('shows a PDF CMR on iPhone in a locked-down WebView that refuses every other address', async () => {
    await renderCmr({ mime: 'application/pdf', base64: 'JVBERi0xLjQ=' });

    const webview = await screen.findByTestId('webview');
    expect(webview.props.source.uri).toMatch(/^data:application\/pdf;base64,/);
    expect(webview.props.javaScriptEnabled).toBe(false);
    expect(webview.props.originWhitelist).toEqual(['data:*']);
    expect(webview.props.incognito).toBe(true);
    expect(webview.props.allowsLinkPreview).toBe(false);
    expect(webview.props.dataDetectorTypes).toBe('none');
    expect(webview.props.onShouldStartLoadWithRequest({ url: 'https://evil.example' })).toBe(false);
    expect(webview.props.onShouldStartLoadWithRequest({ url: webview.props.source.uri })).toBe(true);
  });

  it('shows the error state, not a viewer, for a PDF on Android until the pdf.js viewer exists', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await renderCmr({ mime: 'application/pdf', base64: 'JVBERi0xLjQ=' });

    expect(await screen.findByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.queryByTestId('webview')).toBeNull();
  });

  it('says so and offers Try again when the answer is not a file; Try again asks the server again', async () => {
    const { spy, tripUlid } = await renderCmr(new ApiError('unknown'));

    expect(await screen.findByText('Something went wrong. Try again.')).toBeOnTheScreen();
    expect(screen.getByText('The CMR could not be opened.')).toBeOnTheScreen();
    expect(screen.queryByTestId('webview')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockResolvedValue({ mime: 'image/png', base64: 'iVBORw0KGgo=' });
    await fireEvent.press(screen.getByText('Try again'));

    expect(await screen.findByTestId('cmr-image')).toBeOnTheScreen();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(tripUlid);
  });

  it('shows only the server-side reason for a CMR that is gone (not found), with Try again', async () => {
    await renderCmr(new ApiError('not_found'));

    expect(await screen.findByText('This is no longer available. Pull down to refresh.')).toBeOnTheScreen();
    expect(screen.queryByText('The CMR could not be opened.')).toBeNull();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
  });

  it('closes with the X and the file leaves memory', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { queryClient, tripUlid, getPathname } = await renderCmr({ mime: 'image/png', base64: 'iVBORw0KGgo=' });
      await screen.findByTestId('cmr-image');
      expect(queryClient.getQueryData(queryKeys.cmr(tripUlid))).toBeDefined();

      await fireEvent.press(screen.getByTestId('close-cmr'));
      await waitFor(() => expect(getPathname()).toBe('/trip'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });

      expect(queryClient.getQueryData(queryKeys.cmr(tripUlid))).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });
});
