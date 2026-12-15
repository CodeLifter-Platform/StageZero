import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { SecurityView } from '../../api/types';
import { Loading } from '../../components/Loading';
import { Notice } from '../../components/Notice';
import { Card } from '../../ui';
import { PasskeysPanel } from './PasskeysPanel';
import { TwoFactorPanel } from './TwoFactorPanel';

/** Settings → Sign-in security: two-factor sign-in and the passkeys that can answer it. */
export function SecuritySection() {
  const [status, setStatus] = useState<SecurityView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setStatus(await api.security.status());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  if (error && !status) return <Notice tone="danger" title="Couldn't load sign-in security">{error}</Notice>;
  if (!status) return <Loading />;

  return (
    <>
      <Card>
        <div className="sz-stack">
          <h2>Two-factor sign-in</h2>
          <TwoFactorPanel status={status} onChanged={reload} />
        </div>
      </Card>
      <Card>
        <div className="sz-stack">
          <h2>Passkeys</h2>
          <PasskeysPanel status={status} onChanged={reload} />
        </div>
      </Card>
    </>
  );
}
