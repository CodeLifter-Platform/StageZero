import type { ReactNode } from 'react';
import { Loading } from '../components/Loading';
import { Notice } from '../components/Notice';
import { Button } from '../ui';
import { useDomains } from './domains';

/** Holds a screen that is about one domain until the list is in, and says so when it can't be had. */
export function NeedsDomains({ children }: { children: ReactNode }) {
  const { domains, error, refresh } = useDomains();
  if (domains) return children;
  if (!error) return <Loading />;
  return (
    <div className="sz-page">
      <Notice tone="danger" title="Couldn't load the domains" action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>
        {error}
      </Notice>
    </div>
  );
}
