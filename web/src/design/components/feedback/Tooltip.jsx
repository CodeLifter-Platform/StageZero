import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8;
const EDGE = 6;
const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** Where the bubble goes for one side, before clamping to the viewport. */
function at(side, a, w, h) {
  if (side === 'right') return { left: a.right + GAP, top: a.top + (a.height - h) / 2 };
  if (side === 'left') return { left: a.left - GAP - w, top: a.top + (a.height - h) / 2 };
  if (side === 'bottom') return { left: a.left + (a.width - w) / 2, top: a.bottom + GAP };
  return { left: a.left + (a.width - w) / 2, top: a.top - GAP - h };
}

const fits = (p, w, h, vw, vh) => p.left >= EDGE && p.top >= EDGE && p.left + w <= vw - EDGE && p.top + h <= vh - EDGE;

/**
 * Tooltip — the name of a control that shows only an icon. A small label beside the
 * control after a short hover, or at once on keyboard focus. It renders in a portal, so
 * a rail's overflow never clips it, and flips to the opposite side at the viewport edge.
 */
export function Tooltip({
  label,
  side = 'top',
  delay = 300,
  disabled = false,
  block = false,
  children,
  style,
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const anchorRef = useRef(null);
  const bubbleRef = useRef(null);
  const timer = useRef(null);
  const id = useId();
  const shown = open && !disabled && label != null && label !== '';

  const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  const show = (wait) => {
    clear();
    if (wait > 0) timer.current = setTimeout(() => setOpen(true), wait);
    else setOpen(true);
  };
  const hide = useCallback(() => { clear(); setOpen(false); setPos(null); }, []);

  useEffect(() => clear, []);

  useLayoutEffect(() => {
    if (!shown) return;
    const anchor = anchorRef.current;
    const bubble = bubbleRef.current;
    if (!anchor || !bubble) return;
    const a = (anchor.firstElementChild || anchor).getBoundingClientRect();
    const w = bubble.offsetWidth;
    const h = bubble.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let p = at(side, a, w, h);
    if (!fits(p, w, h, vw, vh)) {
      const flipped = at(OPPOSITE[side] || 'bottom', a, w, h);
      if (fits(flipped, w, h, vw, vh)) p = flipped;
    }
    setPos({
      left: Math.max(EDGE, Math.min(p.left, vw - EDGE - w)),
      top: Math.max(EDGE, Math.min(p.top, vh - EDGE - h)),
    });
  }, [shown, side, label]);

  // Anything that moves the control or shows the user has moved on takes the label away.
  useEffect(() => {
    if (!shown) return;
    const onKey = (e) => { if (e.key === 'Escape') hide(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [shown, hide]);

  const onFocus = (e) => {
    // Only for the keyboard: a click focuses too, and the label would sit over what it opened.
    let keyboard = true;
    try { keyboard = e.target.matches(':focus-visible'); } catch { /* older engines: show */ }
    if (keyboard) show(0);
  };

  return (
    <span
      ref={anchorRef}
      onMouseEnter={() => show(delay)}
      onMouseLeave={hide}
      onFocus={onFocus}
      onBlur={hide}
      onPointerDown={hide}
      style={{ display: block ? 'block' : 'inline-flex', ...style }}
    >
      {children}
      {shown && typeof document !== 'undefined' ? createPortal(
        <div
          ref={bubbleRef}
          id={id}
          role="tooltip"
          style={{
            position: 'fixed', zIndex: 120, pointerEvents: 'none',
            left: pos ? pos.left : 0, top: pos ? pos.top : 0,
            visibility: pos ? 'visible' : 'hidden',
            maxWidth: 260, padding: '4px 8px',
            background: 'var(--cl-surface)', color: 'var(--cl-text)',
            border: '1px solid var(--cl-border)', borderRadius: 'var(--cl-radius-sm)',
            boxShadow: 'var(--cl-shadow-md)',
            fontFamily: 'var(--cl-font-sans)', fontSize: 'var(--cl-text-xs)',
            fontWeight: 'var(--cl-weight-medium)', lineHeight: 'var(--cl-leading-snug)',
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}
        >
          {label}
        </div>,
        document.body,
      ) : null}
    </span>
  );
}
