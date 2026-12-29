import React from 'react';

const KEYFRAMES = `
@keyframes cl-progress-slide { 0% { transform: translateX(-100%); } 100% { transform: translateX(250%); } }
@keyframes cl-progress-spin  { to { transform: rotate(360deg); } }
@keyframes cl-progress-fade  { 0%,100% { opacity: .35; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  [data-cl-progress-indet] { animation: cl-progress-fade 1.6s ease-in-out infinite !important; transform: none !important; }
}`;

export const TONES = {
  default: { fill: 'var(--cl-primary)', glow: 'var(--cl-primary-glow)', text: 'var(--cl-text-muted)' },
  success: { fill: 'var(--cl-success)', glow: 'color-mix(in srgb, var(--cl-success) 35%, transparent)', text: 'var(--cl-success-text)' },
  warning: { fill: 'var(--cl-warning)', glow: 'color-mix(in srgb, var(--cl-warning) 35%, transparent)', text: 'var(--cl-warning-text)' },
  danger:  { fill: 'var(--cl-danger)',  glow: 'color-mix(in srgb, var(--cl-danger) 35%, transparent)',  text: 'var(--cl-danger-text)' },
};

const clamp = (v) => Math.max(0, Math.min(100, v));

const DIM = { xs: [16, 2.5], sm: [28, 3], md: [56, 5], lg: [88, 7] };

/**
 * ProgressRing — circular progress, determinate or indeterminate.
 *
 * Use it where a bar has no room to run: a list row, a toolbar, a card corner,
 * a single object's upload. md and lg sizes carry the percentage in the centre;
 * xs and sm are glyph-sized and rely on the label beside them.
 */
export function ProgressRing({
  value,
  label,
  status,
  meta,
  tone = 'default',
  size = 'md',
  showValue = true,
  style,
  ...rest
}) {
  const indet = value === undefined || value === null;
  const v = indet ? 0 : clamp(value);
  const t = TONES[tone] || TONES.default;
  const [d, sw] = DIM[size] || DIM.md;
  const r = (d - sw) / 2;
  const c = 2 * Math.PI * r;
  const centre = !indet && showValue && (size === 'md' || size === 'lg');
  const hasText = label || status || meta;

  const ring = (
    <span
      role="progressbar"
      aria-label={typeof label === 'string' ? label : status || 'Progress'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indet ? undefined : Math.round(v)}
      aria-valuetext={indet ? status || 'In progress' : undefined}
      aria-busy={indet ? 'true' : undefined}
      style={{ position: 'relative', width: d, height: d, flexShrink: 0, display: 'inline-block' }}
    >
      <svg
        width={d} height={d} viewBox={`0 0 ${d} ${d}`}
        data-cl-progress-indet={indet ? '' : undefined}
        style={{
          display: 'block',
          transform: indet ? undefined : 'rotate(-90deg)',
          animation: indet ? 'cl-progress-spin 0.9s linear infinite' : undefined,
          filter: `drop-shadow(0 0 ${size === 'xs' ? 3 : 6}px ${t.glow})`,
        }}
        aria-hidden="true"
      >
        <circle cx={d / 2} cy={d / 2} r={r} fill="none" stroke="var(--cl-border)" strokeWidth={sw} />
        <circle
          cx={d / 2} cy={d / 2} r={r} fill="none" stroke={t.fill} strokeWidth={sw} strokeLinecap="round"
          strokeDasharray={indet ? `${c * 0.28} ${c}` : c}
          strokeDashoffset={indet ? 0 : c * (1 - v / 100)}
          style={{ transition: indet ? undefined : 'stroke-dashoffset var(--cl-dur) var(--cl-ease), stroke var(--cl-dur-fast) var(--cl-ease)' }}
        />
      </svg>
      {centre ? (
        <span style={{
          position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'var(--cl-font-mono)', fontWeight: 'var(--cl-weight-semibold)',
          fontSize: size === 'lg' ? '1.05rem' : '0.72rem', color: 'var(--cl-text)',
        }}>{Math.round(v)}%</span>
      ) : null}
    </span>
  );

  if (!hasText) return <span style={style} {...rest}><style>{KEYFRAMES}</style>{ring}</span>;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: size === 'xs' || size === 'sm' ? 10 : 16, minWidth: 0, ...style }} {...rest}>
      <style>{KEYFRAMES}</style>
      {ring}
      <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        {label ? (
          <span style={{ fontSize: 'var(--cl-text-sm)', fontWeight: 'var(--cl-weight-semibold)', color: 'var(--cl-text)' }}>
            {label}
            {!indet && showValue && !centre ? (
              <span style={{ fontFamily: 'var(--cl-font-mono)', fontWeight: 'var(--cl-weight-regular)', fontSize: 'var(--cl-text-xs)', color: 'var(--cl-text-muted)', marginLeft: 8 }}>
                {Math.round(v)}%
              </span>
            ) : null}
          </span>
        ) : null}
        {status ? (
          <span aria-live="polite" style={{ fontSize: 'var(--cl-text-xs)', color: tone === 'default' ? 'var(--cl-text-muted)' : t.text }}>{status}</span>
        ) : null}
        {meta ? (
          <span style={{ fontFamily: 'var(--cl-font-mono)', fontSize: 'var(--cl-text-xs)', color: 'var(--cl-text-muted)' }}>{meta}</span>
        ) : null}
      </span>
    </div>
  );
}
