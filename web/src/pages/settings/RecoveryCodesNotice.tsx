import { useToast } from '../../app/toast';
import { Notice } from '../../components/Notice';
import { Button } from '../../ui';

/** A fresh set of recovery codes: shown once, never stored in a form StageZero can show again. */
export function RecoveryCodesNotice({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const notify = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      notify('Recovery codes copied', 'success');
    } catch {
      notify('Could not copy automatically. Select the codes and copy them manually.', 'warning');
    }
  };

  return (
    <div className="sz-stack" role="region" aria-label="Recovery codes">
      <Notice tone="warning" title="Save these recovery codes now.">
        Each one signs you in once if you lose your authenticator app. They are not shown again.
      </Notice>
      <pre className="sz-code">{codes.join('\n')}</pre>
      <div className="sz-row">
        <Button variant="outline" size="sm" onClick={() => void copy()}>Copy codes</Button>
        <Button variant="ghost" size="sm" onClick={onDone}>I have saved them</Button>
      </div>
    </div>
  );
}
