import React from 'react';

// Fill hue per tone: tint, border and icon. Text uses the -text step (TEXT below).
const HUE = {
  info: 'var(--cl-accent)',
  success: 'var(--cl-success)',
  warning: 'var(--cl-warning)',
  danger: 'var(--cl-danger)',
};
const TEXT = {
  info: 'var(--cl-accent-text)',
  success: 'var(--cl-success-text)',
  warning: 'var(--cl-warning-text)',
  danger: 'var(--cl-danger-text)',
};

// Stroke glyphs, 18px, drawn in the tone's text step. Shape differs per tone so the
// meaning never rests on colour alone.
const GLYPH = {
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  success: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>,
  warning: <><path d="M12 3 2 20h20L12 3Z" /><path d="M12 10v4M12 17h.01" /></>,
  danger: <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></>,
};

/**
 * Inline notice that sits in the layout: a tinted band with an icon, an optional bold lead,
 * body copy, and one optional action. Not a toast (it does not go away on its own) and not a
 * dialog (it never blocks).
 */
export function Alert({
  tone = 'info',
  title,
  children,
  action,
  onDismiss,
  dismissLabel = 'Dismiss',
  icon,
  variant = 'inline',
  style,
  ...rest
}) {
  const hue = HUE[tone] || HUE.info;
  const text = TEXT[tone] || TEXT.info;
  const banner = variant === 'banner';
  const glyph = icon === false ? null : (icon || (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, color: text, marginTop: 1 }}>
      {GLYPH[tone] || GLYPH.info}
    </svg>
  ));
  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 12,
        padding: banner ? '12px 20px' : '12px 16px',
        background: `color-mix(in srgb, ${hue} 10%, transparent)`,
        borderStyle: 'solid',
        borderColor: `color-mix(in srgb, ${hue} 38%, transparent)`,
        borderWidth: banner ? '0 0 1px 0' : '1px',
        borderRadius: banner ? 0 : 'var(--cl-radius-md)',
        color: 'var(--cl-text)',
        fontFamily: 'var(--cl-font-sans)',
        fontSize: 'var(--cl-text-sm)',
        lineHeight: 1.45,
        ...style,
      }}
      {...rest}
    >
      {glyph}
      <div style={{ flex: 1, minWidth: 0 }}>
        {title ? <b style={{ color: text, fontWeight: 'var(--cl-weight-semibold)' }}>{title} </b> : null}
        {children}
      </div>
      {action ? <div style={{ flexShrink: 0, alignSelf: 'center' }}>{action}</div> : null}
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          title={dismissLabel}
          style={{
            flexShrink: 0, alignSelf: 'center', width: 28, height: 28, display: 'inline-flex',
            alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: 'var(--cl-radius-sm)',
            background: 'transparent', color: 'var(--cl-text-muted)', cursor: 'pointer',
          }}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      ) : null}
    </div>
  );
}
