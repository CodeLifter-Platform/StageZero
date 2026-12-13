import React from 'react';
import { Tooltip } from '../feedback/Tooltip.jsx';

/** The gear. Stroke-only so it reads at 16px on both themes. */
export function GearIcon({ size = 18 }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

/**
 * SettingsButton — the one way into an app's settings: an icon-only gear, named by a tooltip.
 *
 * It sits in one of three places (see the prompt): the far right of the header, the bottom-left of the
 * app (the foot of the sidebar or rail), or the sidebar header beside the app's name. One per window.
 * `selected` marks it while the settings view is showing, when settings is a view rather than a window.
 */
export function SettingsButton({
  onClick,
  href,
  selected = false,
  size = 'md',
  tooltipSide,
  label = 'Settings',
  style,
  ...rest
}) {
  const box = size === 'sm' ? 28 : 34;
  const [hover, setHover] = React.useState(false);
  const Tag = href ? 'a' : 'button';
  return (
    <Tooltip label={label} side={tooltipSide}>
      <Tag
        {...(href ? { href } : { type: 'button', onClick })}
        aria-label={label}
        aria-current={selected ? 'page' : undefined}
        data-testid="nav-settings"
        id="nav-settings"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          width: box, height: box, flexShrink: 0,
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          border: 'none', borderRadius: 'var(--cl-radius-sm)', cursor: 'pointer', textDecoration: 'none',
          background: selected ? 'var(--cl-primary-glow)' : hover ? 'var(--cl-surface)' : 'transparent',
          color: selected ? 'var(--cl-primary-text)' : hover ? 'var(--cl-text)' : 'var(--cl-text-muted)',
          transition: 'background var(--cl-dur-fast) var(--cl-ease), color var(--cl-dur-fast) var(--cl-ease)',
          ...style,
        }}
        {...rest}
      >
        <GearIcon size={size === 'sm' ? 16 : 18} />
      </Tag>
    </Tooltip>
  );
}
