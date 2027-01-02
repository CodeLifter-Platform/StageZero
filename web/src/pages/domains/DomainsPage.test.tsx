import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { CloudflareCredential, ManagedDomain } from '../../api/types';
import { pickDomain } from '../../app/domains';
import { DOMAIN_KEY } from '../../app/preferences';
import { server } from '../../test/server';
import { owner, renderApp, sessionInfo } from '../../test/render';

const domain = (zoneId: string, name: string, over: Partial<ManagedDomain> = {}): ManagedDomain => ({
  zoneId, name, managesDns: true, dnsUpdatesEnabled: true, recordCount: 0, tunnelName: null, routeCount: 0, ...over,
});

const credential = (isConfigured: boolean): CloudflareCredential => ({
  status: {
    isConfigured, isReadable: isConfigured, accountId: 'acct', accountName: 'Home', tokenId: null,
    expiresOn: null, verifiedAt: null, updatedAt: null,
  },
  required: [],
  checks: null,
});

function signedIn(domains: ManagedDomain[], hasToken = true) {
  server.use(
    http.get('/api/auth/session', () => HttpResponse.json(sessionInfo({ user: owner }))),
    http.get('/api/ip/current', () => HttpResponse.json({ ipAddress: null, lastChecked: null })),
    http.get('/api/domains', () => HttpResponse.json(domains)),
    http.get('/api/settings/cloudflare', () => HttpResponse.json(credential(hasToken))),
    http.get('/api/dns/zones', () => HttpResponse.json([{ id: 'z-home', name: 'home.example' }, { id: 'z-lab', name: 'lab.example' }])),
  );
}

const rowOf = (cell: HTMLElement) => cell.closest('tr') as HTMLElement;

describe('which domain is selected', () => {
  const plain = domain('z-a', 'a.example');
  const live = domain('z-b', 'b.example', { tunnelName: 't' });

  it('is the remembered one, else the one with a tunnel, else the first', () => {
    expect(pickDomain([plain, live], 'z-a')).toBe(plain);
    expect(pickDomain([plain, live], null)).toBe(live);
    expect(pickDomain([plain, live], 'z-removed')).toBe(live);
    expect(pickDomain([plain], null)).toBe(plain);
    expect(pickDomain([], 'z-a')).toBeNull();
  });
});

describe('the Domains page', () => {
  it('adds a zone the token can see, by its ID alone, and selects it', async () => {
    const domains = [domain('z-home', 'home.example')];
    signedIn(domains);
    let sent: unknown;
    server.use(http.post('/api/domains', async ({ request }) => {
      sent = await request.json();
      domains.push(domain('z-lab', 'lab.example'));
      return HttpResponse.json(domains[1]);
    }));
    renderApp('/domains');

    await userEvent.click(await screen.findByRole('button', { name: 'Load domains' }));
    const zones = await screen.findByRole('table', { name: 'Domains this token can manage' });
    expect(within(rowOf(within(zones).getByText('home.example'))).getByText('Added')).toBeInTheDocument();
    const lab = rowOf(within(zones).getByText('lab.example'));
    await userEvent.click(within(lab).getByRole('button', { name: 'Add domain' }));

    expect(await within(lab).findByText('Added')).toBeInTheDocument();
    expect(sent).toEqual({ zoneId: 'z-lab' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Domain' })).toHaveValue('z-lab'));
    expect(localStorage.getItem(DOMAIN_KEY)).toBe('z-lab');
  });

  it('sends the person to Settings when no token is saved', async () => {
    signedIn([], false);
    renderApp('/domains');

    expect(await screen.findByText('No Cloudflare API token saved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load domains' })).not.toBeInTheDocument();
  });

  it('asks before removing one, and shows why when it is refused', async () => {
    signedIn([domain('z-home', 'home.example', { routeCount: 1, tunnelName: 't' })]);
    server.use(http.delete('/api/domains/z-home', () => HttpResponse.json({ title: 'home.example has 1 tunnel route(s).' }, { status: 409 })));
    renderApp('/domains');

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for home.example' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Nothing changes at Cloudflare');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    expect(await screen.findByText('home.example has 1 tunnel route(s).')).toBeInTheDocument();
  });
});
