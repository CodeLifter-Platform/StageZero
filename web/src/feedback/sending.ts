import { api, ApiError } from '../api/client';
import { addToOutbox, deferInOutbox, loadOutbox, removeFromOutbox, type OutboxEntry } from './outbox';
import type { Report } from './report';

export type Refusal = 'unauthorized' | 'closed' | 'invalid';

type SendResult =
  | { outcome: 'sent'; id?: string; url?: string }
  | { outcome: 'later'; retryAfterSeconds?: number; stop: boolean }
  | { outcome: Refusal };

/**
 * One attempt. Anything StageZero's own API didn't name as a refusal (no network, a proxy's page,
 * a session that ended) counts as "later", so no report is lost to an answer nobody understood.
 */
async function send(report: Report): Promise<SendResult> {
  try {
    const sent = await api.feedback.send(report);
    return { outcome: 'sent', id: sent.id ?? undefined, url: sent.url ?? undefined };
  } catch (error) {
    if (!(error instanceof ApiError)) return { outcome: 'later', stop: false };
    if (error.reason === 'unauthorized' || error.reason === 'closed' || error.reason === 'invalid') return { outcome: error.reason };
    if (error.status === 400 || error.status === 413) return { outcome: 'invalid' };
    // Signed out, or told how long to wait: every other report would get the same answer.
    return { outcome: 'later', retryAfterSeconds: error.retryAfterSeconds, stop: error.isSignedOut || error.retryAfterSeconds !== undefined };
  }
}

/** What the design system's form takes back from `submit`. */
export type Submitted = { id?: string; url?: string; queued?: false } | { queued: true };

/** Sends a new report: sent, or kept in the outbox, or thrown as `{ reason }`, which keeps the draft. */
export async function submitReport(report: Report): Promise<Submitted> {
  const result = await send(report);
  if (result.outcome === 'sent') return { id: result.id, url: result.url };
  if (result.outcome === 'later') {
    addToOutbox(report, Date.now(), result.retryAfterSeconds);
    return { queued: true };
  }
  throw { reason: result.outcome };
}

let flushing: Promise<OutboxEntry[]> | null = null;

/**
 * Retries what is waiting, oldest first, one at a time: all of it when forced (launch, the panel
 * opening, Send now), else only what is due. One pass at a time, so nothing is posted twice.
 */
export function flushOutbox(force: boolean): Promise<OutboxEntry[]> {
  flushing ??= flush(force).finally(() => { flushing = null; });
  return flushing;
}

async function flush(force: boolean): Promise<OutboxEntry[]> {
  for (const entry of loadOutbox()) {
    if (!force && Date.parse(entry.nextAttempt) > Date.now()) continue;
    const id = entry.report.metadata.reportId;
    const result = await send(entry.report);
    if (result.outcome === 'sent') { removeFromOutbox(id, Date.now()); continue; }
    deferInOutbox(id, Date.now(), result.outcome === 'later' ? result.retryAfterSeconds : undefined);
    // A report the site won't take doesn't hold up the ones behind it.
    if (result.outcome === 'later' ? result.stop : result.outcome !== 'invalid') break;
  }
  return loadOutbox();
}
