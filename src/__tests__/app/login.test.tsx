import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import type { Api } from '@/api/Api';
import { ApiError } from '@/api/errors';
import { MockApi } from '@/api/mock/MockApi';
import { DRIVER } from '@/api/mock/scenarios/base';
import { TWO_FACTOR_CHALLENGE_TTL_MS } from '@/features/auth/TwoFactorStep';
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

  describe('two-factor step', () => {
    async function toTwoFactorStep() {
      const rendered = await renderLogin();
      await fillIn('marko@example.com', 'two-factor');
      await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
      await screen.findByTestId('two-factor-code');
      return rendered;
    }

    it('replaces the email and password fields with the code field, keeps the logo, and does not set me', async () => {
      const { queryClient } = await toTwoFactorStep();

      expect(screen.getByRole('header', { name: 'Two-factor code' })).toBeOnTheScreen();
      expect(screen.getByText('Enter the 6-digit code from your authenticator app.')).toBeOnTheScreen();
      expect(screen.queryByTestId('login-email')).toBeNull();
      expect(screen.queryByTestId('login-password')).toBeNull();
      expect(screen.getByRole('image', { name: 'Toura' })).toBeOnTheScreen();
      expect(queryClient.getQueryData(['me'])).toBeUndefined();
      const field = screen.getByTestId('two-factor-code');
      expect(field.props.keyboardType).toBe('number-pad');
      expect(field.props.textContentType).toBe('oneTimeCode');
      expect(field.props.autoComplete).toBe('one-time-code');
      expect(field.props.maxLength).toBe(6);
    });

    it('signs in by itself when the sixth digit is typed', async () => {
      const { api, queryClient } = await toTwoFactorStep();
      const loginTwoFactor = jest.spyOn(api, 'loginTwoFactor');

      await fireEvent.changeText(screen.getByTestId('two-factor-code'), '12345');
      expect(loginTwoFactor).not.toHaveBeenCalled();
      await fireEvent.changeText(screen.getByTestId('two-factor-code'), '123456');

      expect(loginTwoFactor).toHaveBeenCalledWith('mock-challenge', { code: '123456' });
      await waitFor(() => expect(queryClient.getQueryData(['me'])).toEqual(DRIVER));
    });

    it('shows the invalid-code text and clears the field for a wrong code', async () => {
      const { queryClient } = await toTwoFactorStep();

      await fireEvent.changeText(screen.getByTestId('two-factor-code'), '000000');

      expect(await screen.findByRole('alert')).toHaveTextContent('The code is not valid.');
      await waitFor(() => expect(screen.getByTestId('two-factor-code').props.value).toBe(''));
      expect(queryClient.getQueryData(['me'])).toBeUndefined();
    });

    it('signs in with a recovery code and the Confirm button', async () => {
      const { api, queryClient } = await toTwoFactorStep();
      const loginTwoFactor = jest.spyOn(api, 'loginTwoFactor');

      await fireEvent.press(screen.getByRole('button', { name: 'Use a recovery code' }));
      expect(screen.queryByTestId('two-factor-code')).toBeNull();
      const field = screen.getByTestId('two-factor-recovery');
      expect(field.props.autoCapitalize).toBe('none');
      expect(field.props.autoCorrect).toBe(false);
      await fireEvent.changeText(field, 'ABCDE-12345');
      await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));

      expect(loginTwoFactor).toHaveBeenCalledWith('mock-challenge', { recovery_code: 'ABCDE-12345' });
      await waitFor(() => expect(queryClient.getQueryData(['me'])).toEqual(DRIVER));
    });

    it('goes back from the recovery field to the authenticator field', async () => {
      await toTwoFactorStep();

      await fireEvent.press(screen.getByRole('button', { name: 'Use a recovery code' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Use the authenticator code' }));

      expect(screen.getByTestId('two-factor-code')).toBeOnTheScreen();
    });

    it('Back after an invalid answer keeps the email, clears the password and drops the challenge', async () => {
      const { api } = await toTwoFactorStep();
      const login = jest.spyOn(api, 'login');
      const loginTwoFactor = jest.spyOn(api, 'loginTwoFactor');

      await fireEvent.changeText(screen.getByTestId('two-factor-code'), '000000');
      await screen.findByRole('alert');
      await fireEvent.press(screen.getByTestId('two-factor-back'));

      expect(screen.getByTestId('login-email').props.value).toBe('marko@example.com');
      expect(screen.getByTestId('login-password').props.value).toBe('');
      expect(screen.queryByTestId('two-factor-code')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();

      await fireEvent.changeText(screen.getByTestId('login-password'), 'two-factor');
      await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
      await screen.findByTestId('two-factor-code');

      expect(login).toHaveBeenCalledWith('marko@example.com', 'two-factor');
      expect(loginTwoFactor).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    describe('an answer after the code request expired', () => {
      beforeEach(() => jest.useFakeTimers({ advanceTimers: true }));
      afterEach(() => jest.useRealTimers());

      it('4:59 after the challenge a wrong code still shows the invalid-code text', async () => {
        expect(TWO_FACTOR_CHALLENGE_TTL_MS).toBe(5 * 60 * 1000);
        await toTwoFactorStep();
        await act(() => jest.advanceTimersByTime(TWO_FACTOR_CHALLENGE_TTL_MS - 1000));

        await fireEvent.changeText(screen.getByTestId('two-factor-code'), '000000');

        expect(await screen.findByRole('alert')).toHaveTextContent('The code is not valid.');
      });

      it('5:00 after the challenge it says the code request has expired', async () => {
        await toTwoFactorStep();
        await act(() => jest.advanceTimersByTime(TWO_FACTOR_CHALLENGE_TTL_MS));

        await fireEvent.changeText(screen.getByTestId('two-factor-code'), '000000');

        expect(await screen.findByRole('alert')).toHaveTextContent('The code request has expired. Go back and enter your password again.');
      });

      it('says so in Serbian', async () => {
        setLocale('sr');
        await renderLogin();
        await fillIn('marko@example.com', 'two-factor');
        await fireEvent.press(screen.getByRole('button', { name: 'Prijavi se' }));
        await screen.findByTestId('two-factor-code');
        await act(() => jest.advanceTimersByTime(TWO_FACTOR_CHALLENGE_TTL_MS));

        await fireEvent.changeText(screen.getByTestId('two-factor-code'), '000000');

        expect(await screen.findByRole('alert')).toHaveTextContent('Zahtev za kod je istekao. Vratite se i ponovo unesite lozinku.');
      });
    });

    it('shows the throttle text with the seconds', async () => {
      const { api } = await toTwoFactorStep();
      jest.spyOn(api, 'loginTwoFactor').mockRejectedValue(new ApiError('auth.throttled', { seconds: '60' }));

      await fireEvent.changeText(screen.getByTestId('two-factor-code'), '123456');

      expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Try again in 60 s.');
    });

    it('is in Serbian when the locale is sr', async () => {
      setLocale('sr');
      await renderLogin();
      await fillIn('marko@example.com', 'two-factor');
      await fireEvent.press(screen.getByRole('button', { name: 'Prijavi se' }));

      expect(await screen.findByRole('header', { name: 'Kod za dvostruku potvrdu' })).toBeOnTheScreen();
      expect(screen.getByText('Unesite šestocifreni kod iz aplikacije za autentifikaciju.')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Koristi rezervni kod' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Nazad' })).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Koristi rezervni kod' }));
      expect(screen.getByLabelText('Rezervni kod')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Potvrdi' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Koristi kod iz aplikacije' })).toBeOnTheScreen();
    });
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
