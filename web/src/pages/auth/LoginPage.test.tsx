import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoginResponse, SessionUser } from '../../api/types';
import { server } from '../../test/server';
import { owner, renderApp, sessionInfo } from '../../test/render';

const signedIn = (user: SessionUser): LoginResponse => ({ user, requiresTwoFactor: false, twoFactorToken: null, passkeyAvailable: false });
const challenge = (passkeyAvailable = false): LoginResponse => ({ user: null, requiresTwoFactor: true, twoFactorToken: 'challenge-1', passkeyAvailable });
const home = [
  http.get('/api/tunnel/routes', () => HttpResponse.json({ isConfigured: false, tunnelName: null, zoneName: null, routes: [] })),
  http.get('/api/ip/current', () => HttpResponse.json({ ipAddress: '203.0.113.9', lastChecked: null })),
];

const location = () => screen.getByTestId('location').textContent;

async function signIn(password = 'correct horse battery') {
  await userEvent.type(await screen.findByLabelText(/^Email/), 'owner@example.com');
  await userEvent.type(screen.getByLabelText(/^Password/), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('sign in', () => {
  it('shows the reason a sign-in failed and stays put', async () => {
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json({ title: 'Invalid email or password', status: 401 }, { status: 401 })),
    );
    renderApp('/login');

    await signIn('nope');

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(location()).toBe('/login');
  });

  it('goes back to where the person was headed', async () => {
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(signedIn(owner))),
      http.get('/api/tunnel/routes', () => HttpResponse.json({ isConfigured: false, tunnelName: null, zoneName: null, routes: [] })),
      http.get('/api/ip/current', () => HttpResponse.json({ ipAddress: '203.0.113.9', lastChecked: null })),
    );
    renderApp('/login?returnUrl=%2Ftunnel-routes');

    await signIn();

    await waitFor(() => expect(location()).toBe('/tunnel-routes'));
    expect(await screen.findByText("Cloudflare Tunnel isn't set up yet")).toBeInTheDocument();
    expect(await screen.findByText('203.0.113.9')).toBeInTheDocument();
  });

  it('takes a user who owes setup straight to it', async () => {
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(signedIn({ ...owner, requiresPasswordChange: true, accountSetupRequired: true }))),
    );
    renderApp('/login');

    await signIn();

    await waitFor(() => expect(location()).toBe('/account-setup'));
    expect(await screen.findByRole('button', { name: 'Change password' })).toBeInTheDocument();
  });
});

describe('two-factor sign-in', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('asks for the authenticator code after the password, then signs in', async () => {
    let sent: unknown;
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(challenge())),
      http.post('/api/auth/login/two-factor', async ({ request }) => { sent = await request.json(); return HttpResponse.json(owner); }),
      ...home,
    );
    renderApp('/login?returnUrl=%2Ftunnel-routes');

    await signIn();
    expect(location()).toBe('/login?returnUrl=%2Ftunnel-routes');
    await userEvent.type(await screen.findByLabelText(/^Authentication code/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(location()).toBe('/tunnel-routes'));
    expect(sent).toEqual({ twoFactorToken: 'challenge-1', code: '123456' });
  });

  it('takes a recovery code in place of the authenticator code', async () => {
    let sent: unknown;
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(challenge())),
      http.post('/api/auth/login/two-factor', async ({ request }) => { sent = await request.json(); return HttpResponse.json(owner); }),
      ...home,
    );
    renderApp('/login');

    await signIn();
    await userEvent.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
    await userEvent.type(screen.getByLabelText(/^Recovery code/), 'ABCD-EFGH-JKLM-NPQR');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(location()).toBe('/'));
    expect(sent).toEqual({ twoFactorToken: 'challenge-1', recoveryCode: 'ABCD-EFGH-JKLM-NPQR' });
  });

  it('says a wrong code is wrong and stays on the code step', async () => {
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(challenge())),
      http.post('/api/auth/login/two-factor', () => HttpResponse.json({ title: 'That code is not valid.', status: 401 }, { status: 401 })),
    );
    renderApp('/login');

    await signIn();
    await userEvent.type(await screen.findByLabelText(/^Authentication code/), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('That code is not valid.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Authentication code/)).toBeInTheDocument();
  });

  it('goes back to the password when the challenge has expired', async () => {
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(challenge())),
      http.post('/api/auth/login/two-factor', () => HttpResponse.json(
        { title: 'This sign-in has expired. Enter your password again.', status: 401, signInExpired: true }, { status: 401 })),
    );
    renderApp('/login');

    await signIn();
    await userEvent.type(await screen.findByLabelText(/^Authentication code/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('This sign-in has expired. Enter your password again.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password/)).toBeInTheDocument();
  });

  it('offers a passkey only when the account has one', async () => {
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() { /* present */ });
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(challenge(false))),
    );
    renderApp('/login');

    await signIn();

    expect(await screen.findByLabelText(/^Authentication code/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use a passkey' })).not.toBeInTheDocument();
  });

  it('signs in with a passkey: options for the challenge, then the assertion', async () => {
    const buffer = (bytes: number[]) => new Uint8Array(bytes).buffer;
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() { /* present */ });
    const get = vi.fn().mockResolvedValue({
      id: 'AQID', rawId: buffer([1, 2, 3]), type: 'public-key',
      response: { authenticatorData: buffer([4]), clientDataJSON: buffer([5]), signature: buffer([6]), userHandle: buffer([7]) },
      getClientExtensionResults: () => ({}),
    });
    Object.defineProperty(navigator, 'credentials', { value: { get }, configurable: true });
    let sent: { twoFactorToken: string; credential: string } | undefined;
    server.use(
      http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())),
      http.post('/api/auth/login', () => HttpResponse.json(challenge(true))),
      http.post('/api/auth/login/passkey/options', () => HttpResponse.json({ challenge: 'AAEC', rpId: 'localhost', allowCredentials: [{ type: 'public-key', id: 'AQID' }] })),
      http.post('/api/auth/login/passkey', async ({ request }) => { sent = await request.json() as typeof sent; return HttpResponse.json(owner); }),
      ...home,
    );
    renderApp('/login');

    await signIn();
    await userEvent.click(await screen.findByRole('button', { name: 'Use a passkey' }));

    await waitFor(() => expect(location()).toBe('/'));
    const publicKey = (get.mock.calls[0]?.[0] as CredentialRequestOptions).publicKey as PublicKeyCredentialRequestOptions;
    expect(new Uint8Array(publicKey.challenge as ArrayBuffer)).toEqual(new Uint8Array([0, 1, 2]));
    expect(sent?.twoFactorToken).toBe('challenge-1');
    expect(JSON.parse(sent?.credential ?? '{}')).toMatchObject({
      rawId: 'AQID', type: 'public-key', response: { authenticatorData: 'BA', clientDataJSON: 'BQ', signature: 'Bg', userHandle: 'Bw' },
    });
  });
});
