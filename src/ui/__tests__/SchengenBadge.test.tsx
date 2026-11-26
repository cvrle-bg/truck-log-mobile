import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { setLocale } from '@/i18n/t';
import { renderWithProviders } from '@/test/renderWithProviders';
import { SchengenBadge } from '@/ui/SchengenBadge';
import { palette } from '@/ui/theme';

const colors = palette('ios', 'light');

describe('SchengenBadge', () => {
  it('shows the days used out of the limit, in neutral color while the server says watch', async () => {
    await renderWithProviders(<SchengenBadge />, { scenario: 'on_the_road' });

    expect(await screen.findByText('78/90')).toHaveStyle({ color: colors.text });
    expect(screen.getByTestId('schengen-badge')).toHaveStyle({ borderColor: colors.border });
  });

  it('turns red when the server says tight', async () => {
    await renderWithProviders(<SchengenBadge />, { scenario: 'schengen_tight' });

    expect(await screen.findByText('87/90')).toHaveStyle({ color: colors.danger });
    expect(screen.getByTestId('schengen-badge')).toHaveStyle({ borderColor: colors.danger });
  });

  it('turns red when the server says over', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    const schengen = await api.schengen();
    jest.spyOn(api, 'schengen').mockResolvedValue({ ...schengen, days_used: 93, days_remaining: 0, level: 'over' });
    await renderWithProviders(<SchengenBadge />, { api });

    expect(await screen.findByText('93/90')).toHaveStyle({ color: colors.danger });
  });

  it('opens the EU crossings modal on press', async () => {
    const { getPathname } = await renderWithProviders(<SchengenBadge />);

    await fireEvent.press(await screen.findByTestId('schengen-badge'));

    await waitFor(() => expect(getPathname()).toBe('/crossings'));
  });

  it('has a translated accessibility label', async () => {
    setLocale('sr');
    await renderWithProviders(<SchengenBadge />);

    expect(await screen.findByLabelText('Dani u EU, poslednjih 180 dana: 78/90')).toBeOnTheScreen();
  });

  it('renders nothing until the server answers, and nothing on error', async () => {
    const api = new MockApi({ scenario: 'on_the_road', latencyMs: 0 });
    jest.spyOn(api, 'schengen').mockRejectedValue(new ApiError('network'));
    await renderWithProviders(<SchengenBadge />, { api });

    await waitFor(() => expect(api.schengen).toHaveBeenCalled());
    expect(screen.queryByTestId('schengen-badge')).toBeNull();
  });
});
