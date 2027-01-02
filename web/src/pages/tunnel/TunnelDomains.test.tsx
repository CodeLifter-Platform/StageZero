import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { ManagedDomain, TunnelInfo } from '../../api/types';
import { server } from '../../test/server';
import { owner, renderApp, sessionInfo } from '../../test/render';

const domain = (zoneId: string, name: string, tunnelName: string | null): ManagedDomain => ({
  zoneId, name, managesDns: true, dnsUpdatesEnabled: true, recordCount: 0, tunnelName, routeCount: 0,
});
const first = domain('z-first', 'first.example', 'home');
const second = domain('z-second', 'second.example', null);
const tunnel: TunnelInfo = { id: 't-1', name: 'home', isRemotelyManaged: true, status: 'healthy', usedBy: ['first.example'] };
const zones = [{ id: 'z-first', name: 'first.example' }, { id: 'z-second', name: 'second.example' }];

function signedIn(domains: ManagedDomain[]) {
  server.use(
    http.get('/api/auth/session', () => HttpResponse.json(sessionInfo({ user: owner }))),
    http.get('/api/ip/current', () => HttpResponse.json({ ipAddress: null, lastChecked: null })),
    http.get('/api/domains', () => HttpResponse.json(domains)),
    http.get('/api/settings/cloudflare', () => HttpResponse.json({
      status: {
        isConfigured: true, isReadable: true, accountId: 'acct', accountName: 'Home', tokenId: null,
        expiresOn: null, verifiedAt: null, updatedAt: null,
      },
      required: [], checks: null,
    })),
    http.get('/api/tunnel/account', () => HttpResponse.json({ zones, tunnels: [tunnel] })),
    http.get('/api/tunnel/config', ({ request }) => HttpResponse.json({
      config: new URL(request.url).searchParams.get('zoneId') === 'z-first'
        ? { zoneId: 'z-first', zoneName: 'first.example', tunnelId: 't-1', tunnelName: 'home' } : null,
    })),
    http.get('/api/tunnel/routes', ({ request }) => {
      const zoneId = new URL(request.url).searchParams.get('zoneId');
      return HttpResponse.json(zoneId === 'z-first'
        ? { isConfigured: true, tunnelName: 'home', zoneName: 'first.example', routes: [] }
        : { isConfigured: false, tunnelName: null, zoneName: null, routes: [] });
    }),
  );
}

const pick = (name: string) => userEvent.selectOptions(screen.getByRole('combobox', { name: 'Domain' }), name);

describe('the tunnel screens', () => {
  it('ask for the selected domain\'s routes and say when it has no tunnel', async () => {
    signedIn([first, second]);
    renderApp('/tunnel-routes');
    expect(await screen.findByText(/Connected to tunnel/)).toHaveTextContent('first.example');

    await pick('second.example');
    expect(await screen.findByText("second.example doesn't have a tunnel yet")).toBeInTheDocument();
    expect(screen.queryByText(/Connected to tunnel/)).not.toBeInTheDocument();
  });

  it('say so when the domain list cannot be loaded, and recover', async () => {
    signedIn([first]);
    server.use(http.get('/api/domains', () => HttpResponse.json({ title: 'The database is busy.' }, { status: 503 }), { once: true }));
    renderApp('/tunnel-routes');
    expect(await screen.findByText("Couldn't load the domains")).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Connected to tunnel/)).toBeInTheDocument();
  });

  it('blame the token, not the setup, when a domain with a tunnel cannot be reached', async () => {
    signedIn([{ ...second, tunnelName: 'home' }]);
    renderApp('/tunnel-routes');
    expect(await screen.findByText("StageZero can't reach this domain's tunnel")).toBeInTheDocument();
    expect(screen.queryByText(/doesn't have a tunnel yet/)).not.toBeInTheDocument();
  });

  it('never carry a connector token from one domain to the next', async () => {
    signedIn([first, second]);
    server.use(http.post('/api/tunnel/connector-token', ({ request }) => {
      expect(new URL(request.url).searchParams.get('zoneId')).toBe('z-first');
      return HttpResponse.json({ connectorToken: 'secret-token' });
    }));
    renderApp('/tunnel-settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Show connector token' }));
    expect(await screen.findByLabelText('Connector token')).toHaveTextContent('secret-token');

    await pick('second.example');
    await waitFor(() => expect(screen.queryByText('Current configuration')).not.toBeInTheDocument());
    expect(screen.queryByLabelText('Connector token')).not.toBeInTheDocument();
  });

  it('share another domain\'s tunnel without a connector to install', async () => {
    signedIn([first, second]);
    let sent: unknown;
    server.use(http.post('/api/tunnel/adopt', async ({ request }) => {
      sent = await request.json();
      return HttpResponse.json({
        config: { zoneId: 'z-second', zoneName: 'second.example', tunnelId: 't-1', tunnelName: 'home' },
        connectorToken: 'secret-token', wasLocallyManaged: false, sharedWith: ['first.example'],
      });
    }));
    renderApp('/tunnel-settings');
    await screen.findByText('Current configuration');
    await pick('second.example');
    await userEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    const tunnels = await screen.findByRole('table', { name: 'Tunnels on the account' });
    await userEvent.click(within(tunnels).getByRole('button', { name: 'Share' }));

    expect(await screen.findByText('Nothing to install')).toBeInTheDocument();
    expect(screen.queryByLabelText('Connector token')).not.toBeInTheDocument();
    expect(sent).toEqual({ zoneId: 'z-second', tunnelId: 't-1' });
  });

  it('set up a fresh install\'s first domain and keep its connector token on screen', async () => {
    const domains: ManagedDomain[] = [];
    signedIn(domains);
    server.use(http.post('/api/tunnel/create', () => {
      domains.push({ ...second, tunnelName: 'stagezero' });
      return HttpResponse.json({
        config: { zoneId: 'z-second', zoneName: 'second.example', tunnelId: 't-2', tunnelName: 'stagezero' },
        connectorToken: 'secret-token', wasLocallyManaged: false, sharedWith: [],
      });
    }));
    renderApp('/tunnel-settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Domain' }), 'second.example');
    await userEvent.click(screen.getByRole('button', { name: 'Create tunnel' }));

    await screen.findByText('2. Tunnel for second.example');
    expect(await screen.findByLabelText('Connector token')).toHaveTextContent('secret-token');
  });
});
