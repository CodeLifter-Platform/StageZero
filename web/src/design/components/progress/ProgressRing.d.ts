import React from 'react';

/**
 * ProgressRing — circular progress, determinate or indeterminate, with optional
 * label, status message and metadata beside it.
 *
 * @startingPoint section="Progress" subtitle="Circular progress, determinate or indeterminate" viewport="420x120"
 */
export interface ProgressRingProps extends React.HTMLAttributes<HTMLDivElement> {
  /** 0–100. Omit, or pass null, for indeterminate. Clamped. */
  value?: number | null;
  /** What is progressing. Shown beside the ring. */
  label?: React.ReactNode;
  /** The current step in words. Announced politely when it changes. */
  status?: React.ReactNode;
  /** Quantities in mono — bytes, counts, elapsed time. */
  meta?: React.ReactNode;
  /** @default "default" */
  tone?: 'default' | 'success' | 'warning' | 'danger';
  /**
   * xs 16px and sm 28px are glyph-sized for rows and toolbars; md 56px and
   * lg 88px carry the percentage in the centre. @default "md"
   */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /**
   * Show the percentage — in the centre at md/lg, after the label at xs/sm.
   * Ignored when indeterminate. @default true
   */
  showValue?: boolean;
}

export function ProgressRing(props: ProgressRingProps): JSX.Element;
