import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import type { CloudflareCredentialStatus, CloudflareZone, SetupView, TunnelConfig, TunnelInfo } from '../../api/types';
import { useDomains } from '../../app/domains';
import { useToast } from '../../app/toast';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Loading } from '../../components/Loading';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { useDocumentTitle } from '../../components/useDocumentTitle';
import { Badge, Button, Card, DataTable, Input, Select, Tabs, type DataColumn } from '../../ui';

export type ConnectorOs = 'macos' | 'windows' | 'linux' | 'docker';

/** The install commands for the connector, per host OS, with the token filled in. */
export function connectorInstructions(os: ConnectorOs, token: string): { commands: string; note: string } {
  switch (os) {
    case 'macos':
      return {
        commands: `brew install cloudflared\nsudo cloudflared service install ${token}`,
        note: 'Installs a launchd service. Verify with: sudo launchctl list | grep cloudflared',
      };
    case 'windows':
      return {
        commands: `winget install --id Cloudflare.cloudflared\ncloudflared service install ${token}`,
        note: 'Run in an Administrator terminal. Verify with: Get-Service cloudflared',
      };
    case 'linux':
      return {
        commands: [
          'curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg \\',
          '  | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null',
          'echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" \\',
          '  | sudo tee /etc/apt/sources.list.d/cloudflared.list',
          'sudo apt update && sudo apt install cloudflared',
          `sudo cloudflared service install ${token}`,
        ].join('\n'),
        note: 'Installs a systemd unit. Verify with: systemctl status cloudflared',
      };
    case 'docker':
      return {
        commands: `echo "TUNNEL_TOKEN=${token}" >> .env\ndocker compose --profile tunnel up -d`,
        note: 'Run in the StageZero checkout: the token goes in .env, then the release stack starts with the cloudflared sidecar. The connector stops when the stack does; a host service is more resilient.',
      };
  }
}

/** The browser's OS as the first tab; the person can switch, since the server may differ. */
export function guessOs(userAgent: string): ConnectorOs {
  if (/Mac/i.test(userAgent)) return 'macos';
  if (/Win/i.test(userAgent)) return 'windows';
  return 'linux';
}

const OS_TABS = [
  { id: 'macos', label: 'macOS' },
  { id: 'windows', label: 'Windows' },
  { id: 'linux', label: 'Linux' },
  { id: 'docker', label: 'Docker' },
];

export function TunnelSettingsPage() {
  useDocumentTitle('Tunnel Setup');
  const notify = useToast();
  const navigate = useNavigate();
  const { selected, select, refresh } = useDomains();
  const selectedId = selected?.zoneId ?? null;
  const [saved, setSaved] = useState<TunnelConfig | null | undefined>(undefined);
  const [credential, setCredential] = useState<CloudflareCredentialStatus | null>(null);
  const [zones, setZones] = useState<CloudflareZone[]>([]);
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);
  const [zoneId, setZoneId] = useState('');
  const [tunnelName, setTunnelName] = useState('stagezero');
  const [connectorToken, setConnectorToken] = useState<string | null>(null);
  const [wasAdopted, setWasAdopted] = useState(false);
  const [sharedWith, setSharedWith] = useState<string[]>([]);
  const [os, setOs] = useState<ConnectorOs>(() => guessOs(navigator.userAgent));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);

  // Everything here is about one domain: start over when another is picked, so a token or a
  // tunnel name can't carry from one domain to the next.
  /** The domain a first tunnel has just made managed: its result is on screen, so don't start over. */
  const justSetUp = useRef<string | null>(null);
  useEffect(() => {
    if (selectedId && justSetUp.current === selectedId) { justSetUp.current = null; return undefined; }
    let live = true;
    setError(null);
    setConnectorToken(null);
    setSharedWith([]);
    setConfirmingDisconnect(false);
    if (!selectedId) { setSaved(null); return undefined; }
    setSaved(undefined);
    setZoneId(selectedId);
    setTunnelName('stagezero');
    api.tunnel.config(selectedId)
      .then(({ config }) => {
        if (!live) return;
        setSaved(config);
        if (config?.tunnelName) setTunnelName(config.tunnelName);
      })
      .catch((err: Error) => { if (live) { setSaved(null); setError(err.message); } });
    return () => { live = false; };
  }, [selectedId]);

  useEffect(() => {
    api.settings.cloudflare()
      .then((c) => setCredential(c.status))
      .catch((err: Error) => setError(err.message));
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  const connect = () => run(async () => {
    const result = await api.tunnel.loadAccount();
    setZones(result.zones);
    setTunnels(result.tunnels);
    if (!selectedId) setZoneId(result.zones[0]?.id ?? '');
    notify(`Found ${result.zones.length} zone(s) and ${result.tunnels.length} tunnel(s)`, 'success');
  });

  const finish = async (result: SetupView) => {
    if (result.config.zoneId && result.config.zoneId !== selectedId) {
      justSetUp.current = result.config.zoneId;
      select(result.config.zoneId);
    }
    await refresh();
    setSaved(result.config);
    setConnectorToken(result.connectorToken);
    setWasAdopted(result.wasLocallyManaged);
    setSharedWith(result.sharedWith);
    setTunnels((await api.tunnel.loadAccount()).tunnels);
  };

  const create = () => run(async () => {
    await finish(await api.tunnel.create(zoneId, tunnelName.trim()));
    notify('Tunnel created', 'success');
  });

  const adopt = (tunnel: TunnelInfo) => run(async () => {
    await finish(await api.tunnel.adopt(zoneId, tunnel.id));
    notify(tunnel.usedBy.length > 0 ? `Sharing tunnel ${tunnel.name}` : `Adopted tunnel ${tunnel.name}`, 'success');
  });

  const showToken = () => run(async () => {
    setSharedWith([]);
    setConnectorToken((await api.tunnel.connectorToken(zoneId)).connectorToken);
  });

  const disconnect = () => run(async () => {
    await api.tunnel.clear(zoneId);
    setSaved(null);
    setConnectorToken(null);
    setZones([]);
    setTunnels([]);
    setConfirmingDisconnect(false);
    notify('Tunnel configuration cleared', 'success');
    await refresh();
  });

  if (saved === undefined) return <Loading />;

  // The saved token may not cover a domain that was added with an earlier one.
  const zoneReachable = zones.some((z) => z.id === zoneId);

  const tunnelColumns: DataColumn<TunnelInfo>[] = [
    { key: 'name', label: 'Name', render: (t) => <span>{t.name} <span className="sz-mono sz-muted sz-xs">{t.id}</span></span> },
    {
      key: 'config', label: 'Config', width: 140,
      render: (t) => (t.isRemotelyManaged
        ? <Badge tone="success">Remote</Badge>
        : <Badge tone="warning" title="Switched to remotely-managed config on adopt">Local file</Badge>),
    },
    {
      key: 'usedBy', label: 'Used by',
      render: (t) => (t.usedBy.length > 0 ? t.usedBy.join(', ') : <span className="sz-muted">Nothing in StageZero</span>),
    },
    {
      key: 'adopt', label: '', width: 130,
      render: (t) => (t.id === saved?.tunnelId
        ? <Badge tone="success">In use</Badge>
        : <Button variant="outline" size="sm" disabled={busy || !zoneReachable} onClick={() => void adopt(t)}>
            {t.usedBy.length > 0 ? 'Share' : 'Adopt'}
          </Button>),
    },
  ];

  const instructions = connectorToken && sharedWith.length === 0 ? connectorInstructions(os, connectorToken) : null;
  const usableToken = credential?.isConfigured === true && credential.isReadable;
  const openSettings = <Button size="sm" onClick={() => navigate('/settings')}>Open Settings</Button>;

  return (
    <div className="sz-page sz-page-narrow">
      <PageHeader title="Cloudflare Tunnel Setup">
        {selected ? <>The tunnel for <strong>{selected.name}</strong>. </> : null}
        StageZero manages its routes through the Cloudflare API, with the token saved in Settings. Pick a tunnel here, then install the connector on the host.
      </PageHeader>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {saved ? (
        <Card>
          <div className="sz-stack">
            <h2>Current configuration</h2>
            <dl className="sz-kv">
              <dt>Tunnel</dt><dd>{saved.tunnelName}</dd>
              <dt>Tunnel ID</dt><dd className="sz-mono sz-break">{saved.tunnelId}</dd>
              <dt>Domain</dt><dd>{saved.zoneName}</dd>
              <dt>Account ID</dt><dd className="sz-mono sz-break">{credential?.accountId ?? '-'}</dd>
            </dl>
            <div className="sz-row">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void showToken()}>Show connector token</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmingDisconnect(true)}>Disconnect</Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card>
        <div className="sz-stack">
          <h2>1. Cloudflare account</h2>
          {credential === null ? null : !usableToken ? (
            <Notice tone="warning" title="No Cloudflare API token saved" action={openSettings}>
              The tunnel uses the one Cloudflare token saved in Settings (your email, top right). Add it there, with the permissions
              listed on that page, then come back.
            </Notice>
          ) : !credential.accountId ? (
            <Notice tone="warning" title="The saved token has no account permissions" action={openSettings}>
              It can manage DNS, but the tunnel and Access need the Account permissions. Replace it in Settings.
            </Notice>
          ) : (
            <>
              <dl className="sz-kv">
                <dt>Account</dt>
                <dd>{credential.accountName ?? ''} <span className="sz-mono sz-muted sz-break">{credential.accountId}</span></dd>
              </dl>
              <span className="sz-xs sz-muted">From the token saved in Settings. Change it there.</span>
              <div className="sz-row">
                <Button disabled={busy} onClick={() => void connect()}>{busy ? 'Working…' : 'Connect'}</Button>
              </div>
            </>
          )}
        </div>
      </Card>

      {zones.length > 0 ? (
        <Card>
          <div className="sz-stack">
            <h2>{selected ? `2. Tunnel for ${selected.name}` : '2. Domain and tunnel'}</h2>
            {selected ? (zoneReachable ? null : (
              <Notice tone="warning" title={`The saved token can't see ${selected.name}`} action={openSettings}>
                Add the domain to the token's zone resources at Cloudflare, or save a token that covers it, then connect again.
              </Notice>
            )) : (
              <>
                <Select label="Domain" value={zoneId} disabled={busy} onChange={(e) => setZoneId(e.target.value)}>
                  {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                </Select>
                <span className="sz-xs sz-muted">Hostnames you publish must belong to this domain.</span>
              </>
            )}
            {tunnels.length > 0 ? (
              <>
                <h3>Use an existing tunnel</h3>
                <p className="sz-small sz-muted">
                  A tunnel another domain here uses can be shared: one connector serves them all, and no domain's routes are touched.
                </p>
                <Notice tone="warning">
                  Adopting any other tunnel that serves traffic will interrupt it. StageZero becomes the source of truth for its routes,
                  so any hostnames it already serves must be re-created here before they work again.
                </Notice>
                <DataTable caption="Tunnels on the account" density="standard" columns={tunnelColumns} rows={tunnels} rowKey={(t) => t.id} />
              </>
            ) : null}
            <h3>Or create a new one</h3>
            <Input label="Tunnel name" placeholder="stagezero" value={tunnelName} disabled={busy} onChange={(e) => setTunnelName(e.target.value)} />
            <div className="sz-row">
              <Button disabled={busy || !tunnelName.trim() || !zoneReachable} onClick={() => void create()}>Create tunnel</Button>
            </div>
          </div>
        </Card>
      ) : null}

      {sharedWith.length > 0 ? (
        <Notice tone="success" title="Nothing to install"
          action={<Button size="sm" onClick={() => navigate('/tunnel-routes')}>Go to tunnel routes</Button>}>
          This tunnel is shared with {sharedWith.join(', ')}, and the connector already running for it serves this domain too.
        </Notice>
      ) : null}

      {instructions ? (
        <Card>
          <div className="sz-stack">
            <h2>3. Install the connector</h2>
            <Notice tone="warning">Treat this token like a password: anyone holding it can serve traffic through your tunnel.</Notice>
            <pre className="sz-code" aria-label="Connector token">{connectorToken}</pre>
            <p className="sz-small">Run these on the machine that should serve the traffic:</p>
            <Tabs tabs={OS_TABS} value={os} onChange={(id) => setOs(id as ConnectorOs)} />
            <pre className="sz-code">{instructions.commands}</pre>
            <span className="sz-xs sz-muted">{instructions.note}</span>
            {wasAdopted ? (
              <Notice>
                This tunnel previously used a local <code>config.yml</code>. After installing with the token above, run{' '}
                <code>cloudflared service uninstall</code> for the old service first, then delete the old <code>config.yml</code> so it can't take precedence.
              </Notice>
            ) : null}
            <div className="sz-row"><Button onClick={() => navigate('/tunnel-routes')}>Go to tunnel routes</Button></div>
          </div>
        </Card>
      ) : null}

      <ConfirmDialog open={confirmingDisconnect} busy={busy} title="Disconnect the tunnel" confirmLabel="Disconnect"
        message="Forget the saved tunnel? The tunnel and its routes stay on Cloudflare; StageZero stops managing them until you connect again. The Cloudflare token in Settings is kept."
        onCancel={() => setConfirmingDisconnect(false)} onConfirm={() => void disconnect()} />
    </div>
  );
}
