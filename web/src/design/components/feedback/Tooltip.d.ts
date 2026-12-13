import React from 'react';

/**
 * Tooltip — the name of a control that shows only an icon: a small label beside it after a
 * short hover, or at once on keyboard focus.
 *
 * @startingPoint section="Feedback" subtitle="The name of an icon-only control" viewport="420x200"
 */
export interface TooltipProps {
  /** What the control is, in a word or two ("Machines"). Empty shows nothing. */
  label: React.ReactNode;
  /** The side of the control the label sits on; it flips at the viewport edge. @default "top" */
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Milliseconds of hover before the label shows. Keyboard focus never waits. @default 300 */
  delay?: number;
  /** Show nothing: for a control whose label is already on screen. @default false */
  disabled?: boolean;
  /** Wrap as a block, for a control that fills its row (a rail item). @default false */
  block?: boolean;
  /** The one control being named. It carries its own `aria-label`. */
  children: React.ReactNode;
  style?: React.CSSProperties;
}

export function Tooltip(props: TooltipProps): JSX.Element;
