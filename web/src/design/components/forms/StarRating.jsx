import React from 'react';

const DEFAULT_LABELS = ['', 'Nice to have', 'Minor', 'Worth doing', 'Important', 'Blocking me'];

/**
 * StarRating — a 1..max importance input. Warning amber with a soft glow and a
 * mono uppercase caption. This is an INPUT, not a display: the caption is what
 * carries the meaning, so the value never rests on color alone.
 */
export function StarRating({ value = 0, onChange, label, labels = DEFAULT_LABELS, max = 5, name, style }) {
  const stars = Array.from({ length: max }, (_, i) => i + 1);
  const readOnly = !onChange;
  const pick = (n) => () => onChange && onChange(n);
  const onKeyDown = (e) => {
    if (!onChange) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(Math.min(max, (value || 0) + 1)); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(1, (value || 1) - 1)); }
    if (e.key === 'Home') { e.preventDefault(); onChange(1); }
    if (e.key === 'End') { e.preventDefault(); onChange(max); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
      {label ? (
        <div style={{ fontSize: 'var(--cl-text-sm)', fontWeight: 'var(--cl-weight-medium)', color: 'var(--cl-text-muted)' }}>
          {label}
        </div>
      ) : null}
      <div
        role={readOnly ? 'img' : 'radiogroup'}
        aria-label={readOnly ? `${value} of ${max}${labels && labels[value] ? ` — ${labels[value]}` : ''}` : (label || name || 'Rating')}
        onKeyDown={onKeyDown}
        style={{ display: 'flex', alignItems: 'center', gap: 12 }}
      >
        <div style={{ display: 'flex', gap: 4 }}>
          {stars.map((n) => {
            const on = n <= value;
            const common = {
              fontSize: 24,
              lineHeight: 1,
              color: on ? 'var(--cl-warning)' : 'var(--cl-border)',
              textShadow: on ? '0 0 12px color-mix(in srgb, var(--cl-warning) 45%, transparent)' : 'none',
            };
            if (readOnly) return <span key={n} aria-hidden="true" style={common}>{on ? '\u2605' : '\u2606'}</span>;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={n === value}
                aria-label={`${n} of ${max}${labels && labels[n] ? ` — ${labels[n]}` : ''}`}
                tabIndex={n === (value || 1) ? 0 : -1}
                onClick={pick(n)}
                style={{
                  ...common,
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 2,
                  transition: 'transform var(--cl-dur-fast) var(--cl-ease), color var(--cl-dur-fast) var(--cl-ease)',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = 'scale(1.15)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; }}
                onFocus={(e) => { e.currentTarget.style.boxShadow = 'var(--cl-ring)'; e.currentTarget.style.borderRadius = 'var(--cl-radius-sm)'; }}
                onBlur={(e) => { e.currentTarget.style.boxShadow = 'none'; }}
              >
                {on ? '\u2605' : '\u2606'}
              </button>
            );
          })}
        </div>
        {labels && labels[value] ? (
          <span style={{
            fontFamily: 'var(--cl-font-mono)', fontSize: 'var(--cl-text-xs)',
            letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--cl-text-muted)',
          }}>{labels[value]}</span>
        ) : null}
      </div>
    </div>
  );
}
