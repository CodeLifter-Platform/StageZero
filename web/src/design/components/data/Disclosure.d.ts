import React from 'react';

/**
 * Disclosure — the CodeLifter expand/collapse primitive. Animates height via a
 * grid-template-rows transition, so content of any size opens smoothly.
 *
 * @startingPoint section="Data" subtitle="Expand/collapse disclosure" viewport="560x200"
 */
export interface DisclosureProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Whether the panel is open (controlled). @default false */
  open?: boolean;
  /** Called with the next open state when the header is clicked. */
  onToggle?: (next: boolean) => void;
  /** Header content — the always-visible summary line. */
  summary?: React.ReactNode;
  /** Right-aligned mono metadata in the header (count, size, version). */
  meta?: React.ReactNode;
  /** Revealed content. */
  children?: React.ReactNode;
  /**
   * `panel` is a bordered card; `row` is borderless for use inside a table;
   * `inline` is a compact in-card panel with a View/Hide affordance, for use
   * inside a dialog. @default "panel"
   */
  variant?: 'panel' | 'row' | 'inline';
  /** `inline` only: status dot color left of the summary, e.g. `var(--cl-accent)`. */
  dot?: string;
}

export function Disclosure(props: DisclosureProps): JSX.Element;

export interface AccordionItem {
  id: string;
  summary: React.ReactNode;
  meta?: React.ReactNode;
  content: React.ReactNode;
}

/** Accordion — a stack of Disclosures. */
export interface AccordionProps {
  items: AccordionItem[];
  /** Allow only one open row at a time. @default false */
  single?: boolean;
  /** Ids open on first render. */
  defaultOpen?: string[];
  style?: React.CSSProperties;
}

export function Accordion(props: AccordionProps): JSX.Element;
