import { Button } from '../ui';
import { useHelpFeedback } from './context';
import { CopyButton } from './CopyButton';

/** Settings → Help & Feedback: opens the panel, and is where a report that can't be sent is copied. */
export function HelpFeedbackSection() {
  const { open, pending, stale, waitingText } = useHelpFeedback();
  return (
    <>
      <div className="sz-row-between">
        <p className="sz-small sz-muted">See known issues, report a bug, ask for a feature, or reset this browser's preferences.</p>
        <Button variant="outline" size="sm" onClick={open}>Open Help &amp; Feedback</Button>
      </div>
      {pending > 0 ? (
        <>
          <div className="sz-row-between">
            <p className="sz-small" role="status">
              {pending === 1 ? '1 report is waiting to send.' : `${pending} reports are waiting to send.`}
              {stale ? ' One has waited over a week: copy it and post it on the forum.' : ' They stay in this browser until they are sent.'}
            </p>
            <CopyButton label={pending === 1 ? 'Copy report' : 'Copy reports'} text={waitingText} />
          </div>
          <pre className="sz-code sz-crash-report" aria-label="Waiting reports" tabIndex={0}>{waitingText()}</pre>
        </>
      ) : null}
    </>
  );
}
