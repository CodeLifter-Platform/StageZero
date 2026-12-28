import React from 'react';

/**
 * Disclosure — the CodeLifter expand/collapse primitive.
 * Animates height via a grid-template-rows transition (no JS measurement, no
 * max-height guessing), so content of any size opens smoothly.
 */
export function Disclosure({
  open = false,
  onToggle,
  summary,
  meta,
  children,
  variant = 'panel',
  dot,
  style,
  ...rest
}) {
  const isRow = variant === 'row';
  const isInline = variant === 'inline';
  return (
    <div
      style={{
        background: isRow ? 'transparent' : isInline ? 'var(--cl-bg)' : 'var(--cl-surface)',
        border: isRow ? 'none' : '1px solid var(--cl-border)',
        borderRadius: isRow ? 0 : isInline ? 'var(--cl-radius-lg)' : 'var(--cl-radius-md)',
        overflow: 'hidden',
        ...style,
      }}
      {...rest}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onToggle && onToggle(!open)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: isRow ? 'var(--cl-row-py) 22px' : isInline ? '12px 14px' : '14px 18px',
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          fontFamily: 'var(--cl-font-sans)',
          fontSize: isInline ? 'var(--cl-text-sm)' : '0.92rem',
          fontWeight: isInline ? 'var(--cl-weight-regular)' : 'var(--cl-weight-semibold)',
          color: 'var(--cl-text)',
          textAlign: 'left',
        }}
      >
        {isInline ? (
          dot ? (
            <span
              aria-hidden="true"
              style={{
                width: 7, height: 7, borderRadius: 'var(--cl-radius-full)', flexShrink: 0,
                background: dot, boxShadow: `0 0 10px ${dot}`,
              }}
            />
          ) : null
        ) : (
          <span
            aria-hidden="true"
            style={{
              fontFamily: 'var(--cl-font-mono)',
              fontSize: '0.7rem',
              color: open ? 'var(--cl-primary-text)' : 'var(--cl-text-muted)',
              transform: open ? 'rotate(90deg)' : 'none',
              transition: 'transform var(--cl-dur-fast) var(--cl-ease), color var(--cl-dur-fast) var(--cl-ease)',
              flexShrink: 0,
            }}
          >▶</span>
        )}
        {/* Inline keeps the summary at its own width (it may shrink, never to nothing) so the
            meta sits beside it and View/Hide is pushed to the far edge. */}
        <span style={{ flex: isInline ? '0 1 auto' : 1, minWidth: 0 }}>{summary}</span>
        {meta ? <span style={{ color: 'var(--cl-text-muted)', fontFamily: 'var(--cl-font-mono)', fontSize: '0.76rem', flexShrink: 0 }}>{meta}</span> : null}
        {isInline ? (
          <span
            aria-hidden="true"
            style={{
              marginLeft: 'auto', flexShrink: 0,
              fontFamily: 'var(--cl-font-mono)', fontSize: 'var(--cl-text-xs)',
              letterSpacing: '0.08em', textTransform: 'uppercase',
              color: 'var(--cl-primary-text)',
            }}
          >{open ? 'Hide' : 'View'}</span>
        ) : null}
      </button>
      <div
        style={{
          display: 'grid',
          gridTemplateRows: open ? '1fr' : '0fr',
          transition: 'grid-template-rows var(--cl-dur) var(--cl-ease)',
        }}
      >
        {/* A 0fr row has no height but its subtree stays focusable, so a keyboard
            user would tab into invisible content. visibility:hidden removes it from
            the tab order and `inert` covers pointer/AT access; both are kept in the
            transition so the height animation still plays. */}
        <div
          inert={open ? undefined : ''}
          aria-hidden={open ? undefined : 'true'}
          style={{
            overflow: 'hidden',
            visibility: open ? 'visible' : 'hidden',
            transition: 'visibility var(--cl-dur) var(--cl-ease)',
          }}
        >
          <div style={{
            padding: isRow ? '4px 22px 18px 46px' : isInline ? '0 14px 12px' : '0 18px 18px 42px',
            borderTop: isInline ? '1px solid var(--cl-border)' : undefined,
            paddingTop: isInline ? 12 : undefined,
            color: 'var(--cl-text-muted)',
            fontSize: '0.88rem',
            lineHeight: 'var(--cl-leading-normal)',
          }}>{children}</div>
        </div>
      </div>
    </div>
  );
}

/**
 * Accordion — a stack of Disclosures. Pass `single` to allow only one open row.
 * `items` is an array of { id, summary, meta, content }.
 */
export function Accordion({ items = [], single = false, defaultOpen = [], style }) {
  const [openIds, setOpenIds] = React.useState(defaultOpen);
  const toggle = (id, next) => {
    setOpenIds((prev) => {
      if (single) return next ? [id] : [];
      return next ? prev.concat([id]) : prev.filter((x) => x !== id);
    });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, ...style }}>
      {items.map((it) => (
        <Disclosure
          key={it.id}
          open={openIds.indexOf(it.id) !== -1}
          onToggle={(next) => toggle(it.id, next)}
          summary={it.summary}
          meta={it.meta}
        >
          {it.content}
        </Disclosure>
      ))}
    </div>
  );
}
