import React from 'react';
import { Button } from '../forms/Button.jsx';
import { Input } from '../forms/Input.jsx';
import { Textarea } from '../forms/Textarea.jsx';
import { Checkbox } from '../forms/Checkbox.jsx';
import { StarRating } from '../forms/StarRating.jsx';
import { Disclosure } from '../data/Disclosure.jsx';

const THANKS = 'Thanks, I read every one of these every morning!';
const QUEUED = 'Saved. It will send when codelifter.net is reachable.';

const mono = {
  fontFamily: 'var(--cl-font-mono)',
  fontSize: 'var(--cl-text-xs)',
  color: 'var(--cl-text-muted)',
};
const pill = {
  ...mono,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  padding: '6px 11px',
  borderRadius: 'var(--cl-radius-full)',
};

/**
 * What the failure band says for each way a send can fail. `retry: false` means trying
 * again cannot help (the token is revoked, intake is closed), so the action becomes
 * Copy report instead of Try again.
 */
const FAILURES = {
  network: { lead: 'Could not reach codelifter.net.', body: 'Your draft is kept. Try again, or send it later from Help.', retry: true },
  unauthorized: { lead: "This build can't send reports.", body: 'Its feedback token was revoked. Your draft is kept: copy it and post it on the forum.', retry: false },
  closed: { lead: 'Reports for this app are closed right now.', body: 'Your draft is kept: copy it and post it on the forum.', retry: false },
  invalid: { lead: 'The report was not accepted.', body: 'Something in it was rejected. Your draft is kept.', retry: true },
};

/** One of the two entry choices on step 1. */
function TypeCard({ glyph, tone, toneText, title, body, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        textAlign: 'left', display: 'grid', gridTemplateColumns: '34px 1fr', gap: 14, alignItems: 'start',
        padding: 16, borderRadius: 'var(--cl-radius-lg)', cursor: 'pointer',
        background: 'var(--cl-bg)', border: '1px solid var(--cl-border)',
        fontFamily: 'var(--cl-font-sans)',
        transition: 'border-color var(--cl-dur) var(--cl-ease), transform var(--cl-dur) var(--cl-ease)',
      }}
      onMouseEnter={(e) => { e.currentTarget.style.borderColor = tone; e.currentTarget.style.transform = 'translateY(-2px)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--cl-border)'; e.currentTarget.style.transform = 'none'; }}
      onFocus={(e) => { e.currentTarget.style.boxShadow = 'var(--cl-ring)'; }}
      onBlur={(e) => { e.currentTarget.style.boxShadow = 'none'; }}
    >
      <span style={{
        width: 34, height: 34, borderRadius: 'var(--cl-radius-sm)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--cl-surface-hover)', color: toneText, fontSize: 16,
      }} aria-hidden="true">{glyph}</span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: '0.95rem', fontWeight: 'var(--cl-weight-semibold)', color: 'var(--cl-text)' }}>{title}</span>
        <span style={{ fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text-muted)', lineHeight: 'var(--cl-leading-normal)' }}>{body}</span>
      </span>
    </button>
  );
}

/** Copies `text`, then reads "Copied" for a moment. */
function CopyButton({ text, label = 'Copy', variant = 'ghost', size = 'sm' }) {
  const [done, setDone] = React.useState(false);
  const copy = () => {
    const ok = () => { setDone(true); setTimeout(() => setDone(false), 1600); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, ok);
      else ok();
    } catch (e) { ok(); }
  };
  return <Button variant={variant} size={size} onClick={copy}>{done ? 'Copied' : label}</Button>;
}

/**
 * FeedbackWidget — the platform-standard report form: bug or feature first, then the
 * matching form, diagnostics shown collapsed before sending.
 *
 * Two ways to open it. On its own it renders a fixed bottom-right button. Inside an app
 * that has a Help & Feedback panel, pass `trigger="none"` and drive `open` /
 * `onOpenChange` from the panel's Report an issue button.
 *
 * The widget owns validation, the in-flight state, failure that keeps the draft, the
 * queued state and the thank-you. The host owns transport: pass `submit`, and each app
 * wires its own token and endpoint.
 */
export function FeedbackWidget({
  context,
  submit,
  thanks = THANKS,
  queuedMessage = QUEUED,
  open: openProp,
  onOpenChange,
  trigger = 'button',
  offset = 22,
  style,
}) {
  const controlled = openProp !== undefined;
  const [openState, setOpenState] = React.useState(false);
  const open = controlled ? openProp : openState;
  const [step, setStep] = React.useState('type');
  const [type, setType] = React.useState('bug');
  const [form, setForm] = React.useState({ title: '', body: '', repro: '', email: '', contactOk: true, importance: 3 });
  const [shot, setShot] = React.useState(true);
  const [diagOpen, setDiagOpen] = React.useState(false);
  const [status, setStatus] = React.useState('idle');
  const [failure, setFailure] = React.useState('network');
  const [showErrors, setShowErrors] = React.useState(false);
  const [ref, setRef] = React.useState(null);
  const dialogRef = React.useRef(null);
  const triggerRef = React.useRef(null);
  const returnFocus = React.useRef(null);

  const isBug = type === 'bug';
  const set = (k) => (e) => setForm((s) => ({ ...s, [k]: e.target ? e.target.value : e }));
  const titleError = showErrors && !form.title.trim() ? 'A one line summary is required.' : undefined;
  const bodyError = showErrors && form.body.trim().length < 8 ? 'Add a few words so I can act on this.' : undefined;

  const reset = () => { setStep('type'); setStatus('idle'); setShowErrors(false); setRef(null); setDiagOpen(false); };
  const setOpen = (next) => {
    if (!controlled) setOpenState(next);
    if (onOpenChange) onOpenChange(next);
  };
  const close = () => {
    setOpen(false);
    const back = triggerRef.current || returnFocus.current;
    if (back && back.focus) back.focus();
  };

  // Every opening starts at step 1 (the draft itself is kept), whoever opened it.
  React.useEffect(() => {
    if (!open) return;
    if (!triggerRef.current) returnFocus.current = document.activeElement;
    reset();
  }, [open]);

  // Focus into the dialog on open and on each step change; trap Tab inside it.
  React.useEffect(() => {
    if (!open || !dialogRef.current) return;
    const first = dialogRef.current.querySelector('button, input, textarea, a[href]');
    if (first) first.focus();
  }, [open, step]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const f = dialogRef.current.querySelectorAll('button, input, textarea, a[href], [tabindex]:not([tabindex="-1"])');
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const diagnostics = [
    ['Report ID', context.reportId],
    ['App', `${context.app} ${context.appVersion}`],
    ['Screen', context.screen],
    ['OS', [context.os, context.arch].filter(Boolean).join(' · ')],
    ['Account', context.user && [context.user.email, context.user.id].filter(Boolean).join(' · ')],
    ['Install ID', context.installId],
    ['Log tail', context.logTail ? `${context.logTail.split('\n').length} lines` : null],
    ['Screenshot', context.screenshot ? (shot ? 'attached' : 'not attached') : null],
  ].filter(([, v]) => v);

  // The plain-text report Copy report puts on the clipboard: enough to paste into a forum
  // thread and still be triaged, with nothing in it the user has not seen in the form.
  const reportText = [
    context.reportId ? `Report ID: ${context.reportId}` : null,
    `${isBug ? 'Bug' : 'Feature request'}: ${form.title.trim()}`,
    '',
    form.body.trim(),
    isBug && form.repro.trim() ? `\nSteps to reproduce:\n${form.repro.trim()}` : null,
    '',
    ...diagnostics.filter(([k]) => k !== 'Report ID' && k !== 'Screenshot').map(([k, v]) => `${k}: ${v}`),
  ].filter((l) => l !== null).join('\n');

  const send = () => {
    if (!form.title.trim() || form.body.trim().length < 8) return setShowErrors(true);
    setShowErrors(false);
    setStatus('sending');
    Promise.resolve(submit({
      ...context,
      screenshot: shot ? context.screenshot : undefined,
      type,
      title: form.title.trim(),
      body: form.body.trim(),
      repro: isBug ? form.repro : undefined,
      importance: form.importance,
      contactOk: form.contactOk,
      user: { ...(context.user || {}), email: form.email || (context.user && context.user.email) },
    }))
      .then((res) => {
        setRef(res || null);
        setStatus('idle');
        setStep('thanks');
        setForm((s) => ({ ...s, title: '', body: '', repro: '' }));
      })
      .catch((err) => {
        setFailure(err && FAILURES[err.reason] ? err.reason : 'network');
        setStatus('error');
      });
  };

  const queued = !!(ref && ref.queued);
  const fail = FAILURES[failure];
  const heading = step === 'thanks' ? (queued ? 'Saved' : 'Sent') : step === 'form' ? (isBug ? 'Report a bug' : 'Request a feature') : 'Send feedback';

  return (
    <React.Fragment>
      {trigger === 'button' ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Send feedback"
          aria-haspopup="dialog"
          style={{
            position: 'fixed', right: offset, bottom: offset, zIndex: 90,
            width: 52, height: 52, borderRadius: 'var(--cl-radius-full)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
            background: 'var(--cl-primary)', color: 'var(--cl-on-primary)',
            border: '1px solid var(--cl-purple-400)',
            boxShadow: 'var(--cl-glow-primary), var(--cl-shadow-lg)',
            transition: 'transform var(--cl-dur-fast) var(--cl-ease), background var(--cl-dur-fast) var(--cl-ease)',
            ...style,
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--cl-primary-dim)'; e.currentTarget.style.transform = 'translateY(-3px)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--cl-primary)'; e.currentTarget.style.transform = 'none'; }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 4h16v12H9l-4 4z" />
            <path d="M8 8.5h8M8 12h5" />
          </svg>
        </button>
      ) : null}

      {open ? (
        <div
          onClick={close}
          style={{
            position: 'fixed', inset: 0, zIndex: 110,
            background: 'rgba(0,0,0,0.62)', backdropFilter: 'blur(4px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
          }}
        >
          <div
            ref={dialogRef}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cl-fb-title"
            style={{
              width: '100%', maxWidth: 468, maxHeight: '100%', overflow: 'auto', boxSizing: 'border-box',
              background: 'var(--cl-surface)', border: '1px solid var(--cl-border)',
              borderRadius: 'var(--cl-radius-xl)', padding: '26px 26px 22px',
              boxShadow: 'var(--cl-glow-primary), var(--cl-shadow-lg)',
              fontFamily: 'var(--cl-font-sans)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 18 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ ...mono, letterSpacing: '0.16em', textTransform: 'uppercase' }}>
                  {context.app} {context.appVersion}{context.screen ? ` · ${context.screen}` : ''}
                </div>
                <h3 id="cl-fb-title" style={{ margin: 0, fontSize: '1.25rem', fontWeight: 'var(--cl-weight-bold)', letterSpacing: '-0.02em', color: 'var(--cl-text)' }}>
                  {heading}
                </h3>
              </div>
              <button type="button" onClick={close} aria-label="Close" style={{ background: 'none', border: 'none', color: 'var(--cl-text-muted)', fontSize: 18, lineHeight: 1, cursor: 'pointer', padding: 4 }}>{'✕'}</button>
            </div>

            {step === 'type' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <TypeCard glyph="!" tone="var(--cl-danger)" toneText="var(--cl-danger-text)" title="Something is broken" body="A bug report. Tell me what happened and how to reproduce it." onClick={() => { setType('bug'); setStep('form'); }} />
                <TypeCard glyph="+" tone="var(--cl-accent)" toneText="var(--cl-accent-text)" title="I want something new" body="A feature request. Describe the outcome you are after." onClick={() => { setType('feature'); setStep('form'); }} />
                <div style={{ ...mono, marginTop: 6, lineHeight: 'var(--cl-leading-normal)' }}>
                  App version, OS, screen, account and a screenshot are attached automatically. You review them before sending.
                </div>
              </div>
            ) : null}

            {step === 'form' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => { setStep('type'); setShowErrors(false); setStatus('idle'); }}
                    style={{ ...pill, cursor: 'pointer', background: 'var(--cl-surface-hover)', border: '1px solid var(--cl-border)' }}
                  >{'‹'} Change</button>
                  <span style={{
                    ...pill,
                    border: `1px solid ${isBug ? 'var(--cl-danger)' : 'var(--cl-accent)'}`,
                    color: isBug ? 'var(--cl-danger-text)' : 'var(--cl-accent-text)',
                  }}>{isBug ? 'Bug report' : 'Feature request'}</span>
                </div>

                <Input
                  label="Summary"
                  value={form.title}
                  onChange={set('title')}
                  placeholder={isBug ? 'Stop leaves the row spinning' : 'Pin a container to the top of the list'}
                  error={titleError}
                />
                <Textarea
                  label="Details"
                  rows={3}
                  value={form.body}
                  onChange={set('body')}
                  placeholder={isBug ? 'What did you expect to happen instead?' : 'What would this let you do?'}
                  error={bodyError}
                />
                {isBug ? (
                  <Textarea label="Steps to reproduce" mono rows={3} value={form.repro} onChange={set('repro')} placeholder={'1. Open Containers\n2. Stop api-gateway\n3. Row keeps spinning'} />
                ) : null}

                <StarRating
                  label="How important is this to you?"
                  value={form.importance}
                  onChange={(n) => setForm((s) => ({ ...s, importance: n }))}
                />

                <Disclosure
                  variant="inline"
                  dot="var(--cl-accent)"
                  summary="Diagnostics attached"
                  meta={`${diagnostics.length} items`}
                  open={diagOpen}
                  onToggle={setDiagOpen}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {diagnostics.map(([k, v]) => (
                      <div key={k} style={{ display: 'grid', gridTemplateColumns: '116px 1fr', gap: 12, fontFamily: 'var(--cl-font-mono)', fontSize: 'var(--cl-text-xs)', lineHeight: 'var(--cl-leading-normal)' }}>
                        <span style={{ color: 'var(--cl-text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>{k}</span>
                        <span style={{ color: 'var(--cl-text)', overflowWrap: 'anywhere' }}>{v}</span>
                      </div>
                    ))}
                    {context.screenshot ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 4 }}>
                        <img src={context.screenshot} alt="Screenshot of the current screen" style={{ width: 96, height: 60, objectFit: 'cover', borderRadius: 'var(--cl-radius-sm)', border: '1px solid var(--cl-border)', opacity: shot ? 1 : 0.35 }} />
                        <button type="button" onClick={() => setShot(!shot)} style={{ ...mono, letterSpacing: '0.08em', textTransform: 'uppercase', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--cl-primary-text)' }}>
                          {shot ? 'Remove' : 'Attach'}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </Disclosure>

                <Input label="Email for follow up" type="email" value={form.email || (context.user && context.user.email) || ''} onChange={set('email')} />
                <Checkbox label="You can email me about this report." checked={form.contactOk} onChange={(e) => setForm((s) => ({ ...s, contactOk: e.target.checked }))} style={{ fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text-muted)' }} />

                {status === 'error' ? (
                  <div role="alert" style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px',
                    borderRadius: 'var(--cl-radius-md)',
                    background: 'color-mix(in srgb, var(--cl-danger) 10%, transparent)',
                    border: '1px solid var(--cl-danger)',
                  }}>
                    <span style={{ color: 'var(--cl-danger-text)' }} aria-hidden="true">{'✕'}</span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <span style={{ fontSize: 'var(--cl-text-sm)', color: 'var(--cl-text)' }}>{fail.lead}</span>
                      <span style={mono}>{fail.body}</span>
                    </div>
                  </div>
                ) : null}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
                  <Button variant="outline" onClick={close}>Cancel</Button>
                  {status === 'error' && !fail.retry ? (
                    <CopyButton text={reportText} label="Copy report" variant="primary" size="md" />
                  ) : (
                    <Button onClick={send} disabled={status === 'sending'}>
                      {status === 'sending' ? 'Sending…' : status === 'error' ? 'Try again' : 'Send feedback'}
                    </Button>
                  )}
                </div>
              </div>
            ) : null}

            {step === 'thanks' ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '14px 0 6px', textAlign: 'center' }}>
                <span aria-hidden="true" style={{
                  width: 54, height: 54, borderRadius: 'var(--cl-radius-full)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: `color-mix(in srgb, ${queued ? 'var(--cl-accent)' : 'var(--cl-success)'} 12%, transparent)`,
                  border: `1px solid ${queued ? 'var(--cl-accent)' : 'var(--cl-success)'}`,
                  color: queued ? 'var(--cl-accent-text)' : 'var(--cl-success-text)', fontSize: 24,
                  boxShadow: `0 0 28px color-mix(in srgb, ${queued ? 'var(--cl-accent)' : 'var(--cl-success)'} 22%, transparent)`,
                }}>{queued ? '↻' : '✓'}</span>
                <div role="status" style={{ fontSize: '1.05rem', fontWeight: 'var(--cl-weight-semibold)', color: 'var(--cl-text)', maxWidth: '34ch', lineHeight: 'var(--cl-leading-normal)' }}>
                  {queued ? queuedMessage : thanks}
                </div>
                {context.reportId ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                    <span style={{ ...mono, letterSpacing: '0.06em' }}>Report ID</span>
                    <code style={{ ...mono, color: 'var(--cl-text)', overflowWrap: 'anywhere' }}>{context.reportId}</code>
                    <CopyButton text={context.reportId} />
                  </div>
                ) : null}
                {ref && ref.id && !queued ? (
                  <div style={{ ...mono, letterSpacing: '0.06em' }}>
                    Item #{ref.id}
                    {ref.url ? <React.Fragment> {'·'} <a href={ref.url} style={{ color: 'var(--cl-primary-text)' }}>View the board</a></React.Fragment> : ' · saved to codelifter.net'}
                  </div>
                ) : null}
                <Button onClick={close} style={{ marginTop: 6 }}>Done</Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </React.Fragment>
  );
}
