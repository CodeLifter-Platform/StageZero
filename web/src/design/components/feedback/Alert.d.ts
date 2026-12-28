import React from 'react';

/**
 * Alert — an inline notice that stays in the layout until the condition clears or the
 * user dismisses it. Tinted band, tone icon, optional bold lead and one optional action.
 *
 * @startingPoint section="Feedback" subtitle="Inline notice: info, success, warning, danger" viewport="720x220"
 */
export interface AlertProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Meaning of the notice. `warning` and `danger` are announced (`role="alert"`); the others are polite (`role="status"`). @default "info" */
  tone?: 'info' | 'success' | 'warning' | 'danger';
  /** Bold lead in the tone's text step, run into the body ("Tailnet offline."). */
  title?: React.ReactNode;
  /** Body copy: what happened and what still works. */
  children?: React.ReactNode;
  /** One action, usually a ghost or outline `Button`, or a link. */
  action?: React.ReactNode;
  /** Shows a close button. Leave it off for a notice that clears itself when the condition does. */
  onDismiss?: () => void;
  /** Accessible name of the close button. @default "Dismiss" */
  dismissLabel?: string;
  /** Replace the tone glyph, or `false` for none. */
  icon?: React.ReactNode | false;
  /** `inline` is a rounded box inside content; `banner` runs edge to edge at the top of a pane, square, with a bottom rule only. @default "inline" */
  variant?: 'inline' | 'banner';
}

export function Alert(props: AlertProps): JSX.Element;
