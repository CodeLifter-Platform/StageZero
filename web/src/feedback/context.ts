import { createContext, useContext } from 'react';

export interface HelpFeedback {
  /** Opens the Help & Feedback panel. */
  open: () => void;
  /** Reports waiting to send. */
  pending: number;
  /** One has waited over a week. */
  stale: boolean;
  /** The waiting reports as plain text, for the clipboard. */
  waitingText: () => string;
}

export const HelpFeedbackContext = createContext<HelpFeedback | null>(null);

export function useHelpFeedback(): HelpFeedback {
  const value = useContext(HelpFeedbackContext);
  if (!value) throw new Error('useHelpFeedback outside HelpFeedbackProvider');
  return value;
}
