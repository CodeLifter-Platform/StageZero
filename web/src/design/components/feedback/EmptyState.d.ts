import React from 'react';

/**
 * EmptyState — stands in for a list, pane or page with nothing in it: a mono kicker naming the
 * place, one line saying why it's empty or what goes here, and at most one action.
 *
 * @startingPoint section="Feedback" subtitle="Kicker, one line, one action" viewport="560x260"
 */
export interface EmptyStateProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  /** Mono uppercase name of the place ("RECORDINGS", "SEARCH · WORK"). */
  kicker?: string;
  /** The one line: why it's empty or what will appear here ("Nothing recorded in Work yet."). */
  title: React.ReactNode;
  /** One Button or link that fills the place ("Start recording"). Leave it off when there is nothing the user can do. */
  action?: React.ReactNode;
  /** `start` lines up with a left-aligned list or form; `center` fills a pane. @default "center" */
  align?: 'center' | 'start';
  /** `sm` inside a card, a menu or a narrow column. @default "md" */
  size?: 'sm' | 'md';
  /** Element to render, e.g. `li` inside an empty list. @default "div" */
  as?: keyof JSX.IntrinsicElements;
}

export function EmptyState(props: EmptyStateProps): JSX.Element;
