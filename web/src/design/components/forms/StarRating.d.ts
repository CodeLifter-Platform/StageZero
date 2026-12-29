import React from 'react';

/**
 * StarRating — a 1..max importance input in warning amber, with a mono caption.
 *
 * @startingPoint section="Forms" subtitle="1–5 importance input" viewport="420x110"
 */
export interface StarRatingProps {
  /** Current rating. 0 = unset. */
  value?: number;
  /**
   * Called with the picked number. Omit to render a read-only readout — the
   * stars then become presentational and the group carries an aria-label.
   */
  onChange?: (value: number) => void;
  /** Question text above the stars. */
  label?: string;
  /**
   * Captions indexed by value; index 0 is the unset case. Pass `null` to hide
   * the caption — only for a read-only readout beside its own label.
   */
  labels?: string[] | null;
  /** Number of stars. @default 5 */
  max?: number;
  /** Accessible group name when no label is given. */
  name?: string;
  style?: React.CSSProperties;
}

export function StarRating(props: StarRatingProps): JSX.Element;
