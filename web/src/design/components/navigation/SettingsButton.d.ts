import React from 'react';

/**
 * SettingsButton — the one way into an app's settings: an icon-only gear named by a tooltip.
 * Placed in one of three positions: far right of the header, bottom-left of the app, or the
 * sidebar header beside the app's name.
 *
 * @startingPoint section="Navigation" subtitle="The settings gear, and where it goes" viewport="420x200"
 */
export interface SettingsButtonProps extends Omit<React.HTMLAttributes<HTMLElement>, 'onClick'> {
  /** Opens settings: navigates to the settings view, or opens the settings dialog or window. */
  onClick?: () => void;
  /** Render as a link instead, for a web app whose settings is a route. */
  href?: string;
  /** True while the settings view is showing (a view, not a separate window). */
  selected?: boolean;
  /** `sm` (28px) for a compact header, `md` (34px) elsewhere. @default "md" */
  size?: 'sm' | 'md';
  /** Which side the tooltip opens on: "bottom" in a header, "right" at the foot of a rail. */
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  /** The name. Keep "Settings". @default "Settings" */
  label?: string;
  style?: React.CSSProperties;
}

export function SettingsButton(props: SettingsButtonProps): JSX.Element;
export function GearIcon(props: { size?: number }): JSX.Element;
