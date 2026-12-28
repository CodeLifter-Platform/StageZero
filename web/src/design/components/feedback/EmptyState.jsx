import React from 'react';

/**
 * EmptyState — what stands in for a list, a pane or a page that has nothing in it yet: a mono
 * kicker naming the place, one line saying why it is empty or what goes here, and at most
 * one action that fills it. No illustration, no paragraph.
 */
export function EmptyState({
  kicker,
  title,
  action,
  align = 'center',
  size = 'md',
  as: Tag = 'div',
  style,
  ...rest
}) {
  const start = align === 'start';
  const sm = size === 'sm';
  return (
    <Tag
      style={{
        display: 'flex', flexDirection: 'column',
        alignItems: start ? 'flex-start' : 'center', textAlign: start ? 'left' : 'center',
        justifyContent: 'center', gap: sm ? 8 : 12,
        padding: sm ? '20px 16px' : '48px 24px', boxSizing: 'border-box',
        fontFamily: 'var(--cl-font-sans)',
        ...style,
      }}
      {...rest}
    >
      {kicker ? (
        <span style={{ fontFamily: 'var(--cl-font-mono)', fontSize: 10, letterSpacing: 'var(--cl-tracking-mono)', textTransform: 'uppercase', color: 'var(--cl-text-muted)' }}>{kicker}</span>
      ) : null}
      <p style={{ margin: 0, maxWidth: 420, fontSize: sm ? 'var(--cl-text-sm)' : '1.05rem', fontWeight: 'var(--cl-weight-semibold)', lineHeight: 1.45, color: 'var(--cl-text)', textWrap: 'balance' }}>{title}</p>
      {action ? <div style={{ marginTop: sm ? 2 : 6 }}>{action}</div> : null}
    </Tag>
  );
}
