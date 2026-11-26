import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, ToastAndroid } from 'react-native';

import { toast, ToastHost } from '@/ui/toast';

const originalOS = Platform.OS;

function setOS(os: typeof Platform.OS): void {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

describe('toast on iOS', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('shows a success banner with a check icon, and hides it after 3 s', async () => {
    await render(<ToastHost />);

    await act(() => toast('Trip accepted.'));
    expect(screen.getByText('Trip accepted.')).toBeOnTheScreen();
    expect(screen.getByTestId('symbol-view').props.name).toBe('checkmark.circle.fill');

    await act(() => jest.advanceTimersByTime(3000));
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('shows an error banner with a warning icon', async () => {
    await render(<ToastHost />);

    await act(() => toast('No connection. Try again.', 'error'));

    expect(screen.getByText('No connection. Try again.')).toBeOnTheScreen();
    expect(screen.getByTestId('symbol-view').props.name).toBe('exclamationmark.triangle.fill');
  });

  it('replaces the previous message, and closes on tap', async () => {
    await render(<ToastHost />);

    await act(() => toast('First'));
    await act(() => toast('Second'));
    expect(screen.queryByText('First')).toBeNull();
    expect(screen.getByText('Second')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('toast'));
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});

describe('toast with a second host (a modal open on iOS)', () => {
  function Hosts({ modalOpen }: { modalOpen: boolean }) {
    return (
      <>
        <ToastHost />
        {modalOpen ? <ToastHost /> : null}
      </>
    );
  }

  it('only the newest host shows it; once that host is gone, the earlier one shows the next', async () => {
    const view = await render(<Hosts modalOpen />);

    await act(() => toast('Crossing removed.'));
    expect(screen.getAllByText('Crossing removed.')).toHaveLength(1);

    await view.rerender(<Hosts modalOpen={false} />);
    await act(() => toast('Next'));
    expect(screen.getAllByText('Next')).toHaveLength(1);
  });
});

describe('toast on Android', () => {
  beforeEach(() => setOS('android'));
  afterEach(() => setOS(originalOS));

  it('uses the system ToastAndroid and draws no banner', async () => {
    const show = jest.spyOn(ToastAndroid, 'show').mockImplementation(() => undefined);
    await render(<ToastHost />);

    await act(() => toast('Trip accepted.'));

    expect(show).toHaveBeenCalledWith('Trip accepted.', ToastAndroid.SHORT);
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});
