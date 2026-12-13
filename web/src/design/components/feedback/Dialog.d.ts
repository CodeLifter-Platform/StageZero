import React from 'react';

/** Modal dialog with dimmed, blurred backdrop and glow-lit panel. */
export interface DialogProps {
  /** Whether the dialog is shown. */
  open: boolean;
  /** Called on Escape and on a backdrop click (wire to your close handler). */
  onClose?: () => void;
  /** Heading text; also the dialog's accessible name. */
  title?: React.ReactNode;
  /** Mono uppercase line above the title ("LagrangePoint 0.9.2"). */
  kicker?: React.ReactNode;
  /** Body content. */
  children?: React.ReactNode;
  /** Footer node — typically right-aligned action Buttons. */
  footer?: React.ReactNode;
  /** Panel max width in px. @default 440 */
  width?: number;
  /** false: Escape and the backdrop do nothing; the footer is the only way out. @default true */
  dismissible?: boolean;
  /** CSS selector inside the panel to focus on open, instead of the first control. */
  initialFocus?: string;
  /** Id of an element that names the dialog, when there is no `title`. */
  labelledBy?: string;
  style?: React.CSSProperties;
}

export function Dialog(props: DialogProps): JSX.Element | null;
