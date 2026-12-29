import { Button } from '../ui';
import { useHelpFeedback } from './context';

/** The bug icon in the top bar: the way into Help & Feedback from every page. */
export function HelpFeedbackButton() {
  const { open, pending } = useHelpFeedback();
  const label = pending === 0 ? 'Help & Feedback' : `Help & Feedback, ${pending} ${pending === 1 ? 'report' : 'reports'} waiting to send`;
  return (
    <Button variant="ghost" size="sm" onClick={open} aria-label={label} aria-haspopup="dialog" title="Help & Feedback">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        <rect x="5" y="5" width="6" height="8.5" rx="3" />
        <path d="M6 5a2 2 0 0 1 4 0M8 8v5.5M5 7.5 2.5 6M11 7.5 13.5 6M5 9.75H2M11 9.75h3M5 12l-2.5 1.5M11 12l2.5 1.5" />
      </svg>
    </Button>
  );
}
