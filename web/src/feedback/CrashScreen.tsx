import { Component, useState, type ReactNode } from 'react';
import { Alert, Button, Card, Textarea } from '../ui';
import { CopyButton } from './CopyButton';
import { crashFrom, crashReport } from './crash';
import { APP_NAME, APP_VERSION, reportText } from './report';
import { submitReport, type Refusal } from './sending';

type Ending = 'sent' | 'queued' | 'declined';

const ENDINGS: Record<Ending, string> = {
  sent: 'Crash report sent. Thank you.',
  queued: 'Crash report saved in this browser. It will send when codelifter.net can be reached and you are signed in.',
  declined: 'Nothing was sent.',
};

const REFUSALS: Record<Refusal, string> = {
  unauthorized: "This build can't send reports. You can copy the report instead.",
  closed: 'Reports for StageZero are closed right now. You can copy the report instead.',
  invalid: 'The report was not accepted. You can copy it instead.',
};

/** Shows the crash screen in place of everything below it when rendering fails. */
export class CrashBoundary extends Component<{ children: ReactNode }, { failure: { error: unknown } | null }> {
  override state: { failure: { error: unknown } | null } = { failure: null };

  static getDerivedStateFromError(error: unknown) { return { failure: { error } }; }

  override render() {
    return this.state.failure ? <CrashScreen error={this.state.failure.error} /> : this.props.children;
  }
}

/**
 * What replaces the page when rendering failed. It asks there and then whether to send a crash
 * report: all of it is on screen first, and only Send report sends it. It uses no provider,
 * because the failure may have been in one.
 */
export function CrashScreen({ error }: { error: unknown }) {
  const [crash] = useState(() => crashFrom(error, {
    appVersion: APP_VERSION, userAgent: navigator.userAgent, origin: window.location.origin, now: Date.now(),
  }));
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [ending, setEnding] = useState<Ending | null>(null);
  const report = crashReport(crash, note);

  const send = async () => {
    setSending(true);
    setProblem(null);
    try {
      setEnding((await submitReport(report)).queued ? 'queued' : 'sent');
    } catch (refused) {
      setProblem(REFUSALS[(refused as { reason?: Refusal }).reason ?? 'invalid'] ?? REFUSALS.invalid);
    } finally {
      setSending(false);
    }
  };

  const reload = (
    <Button variant={ending ? 'primary' : 'ghost'} size="sm" onClick={() => window.location.reload()}>Reload StageZero</Button>
  );

  return (
    <main className="sz-crash">
      <Card>
        <div className="sz-stack">
          <h1 role="alert">This page stopped working</h1>
          <p className="sz-small sz-muted">Your DNS records and tunnel routes are unaffected: StageZero's server is still running.</p>
          {ending ? (
            <>
              <p role="status">{ENDINGS[ending]}</p>
              <div className="sz-row">{reload}</div>
            </>
          ) : (
            <>
              <p>
                Send a report so it can be fixed? This is all of it: no hostnames, addresses or error messages.
                It goes on {APP_NAME}'s public board at codelifter.net, with anything you add.
              </p>
              <Textarea label="What were you doing? (optional)" rows={2} value={note} disabled={sending} onChange={(e) => setNote(e.target.value)} />
              <pre className="sz-code sz-crash-report" aria-label="Crash report" tabIndex={0}>{reportText(report)}</pre>
              {problem ? <Alert tone="warning">{problem}</Alert> : null}
              <div className="sz-row">
                <Button size="sm" disabled={sending} onClick={() => void send()}>{sending ? 'Sending…' : 'Send report'}</Button>
                <CopyButton label="Copy report" text={() => reportText(report)} />
                <Button variant="ghost" size="sm" disabled={sending} onClick={() => setEnding('declined')}>Don't send</Button>
                {reload}
              </div>
            </>
          )}
        </div>
      </Card>
    </main>
  );
}
