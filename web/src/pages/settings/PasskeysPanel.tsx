import { useState } from 'react';
import { api } from '../../api/client';
import type { Passkey, SecurityView } from '../../api/types';
import { formatDateTime } from '../../app/format';
import { useToast } from '../../app/toast';
import { createPasskey, passkeyErrorMessage, passkeysSupported } from '../../app/webauthn';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Notice } from '../../components/Notice';
import { Button, DataTable, Dialog, Input, type DataColumn } from '../../ui';

/** Passkeys: another way through the second step of sign-in, from a device's screen lock or a security key. */
export function PasskeysPanel({ status, onChanged }: { status: SecurityView; onChanged: () => Promise<void> }) {
  const notify = useToast();
  const [renaming, setRenaming] = useState<Passkey | null>(null);
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (err) { setError(passkeyErrorMessage(err)); } finally { setBusy(false); }
  };

  const startRename = (p: Passkey) => { setName(p.name); setRenaming(p); };

  const add = () => run(async () => {
    const options = await api.security.passkeyOptions();
    const added = await api.security.addPasskey(await createPasskey(options));
    await onChanged();
    notify('Passkey added', 'success');
    startRename(added); // name it straight away
  });

  const rename = (passkey: Passkey) => run(async () => {
    await api.security.renamePasskey(passkey.id, name.trim());
    setRenaming(null);
    await onChanged();
  });

  const remove = (passkey: Passkey) => run(async () => {
    await api.security.deletePasskey(passkey.id);
    setRemoving(null);
    await onChanged();
    notify('Passkey deleted', 'success');
  });

  const columns: DataColumn<Passkey>[] = [
    { key: 'name', label: 'Name', render: (p) => <span className="sz-strong">{p.name}</span> },
    { key: 'createdAt', label: 'Added', width: 170, render: (p) => formatDateTime(p.createdAt) },
    { key: 'lastUsedAt', label: 'Last used', width: 170, render: (p) => (p.lastUsedAt ? formatDateTime(p.lastUsedAt) : 'Never') },
    {
      key: 'actions', label: '', width: 170, align: 'right', render: (p) => (
        <div className="sz-row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" size="sm" onClick={() => startRename(p)}>Rename</Button>
          <Button variant="ghost" size="sm" onClick={() => setRemoving(p)}>Delete</Button>
        </div>
      ),
    },
  ];

  return (
    <div className="sz-stack">
      <p className="sz-small sz-muted">
        {status.twoFactorEnabled
          ? 'At the second step of sign-in, a passkey on this device or a security key can stand in for the authenticator code.'
          : 'A passkey stands in for the authenticator code at the second step of sign-in, so it is used once two-factor sign-in is on.'}
        {' '}A passkey works on the address it was added from.
      </p>
      <DataTable caption="Passkeys" columns={columns} rows={status.passkeys} rowKey={(p) => p.id} empty="No passkeys yet." />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {passkeysSupported()
        ? <div><Button variant="outline" disabled={busy} onClick={() => void add()}>Add a passkey</Button></div>
        : <p className="sz-small sz-muted">This browser can't use passkeys here. Passkeys need https (or localhost).</p>}

      <Dialog
        open={renaming !== null}
        onClose={busy ? undefined : () => setRenaming(null)}
        title="Name this passkey"
        footer={<>
          <Button variant="ghost" disabled={busy} onClick={() => setRenaming(null)}>Cancel</Button>
          <Button disabled={busy || !name.trim()} onClick={() => { if (renaming) void rename(renaming); }}>Save</Button>
        </>}
      >
        <Input label="Name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)}
          hint="Something you'll recognise, like the device it lives on." />
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        busy={busy}
        title="Delete this passkey?"
        message={`${removing?.name ?? 'This passkey'} will no longer sign you in. Remove it from the device too.`}
        onCancel={() => setRemoving(null)}
        onConfirm={() => { if (removing) void remove(removing); }}
      />
    </div>
  );
}
