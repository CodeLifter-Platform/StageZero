import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import type { CloudflareZone, ManagedDomain } from '../../api/types';
import { useDomains } from '../../app/domains';
import { useToast } from '../../app/toast';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Loading } from '../../components/Loading';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { useDocumentTitle } from '../../components/useDocumentTitle';
import { Badge, Button, Card, DataTable, Menu, StatusDot, type DataColumn, type MenuItem } from '../../ui';

/** Every domain StageZero manages, and adding or removing one. */
export function DomainsPage() {
  useDocumentTitle('Domains');
  const notify = useToast();
  const navigate = useNavigate();
  const { domains, error, selected, select, refresh } = useDomains();
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [zones, setZones] = useState<CloudflareZone[] | null>(null);
  const [removing, setRemoving] = useState<ManagedDomain | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // The counts change on the other screens.
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    api.settings.cloudflare()
      .then((c) => setHasToken(c.status.isConfigured && c.status.isReadable))
      .catch(() => setHasToken(null));
  }, []);

  const act = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try { await work(); } catch (err) { notify((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const loadZones = () => act('zones', async () => {
    const found = await api.dns.zones();
    setZones(found);
    notify(`Found ${found.length} domain(s)`, found.length > 0 ? 'success' : 'info');
  });

  const add = (zone: CloudflareZone) => act(`add-${zone.id}`, async () => {
    const added = await api.domains.add(zone.id);
    await refresh();
    select(added.zoneId);
    notify(`${added.name} added and selected`, 'success');
  });

  const remove = () => {
    if (!removing) return;
    void act('remove', async () => {
      await api.domains.remove(removing.zoneId);
      notify(`${removing.name} removed from StageZero`, 'success');
      setRemoving(null);
      await refresh();
    });
  };

  const open = (domain: ManagedDomain, path: string) => { select(domain.zoneId); navigate(path); };

  const columns: DataColumn<ManagedDomain>[] = [
    {
      key: 'name', label: 'Domain',
      render: (d) => (
        <span className="sz-row">
          <span className="sz-strong">{d.name}</span>
          {d.zoneId === selected?.zoneId ? <Badge tone="primary">Selected</Badge> : null}
        </span>
      ),
    },
    {
      key: 'dns', label: 'Dynamic DNS',
      render: (d) => (d.managesDns
        ? <StatusDot tone={d.dnsUpdatesEnabled ? 'success' : 'idle'} label={`${d.recordCount} record(s)${d.dnsUpdatesEnabled ? '' : ', updates off'}`} />
        : <span className="sz-muted">Not set up</span>),
    },
    { key: 'tunnel', label: 'Tunnel', render: (d) => d.tunnelName ?? <span className="sz-muted">Not set up</span> },
    { key: 'routes', label: 'Routes', width: 90, render: (d) => d.routeCount },
    {
      key: 'actions', label: '', width: 56, align: 'right',
      render: (d) => (
        <Menu label={`Actions for ${d.name}`} items={[
          ...(d.zoneId === selected?.zoneId ? [] : [{ label: 'Select', onSelect: () => select(d.zoneId) }]),
          { label: 'DNS', onSelect: () => open(d, '/dns-config') },
          { label: 'Tunnel setup', onSelect: () => open(d, '/tunnel-settings') },
          { label: 'Tunnel routes', onSelect: () => open(d, '/tunnel-routes') },
          { separator: true },
          { label: 'Remove', tone: 'danger', onSelect: () => setRemoving(d) },
        ] satisfies MenuItem[]} />
      ),
    },
  ];

  const zoneColumns: DataColumn<CloudflareZone>[] = [
    { key: 'name', label: 'Domain', render: (z) => <span>{z.name} <span className="sz-mono sz-muted sz-xs">{z.id}</span></span> },
    {
      key: 'add', label: '', width: 140,
      render: (z) => (domains?.some((d) => d.zoneId === z.id)
        ? <Badge tone="success">Added</Badge>
        : <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void add(z)}>
            {busy === `add-${z.id}` ? 'Adding…' : 'Add domain'}
          </Button>),
    },
  ];

  if (!domains && !error) return <Loading />;

  return (
    <div className="sz-page">
      <PageHeader title="Domains">
        Each domain has its own DNS records, tunnel and routes. Pick one here or in the top bar, and the DNS and tunnel screens follow.
      </PageHeader>

      {error ? <Notice tone="danger" title="Couldn't load the domains">{error}</Notice> : null}

      {domains ? (
        <Card>
          <DataTable caption="Managed domains" density="standard" columns={columns} rows={domains} rowKey={(d) => d.zoneId}
            empty="No domains yet. Add one below." />
        </Card>
      ) : null}

      <Card>
        <div className="sz-stack">
          <h2>Add a domain</h2>
          {hasToken === false ? (
            <Notice tone="warning" title="No Cloudflare API token saved"
              action={<Button size="sm" onClick={() => navigate('/settings')}>Open Settings</Button>}>
              StageZero reaches Cloudflare with the one token saved in Settings. Add it there, then come back to pick a domain.
            </Notice>
          ) : (
            <>
              <p className="sz-small sz-muted">
                A domain shows up here when it is on the same Cloudflare account and the token saved in{' '}
                <a href="/settings" onClick={(e) => { e.preventDefault(); navigate('/settings'); }}>Settings</a> covers it.
                If one is missing, add it to the token's zone resources at Cloudflare.
              </p>
              <div className="sz-row">
                <Button disabled={busy !== null} onClick={() => void loadZones()}>{busy === 'zones' ? 'Loading…' : 'Load domains'}</Button>
              </div>
            </>
          )}
          {zones ? (
            <DataTable caption="Domains this token can manage" density="standard" columns={zoneColumns}
              rows={zones} rowKey={(z) => z.id} empty="No domains found for this API token" />
          ) : null}
        </div>
      </Card>

      <ConfirmDialog open={removing !== null} busy={busy === 'remove'} title="Remove domain" confirmLabel="Remove"
        message={removing ? `Stop managing ${removing.name}? StageZero forgets its DNS records and its tunnel. Nothing changes at Cloudflare.` : ''}
        onCancel={() => setRemoving(null)} onConfirm={remove} />
    </div>
  );
}
