import React from 'react';

/** Controlled toggle switch. Track fills purple when on. */
export interface SwitchProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  /** Current on/off state (controlled). */
  checked?: boolean;
  /** Called with the next boolean value on toggle. */
  onChange?: (next: boolean) => void;
  disabled?: boolean;
  style?: React.CSSProperties;
  /** Name it when no visible label sits beside it. */
  'aria-label'?: string;
}

export function Switch(props: SwitchProps): JSX.Element;
