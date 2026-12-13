import React from 'react';

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog with dimmed, blurred backdrop and glow-lit panel.
 *
 * Escape and the backdrop close it; focus moves to the first control (or `initialFocus`) on
 * open, Tab cycles inside, and focus returns to where it was on close. Escape is handled only
 * while focus is inside, so a dialog opened over another closes first.
 */
export function Dialog({
  open,
  onClose,
  title,
  kicker,
  children,
  footer,
  width = 440,
  dismissible = true,
  initialFocus,
  labelledBy,
  style,
}) {
  const panel = React.useRef(null);
  const titleId = React.useId();

  React.useEffect(() => {
    if (!open) return undefined;
    const back = document.activeElement;
    const el = panel.current;
    const target = (initialFocus && el && el.querySelector(initialFocus)) || (el && el.querySelector(FOCUSABLE)) || el;
    if (target && target.focus) target.focus();
    return () => { if (back && back.focus) back.focus(); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      const el = panel.current;
      if (!el || !el.contains(document.activeElement)) return;
      if (e.key === 'Escape' && dismissible) { e.stopPropagation(); onClose && onClose(); return; }
      if (e.key !== 'Tab') return;
      const f = el.querySelectorAll(FOCUSABLE);
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose, dismissible]);

  if (!open) return null;
  return (
    <div
      onClick={dismissible ? onClose : undefined}
      style={{
        position: 'fixed', inset: 0, zIndex: 100,
        background: 'rgba(0,0,0,0.62)', backdropFilter: 'blur(4px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
      }}
    >
      <div
        ref={panel}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy || (title ? titleId : undefined)}
        style={{
          width: '100%', maxWidth: width, maxHeight: '100%', overflow: 'auto', boxSizing: 'border-box',
          background: 'var(--cl-surface)',
          border: '1px solid var(--cl-border)',
          borderRadius: 'var(--cl-radius-xl)',
          padding: 30,
          boxShadow: 'var(--cl-glow-primary), var(--cl-shadow-lg)',
          fontFamily: 'var(--cl-font-sans)',
          outline: 'none',
          ...style,
        }}
      >
        {kicker ? (
          <div style={{ fontFamily: 'var(--cl-font-mono)', fontSize: '0.68rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--cl-text-muted)', marginBottom: 8 }}>{kicker}</div>
        ) : null}
        {title ? <h3 id={titleId} style={{ margin: '0 0 10px', fontSize: '1.35rem', fontWeight: 'var(--cl-weight-bold)', color: 'var(--cl-text)' }}>{title}</h3> : null}
        <div style={{ color: 'var(--cl-text-muted)', lineHeight: 'var(--cl-leading-normal)', fontSize: '0.95rem' }}>{children}</div>
        {footer ? <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 12, marginTop: 26 }}>{footer}</div> : null}
      </div>
    </div>
  );
}
