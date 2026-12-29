import React from 'react';

/** Diagnostics the host collects and the widget shows before sending. */
export interface FeedbackContext {
  /** App slug, e.g. "boxcar". */
  app: string;
  appVersion: string;
  /** Current page or screen name. */
  screen?: string;
  os?: string;
  arch?: string;
  /** Anonymous per-install id; the API rate limits on it. */
  installId?: string;
  user?: { id?: string; email?: string };
  /** Recent log lines, already redacted app-side. */
  logTail?: string;
  /** Data URL captured when the dialog opens. */
  screenshot?: string;
  /**
   * The id the user can quote back: a UUID v7 the host mints before the form opens and also
   * sends as `metadata.reportId`. Shown first in the diagnostics and on the thank-you, with Copy.
   */
  reportId?: string;
}

export interface FeedbackPayload extends FeedbackContext {
  type: 'bug' | 'feature';
  title: string;
  body: string;
  /** Bug reports only. */
  repro?: string;
  /** 1–5, from StarRating. */
  importance: number;
  contactOk: boolean;
}

/** What `submit` resolves with. */
export interface FeedbackResult {
  /** The item id the server returned (`#42`). */
  id?: string;
  /** Where the item can be seen, e.g. the app's board. */
  url?: string | null;
  /** The report could not be sent yet and is waiting in the host's outbox. Shows the Saved state. */
  queued?: boolean;
}

/**
 * Why a send failed. Reject `submit` with `{ reason }`; anything else counts as `network`.
 * `unauthorized` (401, the token is revoked) and `closed` (403, intake is closed) cannot be
 * fixed by retrying, so the widget offers Copy report instead of Try again.
 */
export type FeedbackFailure = 'network' | 'unauthorized' | 'closed' | 'invalid';

/**
 * FeedbackWidget — platform-standard report form: bug or feature first, then the matching form.
 * On its own it renders a fixed bottom-right button; inside a Help & Feedback panel the host
 * opens it with `trigger="none"` and `open`.
 *
 * @startingPoint section="Feedback" subtitle="Two-step bug and feature report dialog" viewport="520x620"
 */
export interface FeedbackWidgetProps {
  /** Prefilled diagnostics sent with the report. */
  context: FeedbackContext;
  /**
   * Transport. Resolve with a `FeedbackResult` (`queued: true` when it went to the outbox);
   * reject with `{ reason: FeedbackFailure }` to show the failure state, which keeps the draft.
   */
  submit: (payload: FeedbackPayload) => Promise<FeedbackResult | void>;
  /** Thank-you copy. Defaults to the platform line. */
  thanks?: string;
  /** Line shown when the report was queued rather than sent. */
  queuedMessage?: string;
  /** Controlled open state. Leave undefined to let the widget's own button drive it. */
  open?: boolean;
  /** Called with the next open state, from the button, Close, Escape, Cancel or Done. */
  onOpenChange?: (open: boolean) => void;
  /** `button` renders the fixed bottom-right button; `none` renders only the dialog, for a host that opens it. @default "button" */
  trigger?: 'button' | 'none';
  /** Button offset from the bottom-right corner in px. @default 22 */
  offset?: number;
  style?: React.CSSProperties;
}

export function FeedbackWidget(props: FeedbackWidgetProps): JSX.Element;
