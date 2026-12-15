import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import type { AuthenticatorSetup, SecurityView } from '../../api/types';
import { useToast } from '../../app/toast';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Notice } from '../../components/Notice';
import { Badge, Button, Input } from '../../ui';
import { RecoveryCodesNotice } from './RecoveryCodesNotice';

type Confirming = 'disable' | 'reset' | 'regenerate' | null;

const CONFIRM: Record<Exclude<Confirming, null>, { title: string; label: string; message: string }> = {
  disable: {
    title: 'Turn off two-factor sign-in?',
    label: 'Turn off',
    message: 'Signing in will need only your password. Your authenticator key, recovery codes and passkeys are kept, '
      + 'so turning it back on needs only a code from the app.',
  },
  reset: {
    title: 'Reset the authenticator key?',
    label: 'Reset',
    message: 'Two-factor sign-in is turned off and the key changes: the entry in your current app stops working. '
      + 'Set up the app again to turn it back on.',
  },
  regenerate: {
    title: 'Generate new recovery codes?',
    label: 'Generate',
    message: 'Your current recovery codes stop working.',
  },
};

/** Set up an authenticator app to turn two-factor on; then recovery codes, reset and turning it off. */
export function TwoFactorPanel({ status, onChanged }: { status: SecurityView; onChanged: () => Promise<void> }) {
  const notify = useToast();
  const [setup, setSetup] = useState<AuthenticatorSetup | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  const startSetup = () => run(async () => { setSetup(await api.security.authenticator()); });

  const verify = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const result = await api.security.enable(code.trim());
      setSetup(null);
      setCode('');
      if (result.recoveryCodes.length > 0) setCodes(result.recoveryCodes);
      notify('Two-factor sign-in is on', 'success');
      await onChanged();
    });
  };

  const confirm = () => run(async () => {
    if (confirming === 'disable') {
      await api.security.disable();
      notify('Two-factor sign-in is off', 'success');
    } else if (confirming === 'reset') {
      await api.security.resetAuthenticator();
      notify('Authenticator reset; two-factor sign-in is off', 'success');
    } else if (confirming === 'regenerate') {
      setCodes((await api.security.newRecoveryCodes()).recoveryCodes);
    }
    setConfirming(null);
    await onChanged();
  });

  const left = status.recoveryCodesLeft;

  return (
    <div className="sz-stack">
      <div className="sz-row">
        <span>Two-factor sign-in</span>
        {status.twoFactorEnabled ? <Badge tone="success">On</Badge> : <Badge tone="muted">Off</Badge>}
      </div>
      <p className="sz-small sz-muted">
        After your password, StageZero asks for a code from an authenticator app (1Password, Google Authenticator, Authy…),
        one of your recovery codes, or a passkey.
      </p>

      {codes ? <RecoveryCodesNotice codes={codes} onDone={() => setCodes(null)} /> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}

      {status.twoFactorEnabled ? (
        <>
          <p className="sz-small">
            {left} recovery code{left === 1 ? '' : 's'} left.{left <= 3 ? ' Generate a new set before you run out.' : ''}
          </p>
          <div className="sz-row">
            <Button variant="outline" disabled={busy} onClick={() => setConfirming('regenerate')}>New recovery codes</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirming('reset')}>Reset authenticator</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirming('disable')}>Turn off</Button>
          </div>
        </>
      ) : setup ? (
        <form className="sz-stack" onSubmit={verify} aria-label="Set up an authenticator app" noValidate>
          <p className="sz-small">Add this key to your authenticator app (spaces and case don't matter), or open the link on the device that has the app.</p>
          <Input label="Authenticator key" readOnly value={setup.sharedKey} style={{ fontFamily: 'var(--cl-font-mono)' }} />
          <a className="sz-small" href={setup.authenticatorUri}>Open in an authenticator app</a>
          <Input label="Code from the app" inputMode="numeric" autoComplete="one-time-code" value={code}
            onChange={(e) => setCode(e.target.value)} disabled={busy} required />
          <div className="sz-row">
            <Button type="submit" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Verify and turn on'}</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setSetup(null); setCode(''); setError(null); }}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div><Button disabled={busy} onClick={() => void startSetup()}>Set up an authenticator app</Button></div>
      )}

      <ConfirmDialog
        open={confirming !== null}
        busy={busy}
        title={confirming ? CONFIRM[confirming].title : ''}
        confirmLabel={confirming ? CONFIRM[confirming].label : ''}
        message={confirming ? CONFIRM[confirming].message : ''}
        onCancel={() => setConfirming(null)}
        onConfirm={() => void confirm()}
      />
    </div>
  );
}
