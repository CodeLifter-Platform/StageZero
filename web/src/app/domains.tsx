import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import type { ManagedDomain } from '../api/types';
import { DOMAIN_KEY } from './preferences';
import { useSession } from './session';

interface DomainsState {
  /** Null until the first answer. */
  domains: ManagedDomain[] | null;
  error: string | null;
  /** The domain every domain screen is about. Null while loading, or when there is none yet. */
  selected: ManagedDomain | null;
  select: (zoneId: string) => void;
  refresh: () => Promise<void>;
}

const DomainsContext = createContext<DomainsState | null>(null);

function readChoice(): string | null {
  try { return localStorage.getItem(DOMAIN_KEY); } catch { return null; }
}

/**
 * The remembered domain if it is still managed; else the first with a tunnel, which is where the
 * live hostnames are; else the first.
 */
export function pickDomain(domains: ManagedDomain[], choice: string | null): ManagedDomain | null {
  return domains.find((d) => d.zoneId === choice) ?? domains.find((d) => d.tunnelName !== null) ?? domains[0] ?? null;
}

/** The managed domains and which one is selected, kept per browser. Asks for nothing until someone is signed in. */
export function DomainsProvider({ children }: { children: ReactNode }) {
  const { info } = useSession();
  const signedIn = Boolean(info?.user && !info.user.accountSetupRequired);
  const [domains, setDomains] = useState<ManagedDomain[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState(readChoice);

  const refresh = useCallback(async () => {
    try {
      setDomains(await api.domains.list());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (signedIn) void refresh();
    else setDomains(null);
  }, [signedIn, refresh]);

  const select = useCallback((zoneId: string) => {
    setChoice(zoneId);
    try { localStorage.setItem(DOMAIN_KEY, zoneId); } catch { /* storage unavailable */ }
  }, []);

  const value = useMemo(
    () => ({ domains, error, selected: domains ? pickDomain(domains, choice) : null, select, refresh }),
    [domains, error, choice, select, refresh]);
  return <DomainsContext.Provider value={value}>{children}</DomainsContext.Provider>;
}

export function useDomains(): DomainsState {
  const value = useContext(DomainsContext);
  if (!value) throw new Error('useDomains outside DomainsProvider');
  return value;
}
