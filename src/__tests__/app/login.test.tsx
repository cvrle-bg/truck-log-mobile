import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import type { Api } from '@/api/Api';
import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { DRIVER } from '@/api/mock/scenarios/base';
import { setLocale } from '@/i18n/t';
import { addSink } from '@/log/logger';
import type { LogEvent } from '@/log/types';
import { renderWithProviders } from '@/test/renderWithProviders';
import * as theme from '@/ui/theme';

import LoginScreen from '@/app/login';

// Jest turns every image into the same number; named stand-ins tell the light and the dark logo apart.
jest.mock('../../../assets/images/toura-logo.png', () => ({ testUri: 'toura-logo.png' }));
jest.mock('../../../assets/images/toura-logo-dark.png', () => ({ testUri: 'toura-logo-dark.png' }));

const renderLogin = (options: { api?: Api } = {}) => renderWithProviders<MockApi>(<LoginScreen />, { route: 'login', ...options });

async function fillIn(email: string, password: string): Promise<void> {
  await fireEvent.changeText(screen.getByTestId('login-email'), email);
  await fireEvent.changeText(screen.getByTestId('login-password'), password);
}

describe('login screen', () => {
  it('shows the form and, against the MockApi, the test-mode hint', async () => {
    await renderLogin();

    expect(screen.getByRole('header', { name: 'Log in to your account' })).toBeOnTheScreen();
    expect(screen.getByText('Enter your email and password below to log in')).toBeOnTheScreen();
    expect(screen.getByText('Email address')).toBeOnTheScreen();
    expect(screen.getByText('Password')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeOnTheScreen();
    expect(screen.getByText('Test mode — any email and password')).toBeOnTheScreen();
  });

  it('hides the test-mode hint against the real server', async () => {
    const httpApi = { login: jest.fn() } as unknown as Api;
    await renderLogin({ api: httpApi });

    expect(screen.queryByText('Test mode — any email and password')).toBeNull();
  });

  it('is in Serbian when the locale is sr', async () => {
    setLocale('sr');
    await renderLogin();

    expect(screen.getByRole('header', { name: 'Prijavite se na svoj nalog' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Email adresa')).toBeOnTheScreen();
    expect(screen.getByLabelText('Lozinka')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Prikaži lozinku' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Prijavi se' })).toBeOnTheScreen();
    expect(screen.getByText('Probni režim — bilo koji email i lozinka')).toBeOnTheScreen();
  });

  it('shows the Toura logo above the form, the light one in light mode', async () => {
    await renderLogin();

    expect(screen.getByRole('image', { name: 'Toura' }).props.source).toEqual({ testUri: 'toura-logo.png' });
  });

  it('shows the dark logo in dark mode', async () => {
    jest.spyOn(theme, 'useScheme').mockReturnValue('dark');
    await renderLogin();

    expect(screen.getByRole('image', { name: 'Toura' }).props.source).toEqual({ testUri: 'toura-logo-dark.png' });
  });

  it('hides the password until the eye is pressed, and hides it again on the second press', async () => {
    await renderLogin();
    await fireEvent.changeText(screen.getByTestId('login-password'), 'secret');

    expect(screen.getByTestId('login-password').props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByTestId('login-password').props.secureTextEntry).toBe(false);
    expect(screen.getByTestId('login-password').props.value).toBe('secret');

    await fireEvent.press(screen.getByRole('button', { name: 'Hide password' }));
    expect(screen.getByTestId('login-password').props.secureTextEntry).toBe(true);
    expect(screen.getByRole('button', { name: 'Show password' })).toBeOnTheScreen();
  });

  it('keeps the button disabled until both fields are filled', async () => {
    const { api } = await renderLogin();
    const login = jest.spyOn(api, 'login');

    expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Email address'), 'marko@example.com');
    expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secret');
    expect(screen.getByRole('button', { name: 'Log in' })).toBeEnabled();

    await fireEvent.changeText(screen.getByLabelText('Email address'), '   ');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    expect(login).not.toHaveBeenCalled();
  });

  it('submits the trimmed email and the password, and stores the driver as me', async () => {
    const { api, queryClient } = await renderLogin();
    const login = jest.spyOn(api, 'login');
    queryClient.setQueryData(['cabin'], { stale: 'from a previous driver' });

    await fillIn('  marko.petrovic@petrovic-transport.rs ', 'secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(login).toHaveBeenCalledWith('marko.petrovic@petrovic-transport.rs', 'secret');
    await waitFor(() => expect(queryClient.getQueryData(['me'])).toEqual(DRIVER));
    expect(queryClient.getQueryData(['cabin'])).toBeUndefined();
  });

  it('submits from the keyboard Go key', async () => {
    const { api } = await renderLogin();
    const login = jest.spyOn(api, 'login');

    await fillIn('marko@example.com', 'secret');
    await fireEvent(screen.getByLabelText('Password'), 'submitEditing');

    expect(login).toHaveBeenCalledWith('marko@example.com', 'secret');
  });

  it('does not submit from the email field’s Next key', async () => {
    const { api } = await renderLogin();
    const login = jest.spyOn(api, 'login');

    await fillIn('marko@example.com', 'secret');
    await fireEvent(screen.getByTestId('login-email'), 'submitEditing');

    expect(login).not.toHaveBeenCalled();
  });

  it('shows the auth.invalid text for a wrong password and stays logged out', async () => {
    const { api, queryClient } = await renderLogin();
    const login = jest.spyOn(api, 'login');

    await fillIn('marko@example.com', 'wrong');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('These credentials do not match our records.');
    expect(login).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(['me'])).toBeUndefined();
  });

  it('shows the auth.invalid text in Serbian', async () => {
    setLocale('sr');
    await renderLogin();

    await fillIn('marko@example.com', 'wrong');
    await fireEvent.press(screen.getByRole('button', { name: 'Prijavi se' }));

    expect(await screen.findByText('Ovi podaci za prijavu se ne poklapaju sa našim evidencijama.')).toBeOnTheScreen();
  });

  it('shows a lost connection', async () => {
    const { api } = await renderLogin();
    jest.spyOn(api, 'login').mockRejectedValue(new ApiError('network'));

    await fillIn('marko@example.com', 'secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText('No connection. Try again.')).toBeOnTheScreen();
  });

  it('logs a login failure that is not an HttpApi event under auth.login', async () => {
    const events: LogEvent[] = [];
    const remove = addSink({ write: (event) => void events.push(event) });
    const { api } = await renderLogin();
    jest.spyOn(api, 'login').mockRejectedValue(new TypeError('secure store broke'));

    await fillIn('marko@example.com', 'secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('alert');
    remove();

    expect(events.filter((e) => e.severity === 'error')).toEqual([
      expect.objectContaining({ area: 'auth.login', error: expect.objectContaining({ message: 'secure store broke' }) }),
    ]);
  });

  it('is busy and blocks a second press while the server answers', async () => {
    const { api } = await renderLogin();
    const login = jest.spyOn(api, 'login').mockReturnValue(new Promise(() => undefined));

    await fillIn('marko@example.com', 'secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log in' })).toBeBusy());
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(login).toHaveBeenCalledTimes(1);
  });
});
