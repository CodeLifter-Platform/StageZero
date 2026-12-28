import React from 'react';

/** One open bug from the app's board on codelifter.net. */
export interface KnownIssue {
  id: string;
  title: string;
  /** Public status once past `open`: "Triaged", "Planned", "In progress". */
  status?: string;
  /** Vote count from the board. */
  votes?: number;
  /** The item or the board, opened in the browser. */
  url?: string;
}

/** The three states the Current issues block can be in. Never show "none" when the read failed. */
export interface KnownIssuesState {
  state: 'loading' | 'ready' | 'error';
  /** `ready` only. An empty list shows "No known issues on our end." */
  items?: KnownIssue[];
}

/** One recoverable reset the app owns. */
export interface HelpReset {
  id: string;
  /** "Reset preferences", "Clear image cache", "Sign out". */
  label: string;
  /** What it does, in one line. */
  description?: string;
  /** The confirmation sentence. @default "<label>? This cannot be undone." */
  confirm?: string;
  /** The confirm button's label. @default "Reset" */
  confirmLabel?: string;
  /** Does the reset. Reject to show the failure line. */
  onReset: () => void | Promise<void>;
}

/**
 * HelpFeedbackPanel — the Help & Feedback dialog every CodeLifter UI app ships: the app's
 * current issues, Report an issue (which opens FeedbackWidget), and its resets.
 *
 * @startingPoint section="Feedback" subtitle="Current issues, bug report, resets" viewport="600x640"
 */
export interface HelpFeedbackPanelProps {
  /** Whether the panel is shown. */
  open: boolean;
  /** Done, Escape and the backdrop all call this. */
  onClose?: () => void;
  /** App name in the header ("BoxCar"). */
  app: string;
  appVersion: string;
  /** What the host read from `GET /api/feedback?app=…&kind=bug&open=true`. @default { state: "loading" } */
  knownIssues?: KnownIssuesState;
  /** Shown as Retry on the couldn't-check alert. */
  onRetryKnownIssues?: () => void;
  /** The app's board, linked when there are issues to see. */
  boardUrl?: string;
  /**
   * The app's board is private: leaves out Current issues and the board link, whatever
   * `knownIssues` and `boardUrl` hold, because its public read answers 404. @default false
   */
  privateBoard?: boolean;
  /** Opens the FeedbackWidget (`trigger="none"`, `open`). */
  onReport: () => void;
  /** Reports waiting in the host's outbox. @default 0 */
  pending?: number;
  /** Shown as Send now beside the waiting count. */
  onSendPending?: () => void;
  /** The app's resets. At least Reset preferences; the block is hidden when empty. */
  resets?: HelpReset[];
  /** The ? button in the footer: help, docs or the forum. Hidden when unset. */
  helpUrl?: string;
  style?: React.CSSProperties;
}

export function HelpFeedbackPanel(props: HelpFeedbackPanelProps): JSX.Element | null;
