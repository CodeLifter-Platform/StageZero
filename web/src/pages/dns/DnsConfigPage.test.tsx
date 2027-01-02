import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { DnsProvider, ManagedDomain } from '../../api/types';
import { NAV } from '../../app/Shell';
import { server } from '../../test/server';
import { owner, renderApp, sessionInfo } from '../../test/render';

const home: DnsProvider = {
  id: 1, name: 'home.example', providerType: 'Cloudflare', zoneId: 'z-home', isActive: true,
  createdAt: '2026-10-01T00:00:00Z', lastUsedAt: null, records: [],
};

const domain = (zoneId: string, name: string, over: Partial<ManagedDomain> = {}): ManagedDomain => ({
  zoneId, name, managesDns: true, dnsUpdatesEnabled: true, recordCount: 0, tunnelName: null, routeCount: 0, ...over,
});

function signedIn(providers: DnsProvider[], domains = [domain('z-home', 'home.example')]) {
  server.use(
    http.get('/api/auth/session', () => HttpResponse.json(sessionInfo({ user: owner }))),
    http.get('/api/ip/current', () => HttpResponse.json({ ipAddress: null, lastChecked: null })),
    http.get('/api/dns/providers', () => HttpResponse.json(providers)),
    http.get('/api/domains', () => HttpResponse.json(domains)),
  );
}

describe('DNS for the selected domain', () => {
  const lab: DnsProvider = { ...home, id: 2, name: 'lab.example', zoneId: 'z-lab' };

  it('shows only that domain, and follows the picker', async () => {
    signedIn([home, lab], [domain('z-home', 'home.example'), domain('z-lab', 'lab.example')]);
    renderApp('/dns-config');

    expect(await screen.findByRole('table', { name: 'DNS records for home.example' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'DNS records for lab.example' })).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Domain' }), 'lab.example');
    expect(screen.getByRole('table', { name: 'DNS records for lab.example' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'DNS records for home.example' })).not.toBeInTheDocument();
  });

  it('offers to start DNS for a domain that only has a tunnel', async () => {
    const providers: DnsProvider[] = [];
    signedIn(providers, [domain('z-home', 'home.example', { managesDns: false, tunnelName: 't' })]);
    let sent: unknown;
    server.use(http.post('/api/domains', async ({ request }) => {
      sent = await request.json();
      providers.push(home);
      return HttpResponse.json(domain('z-home', 'home.example'));
    }));
    renderApp('/dns-config');

    await userEvent.click(await screen.findByRole('button', { name: 'Manage its DNS' }));
    expect(await screen.findByRole('table', { name: 'DNS records for home.example' })).toBeInTheDocument();
    expect(sent).toEqual({ zoneId: 'z-home' });
  });

  it('points to Domains when there are none', async () => {
    signedIn([], []);
    server.use(http.get('/api/settings/cloudflare', () => HttpResponse.json({ title: 'Not here.' }, { status: 404 })));
    renderApp('/dns-config');

    await userEvent.click(await screen.findByRole('button', { name: 'Go to Domains' }));
    expect(screen.getByTestId('location').textContent).toBe('/domains');
  });
});

describe('the navigation', () => {
  it('puts Tunnel Setup before Tunnel Routes', () => {
    const labels = NAV.map((n) => n.label);
    expect(labels.indexOf('Tunnel Setup')).toBeLessThan(labels.indexOf('Tunnel Routes'));
  });
});

describe('a DNS record row', () => {
  const record = (over: Partial<DnsProvider['records'][number]>): DnsProvider['records'][number] => ({
    id: 1, providerId: 1, recordName: 'home.example', recordType: 'A', recordId: 'r1', autoUpdate: true,
    autoUpdateSupported: true, autoUpdateUnavailableReason: null, content: null, lastIpAddress: '203.0.113.7',
    lastUpdatedAt: null, ...over,
  });

  it('keeps its actions behind one menu, offers the tunnel route only for a CNAME, and confirms a delete', async () => {
    signedIn([{ ...home, records: [
      record({}),
      record({ id: 2, recordName: 'app.home.example', recordType: 'CNAME', recordId: 'r2', content: 'home.example' }),
    ] }]);
    renderApp('/dns-config');
    const user = userEvent.setup();

    const aTrigger = await screen.findByRole('button', { name: 'Actions for home.example' });
    expect(aTrigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();

    await user.click(aTrigger);
    const menu = screen.getByRole('menu', { name: 'Actions for home.example' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Edit', 'Delete']);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(aTrigger).toHaveFocus();

    aTrigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Actions for app.home.example' }));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent))
      .toEqual(['Edit', 'Tunnel route', 'Delete']);
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(within(await screen.findByRole('dialog')).getByText('Delete DNS record')).toBeInTheDocument();
  });
});
