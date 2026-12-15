import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Passkey, SecurityView } from '../../api/types';
import { server } from '../../test/server';
import { owner, renderApp, sessionInfo } from '../../test/render';

const off: SecurityView = { twoFactorEnabled: false, hasAuthenticator: false, recoveryCodesLeft: 0, passkeys: [] };
const laptop: Passkey = { id: '0193f4c2-7a1b-7c3d-8e4f-5a6b7c8d9e0f', name: 'Laptop', createdAt: '2026-12-14T12:00:00Z', lastUsedAt: null };

/** Signed in on Settings → Sign-in security, with the server's state in `state.current`. */
function open(initial: SecurityView) {
  const state = { current: initial };
  server.use(
    http.get('/api/auth/session', () => HttpResponse.json(sessionInfo({ user: owner }))),
    http.get('/api/ip/current', () => HttpResponse.json({ ipAddress: null, lastChecked: null })),
    http.get('/api/settings/security', () => HttpResponse.json(state.current)),
    // The page loads the Cloudflare section's state whichever section is open.
    http.get('/api/settings/cloudflare', () => HttpResponse.json({ status: { isConfigured: true }, required: [], checks: null })),
  );
  renderApp('/settings?section=security');
  return state;
}

describe('two-factor sign-in on Settings', () => {
  it('turns on after verifying a code from the app, and shows the recovery codes once', async () => {
    let sentCode: unknown;
    const state = open(off);
    server.use(
      http.post('/api/settings/security/authenticator', () =>
        HttpResponse.json({ sharedKey: 'abcd efgh ijkl mnop', authenticatorUri: 'otpauth://totp/StageZero:owner%40example.com?secret=ABCD' })),
      http.post('/api/settings/security/two-factor/enable', async ({ request }) => {
        sentCode = await request.json();
        state.current = { ...off, twoFactorEnabled: true, hasAuthenticator: true, recoveryCodesLeft: 2 };
        return HttpResponse.json({ recoveryCodes: ['AAAA-BBBB-CCCC-DDDD', 'EEEE-FFFF-GGGG-HHHH'] });
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Set up an authenticator app' }));
    expect(await screen.findByDisplayValue('abcd efgh ijkl mnop')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in an authenticator app' })).toHaveAttribute('href', expect.stringMatching(/^otpauth:\/\/totp\//));
    await userEvent.type(screen.getByLabelText(/^Code from the app/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and turn on' }));

    const codes = await screen.findByRole('region', { name: 'Recovery codes' });
    expect(within(codes).getByText(/AAAA-BBBB-CCCC-DDDD/)).toBeInTheDocument();
    expect(sentCode).toEqual({ code: '123456' });
    expect(await screen.findByText('On')).toBeInTheDocument();
    expect(screen.getByText('2 recovery codes left. Generate a new set before you run out.')).toBeInTheDocument();

    await userEvent.click(within(codes).getByRole('button', { name: 'I have saved them' }));
    expect(screen.queryByRole('region', { name: 'Recovery codes' })).not.toBeInTheDocument();
  });

  it('keeps it off and says why when the code is wrong', async () => {
    open(off);
    server.use(
      http.post('/api/settings/security/authenticator', () => HttpResponse.json({ sharedKey: 'abcd', authenticatorUri: 'otpauth://totp/x' })),
      http.post('/api/settings/security/two-factor/enable', () =>
        HttpResponse.json({ title: 'That code is not valid. Check the app shows the right account and the time on this device is correct.', status: 400 }, { status: 400 })),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Set up an authenticator app' }));
    await userEvent.type(await screen.findByLabelText(/^Code from the app/), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and turn on' }));

    expect(await screen.findByText(/That code is not valid/)).toBeInTheDocument();
    expect(screen.getByText('Off')).toBeInTheDocument();
  });

  it('turns off only after confirming', async () => {
    let calls = 0;
    const state = open({ ...off, twoFactorEnabled: true, hasAuthenticator: true, recoveryCodesLeft: 10 });
    server.use(http.post('/api/settings/security/two-factor/disable', () => {
      calls++;
      state.current = { ...off, hasAuthenticator: true, recoveryCodesLeft: 10 };
      return new HttpResponse(null, { status: 204 });
    }));

    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    const dialog = await screen.findByRole('dialog');
    expect(calls).toBe(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));

    await waitFor(() => expect(screen.getByText('Off')).toBeInTheDocument());
    expect(calls).toBe(1);
  });

  it('shows a new set of recovery codes after confirming', async () => {
    open({ ...off, twoFactorEnabled: true, hasAuthenticator: true, recoveryCodesLeft: 1 });
    server.use(http.post('/api/settings/security/recovery-codes', () => HttpResponse.json({ recoveryCodes: ['JJJJ-KKKK-LLLL-MMMM'] })));

    await userEvent.click(await screen.findByRole('button', { name: 'New recovery codes' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Generate' }));

    expect(await screen.findByText(/JJJJ-KKKK-LLLL-MMMM/)).toBeInTheDocument();
  });
});

describe('passkeys on Settings', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('lists passkeys, renames one and deletes one after confirming', async () => {
    let renamedTo: unknown;
    let deleted = '';
    const state = open({ ...off, passkeys: [laptop] });
    server.use(
      http.put('/api/settings/security/passkeys/:id', async ({ request }) => {
        renamedTo = await request.json();
        state.current = { ...state.current, passkeys: [{ ...laptop, name: 'Work laptop' }] };
        return HttpResponse.json(state.current.passkeys[0]);
      }),
      http.delete('/api/settings/security/passkeys/:id', ({ params }) => {
        deleted = params.id as string;
        state.current = { ...state.current, passkeys: [] };
        return new HttpResponse(null, { status: 204 });
      }),
    );

    expect(await screen.findByText('Laptop')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const nameField = within(await screen.findByRole('dialog', { name: 'Name this passkey' })).getByRole('textbox');
    await userEvent.clear(nameField);
    await userEvent.type(nameField, 'Work laptop');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Work laptop')).toBeInTheDocument();
    expect(renamedTo).toEqual({ name: 'Work laptop' });

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('No passkeys yet.')).toBeInTheDocument();
    expect(deleted).toBe(laptop.id);
  });

  it('adds a passkey from the browser and asks for a name', async () => {
    const buffer = (bytes: number[]) => new Uint8Array(bytes).buffer;
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() { /* present */ });
    const create = vi.fn().mockResolvedValue({
      id: 'CQ', rawId: buffer([9]), type: 'public-key',
      response: { attestationObject: buffer([1]), clientDataJSON: buffer([2]), getTransports: () => ['internal'] },
      getClientExtensionResults: () => ({}),
    });
    Object.defineProperty(navigator, 'credentials', { value: { create }, configurable: true });
    let added: { credential: string } | undefined;
    const state = open(off);
    server.use(
      http.post('/api/settings/security/passkeys/options', () => HttpResponse.json({
        challenge: 'AAEC', rp: { id: 'localhost', name: 'StageZero' }, user: { id: 'BwgJ', name: 'owner@example.com', displayName: 'owner@example.com' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }], excludeCredentials: [],
      })),
      http.post('/api/settings/security/passkeys', async ({ request }) => {
        added = await request.json() as typeof added;
        const passkey = { ...laptop, name: 'Passkey 1' };
        state.current = { ...off, passkeys: [passkey] };
        return HttpResponse.json(passkey);
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));

    expect(await screen.findByRole('dialog', { name: 'Name this passkey' })).toBeInTheDocument();
    const publicKey = (create.mock.calls[0]?.[0] as CredentialCreationOptions).publicKey as PublicKeyCredentialCreationOptions;
    expect(new Uint8Array(publicKey.user.id as ArrayBuffer)).toEqual(new Uint8Array([7, 8, 9]));
    expect(JSON.parse(added?.credential ?? '{}')).toMatchObject({
      rawId: 'CQ', response: { attestationObject: 'AQ', clientDataJSON: 'Ag', transports: ['internal'] },
    });
  });

  it('says so when the browser cannot use passkeys', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined);
    open(off);

    expect(await screen.findByText(/This browser can't use passkeys here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).not.toBeInTheDocument();
  });
});
