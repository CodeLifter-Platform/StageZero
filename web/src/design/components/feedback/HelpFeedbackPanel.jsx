import React from 'react';
import { Button } from '../forms/Button.jsx';
import { Card } from '../data/Card.jsx';
import { Disclosure } from '../data/Disclosure.jsx';
import { Alert } from './Alert.jsx';
import { EmptyState } from './EmptyState.jsx';
import { ProgressRing } from '../progress/ProgressRing.jsx';

const mono = {
  fontFamily: 'var(--cl-font-mono)',
  fontSize: 'var(--cl-text-xs)',
  color: 'var(--cl-text-muted)',
};
const sectionTitle = {
  margin: '0 0 10px',
  fontSize: '0.92rem',
  fontWeight: 'var(--cl-weight-semibold)',
  color: 'var(--cl-text)',
};
// The blocks sit one step lighter than the dialog, the footer one step darker: the panel's
// whole hierarchy comes from the three surface tokens, no borders inside.
const block = { padding: '14px 18px', background: 'var(--cl-surface-hover)', border: 'none', borderRadius: 'var(--cl-radius-lg)' };
const label = { fontSize: '0.95rem', color: 'var(--cl-text)' };

/** One known issue: the title, its public status, its votes. The whole row links to the board. */
function IssueRow({ item }) {
  const Tag = item.url ? 'a' : 'div';
  return (
    <li style={{ listStyle: 'none' }}>
      <Tag
        href={item.url}
        target={item.url ? '_blank' : undefined}
        rel={item.url ? 'noreferrer' : undefined}
        style={{
          display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'baseline',
          padding: '8px 0', textDecoration: 'none', color: 'var(--cl-text)',
          fontSize: 'var(--cl-text-sm)', lineHeight: 'var(--cl-leading-normal)',
        }}
      >
        <span style={{ minWidth: 0 }}>
          {item.title}
          {item.status ? <span style={{ ...mono, marginLeft: 8, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--cl-accent-text)' }}>{item.status}</span> : null}
        </span>
        {item.votes != null ? (
          <span style={{ ...mono, whiteSpace: 'nowrap' }} aria-label={`${item.votes} votes`}>{'▲'} {item.votes}</span>
        ) : null}
      </Tag>
    </li>
  );
}

/**
 * One reset. Asking is part of the row: the first press turns it into a confirmation that
 * says what will happen, so a reset can never fire from a single stray click.
 */
function ResetRow({ reset }) {
  const [state, setState] = React.useState('idle'); // idle | confirm | working | done | failed
  const run = () => {
    setState('working');
    Promise.resolve()
      .then(() => reset.onReset())
      .then(() => setState('done'), () => setState('failed'));
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 0', borderTop: '1px solid var(--cl-border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
          <span style={{ fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text)', fontWeight: 'var(--cl-weight-medium)' }}>{reset.label}</span>
          {reset.description ? <span style={{ fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text-muted)' }}>{reset.description}</span> : null}
        </div>
        {state === 'idle' ? <Button variant="ghost" size="sm" onClick={() => setState('confirm')}>Reset</Button> : null}
        {state === 'working' ? <ProgressRing size="xs" status="Resetting…" /> : null}
        {state === 'done' ? <span role="status" style={{ ...mono, color: 'var(--cl-success-text)' }}>{'✓'} Done</span> : null}
        {state === 'failed' ? <Button variant="ghost" size="sm" onClick={() => setState('confirm')}>Try again</Button> : null}
      </div>
      {state === 'confirm' ? (
        <div role="alertdialog" aria-label={`Confirm: ${reset.label}`} style={{
          display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
          padding: '10px 12px', borderRadius: 'var(--cl-radius-md)',
          background: 'color-mix(in srgb, var(--cl-warning) 10%, transparent)',
          border: '1px solid color-mix(in srgb, var(--cl-warning) 38%, transparent)',
        }}>
          <span style={{ flex: 1, minWidth: 180, fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text)' }}>
            {reset.confirm || `${reset.label}? This cannot be undone.`}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setState('idle')}>Cancel</Button>
          <Button variant="outline" size="sm" onClick={run} style={{ borderColor: 'var(--cl-danger)', color: 'var(--cl-danger-text)' }}>
            {reset.confirmLabel || 'Reset'}
          </Button>
        </div>
      ) : null}
      {state === 'failed' ? (
        <span role="alert" style={{ ...mono, color: 'var(--cl-danger-text)' }}>That reset did not finish. Nothing else was changed.</span>
      ) : null}
    </div>
  );
}

/**
 * HelpFeedbackPanel — the in-app Help & Feedback dialog every CodeLifter UI app ships:
 * the app's known issues, Report an issue (which opens FeedbackWidget), and the app's
 * resets tucked behind a disclosure.
 *
 * The panel fetches nothing and resets nothing itself. The host passes the known-issues
 * state it read from codelifter.net, the reset actions it owns, and opens the
 * FeedbackWidget from `onReport`. An app whose board is private passes `privateBoard`, and the
 * panel leaves out Current issues and the board link.
 */
export function HelpFeedbackPanel({
  open,
  onClose,
  app,
  appVersion,
  knownIssues = { state: 'loading' },
  onRetryKnownIssues,
  boardUrl,
  privateBoard = false,
  onReport,
  pending = 0,
  onSendPending,
  resets = [],
  helpUrl,
  style,
}) {
  const dialogRef = React.useRef(null);
  const returnFocus = React.useRef(null);
  const [resetsOpen, setResetsOpen] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    returnFocus.current = document.activeElement;
    const first = dialogRef.current && dialogRef.current.querySelector('button, a[href]');
    if (first) first.focus();
    return () => {
      if (returnFocus.current && returnFocus.current.focus) returnFocus.current.focus();
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      // The report dialog opens over the panel; while it is up, Escape is its to handle.
      if (!dialogRef.current || !dialogRef.current.contains(document.activeElement)) return;
      if (e.key === 'Escape') { onClose && onClose(); return; }
      if (e.key !== 'Tab') return;
      const f = dialogRef.current.querySelectorAll('button, a[href], [tabindex]:not([tabindex="-1"])');
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const items = knownIssues.items || [];

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 100,
        background: 'rgba(0,0,0,0.62)', backdropFilter: 'blur(4px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
      }}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cl-help-title"
        style={{
          width: '100%', maxWidth: 520, maxHeight: '100%', overflow: 'auto', boxSizing: 'border-box',
          background: 'var(--cl-surface)', border: '1px solid var(--cl-border)',
          borderRadius: 'var(--cl-radius-xl)',
          boxShadow: 'var(--cl-shadow-lg)',
          fontFamily: 'var(--cl-font-sans)',
          display: 'flex', flexDirection: 'column',
          ...style,
        }}
      >
        <div style={{
          display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12,
          padding: '14px 22px', borderBottom: '1px solid var(--cl-border)',
        }}>
          <h3 id="cl-help-title" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 'var(--cl-weight-semibold)', color: 'var(--cl-text-muted)' }}>
            Help &amp; Feedback
          </h3>
          <span style={{ ...mono, letterSpacing: '0.12em', textTransform: 'uppercase' }}>{app} {appVersion}</span>
        </div>

        <div style={{ padding: '22px 22px 26px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {privateBoard ? null : (
          <section aria-labelledby="cl-help-known" style={{ marginBottom: 12 }}>
            <h4 id="cl-help-known" style={sectionTitle}>Current issues</h4>
            {knownIssues.state === 'error' ? (
              <Alert
                tone="warning"
                title="Couldn't check for known issues."
                action={onRetryKnownIssues ? <Button variant="ghost" size="sm" onClick={onRetryKnownIssues}>Retry</Button> : null}
              >
                You can still report one.
              </Alert>
            ) : (
              <Card style={{ ...block, padding: knownIssues.state === 'ready' && items.length ? '6px 18px' : 0 }}>
                {knownIssues.state === 'loading' ? (
                  <div role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '16px', fontSize: '0.95rem', color: 'var(--cl-text-muted)' }}>
                    <ProgressRing size="xs" aria-hidden="true" /> Checking for known issues…
                  </div>
                ) : items.length === 0 ? (
                  <EmptyState size="sm" title="No known issues on our end." style={{ padding: '16px' }} />
                ) : (
                  <ul style={{ margin: 0, padding: 0 }}>
                    {items.map((it) => <IssueRow key={it.id} item={it} />)}
                  </ul>
                )}
              </Card>
            )}
            {boardUrl && knownIssues.state === 'ready' && items.length ? (
              <a href={boardUrl} target="_blank" rel="noreferrer" style={{ ...mono, display: 'inline-block', marginTop: 8, color: 'var(--cl-primary-text)', letterSpacing: '0.04em' }}>
                See all of them on codelifter.net {'↗'}
              </a>
            ) : null}
          </section>
          )}

          <section aria-labelledby="cl-help-report">
          <Card style={{ ...block, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <h4 id="cl-help-report" style={{ ...label, margin: 0, flex: 1, fontWeight: 'var(--cl-weight-regular)' }}>Bug report</h4>
              <Button variant="ghost" onClick={onReport} aria-haspopup="dialog">Report an issue</Button>
            </div>
            <span style={{ fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text-muted)', lineHeight: 'var(--cl-leading-normal)' }}>
              Generates a report ID you can quote to us. You see the diagnostics before anything is sent.
            </span>
            {pending > 0 ? (
              <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, paddingTop: 10, borderTop: '1px solid var(--cl-border)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 'var(--cl-radius-full)', background: 'var(--cl-warning)', flexShrink: 0 }} aria-hidden="true" />
                <span style={{ flex: 1, fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text)' }}>
                  {pending === 1 ? '1 report is waiting to send.' : `${pending} reports are waiting to send.`}
                </span>
                {onSendPending ? <Button variant="ghost" size="sm" onClick={onSendPending}>Send now</Button> : null}
              </div>
            ) : null}
          </Card>
          </section>

          {resets.length ? (
            <Disclosure
              summary={<span style={{ ...label, fontWeight: 'var(--cl-weight-regular)' }}>Reset</span>}
              meta="Reset options"
              open={resetsOpen}
              onToggle={setResetsOpen}
              style={{ background: 'var(--cl-surface-hover)', border: 'none', borderRadius: 'var(--cl-radius-lg)' }}
            >
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {resets.map((r) => <ResetRow key={r.id} reset={r} />)}
              </div>
            </Disclosure>
          ) : null}
        </div>

        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
          padding: '14px 22px', background: 'var(--cl-bg)', borderTop: '1px solid var(--cl-border)',
          borderRadius: '0 0 var(--cl-radius-xl) var(--cl-radius-xl)',
        }}>
          {helpUrl ? (
            <a
              href={helpUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Help"
              style={{
                width: 30, height: 30, borderRadius: 'var(--cl-radius-full)',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                background: 'var(--cl-surface-hover)',
                color: 'var(--cl-text)', textDecoration: 'none', fontWeight: 'var(--cl-weight-semibold)',
              }}
            >?</a>
          ) : <span />}
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </div>
  );
}
