import type { Report } from './report';

// Reports waiting to be sent, each exactly as it would be posted, in this browser's localStorage
// (the web app's data directory). It holds no credential: the feedback token is on the server and
// the session is an HTTP-only cookie. A report leaves it only when the site accepts it, so signing
// out or resetting preferences doesn't touch it.

export const OUTBOX_KEY = 'stagezero.feedback.outbox';

export interface OutboxEntry {
  report: Report;
  /** ISO time it was first kept. */
  queuedAt: string;
  attempts: number;
  /** ISO time before which it isn't retried on its own. */
  nextAttempt: string;
}

/** After this long a waiting report is still kept, and Settings says to copy it. */
export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** One minute, doubling, capped at six hours. */
export const backoffMs = (attempts: number) => Math.min(60_000 * 2 ** Math.max(0, attempts - 1), 6 * 60 * 60 * 1000);

// Used only when the browser refuses storage: the reports then last as long as the page.
let memory: OutboxEntry[] = [];

const isDate = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

function isEntry(value: unknown): value is OutboxEntry {
  const e = value as Partial<OutboxEntry> | null;
  return typeof e === 'object' && e !== null && typeof e.report?.metadata?.reportId === 'string'
    && isDate(e.queuedAt) && typeof e.attempts === 'number' && isDate(e.nextAttempt);
}

function readStored(raw: string): { entries: OutboxEntry[]; whole: boolean } {
  try {
    const stored = JSON.parse(raw) as unknown;
    if (!Array.isArray(stored)) return { entries: [], whole: false };
    const entries = stored.filter(isEntry);
    return { entries, whole: entries.length === stored.length };
  } catch {
    return { entries: [], whole: false };
  }
}

export function loadOutbox(): OutboxEntry[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    return raw === null ? memory : readStored(raw).entries;
  } catch {
    return memory;
  }
}

function save(entries: OutboxEntry[], now: number): OutboxEntry[] {
  try {
    const old = localStorage.getItem(OUTBOX_KEY);
    // Never silently emptied: what can't be read is set aside before it is written over.
    if (old !== null && !readStored(old).whole) {
      const stamp = new Date(now).toISOString().replace(/\D/g, '').slice(0, 14);
      localStorage.setItem(`${OUTBOX_KEY}.unreadable-${stamp}`, old);
    }
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(entries));
    memory = [];
  } catch {
    memory = entries;
  }
  return entries;
}

const after = (now: number, attempts: number, retryAfterSeconds?: number) =>
  new Date(now + (retryAfterSeconds ? retryAfterSeconds * 1000 : backoffMs(attempts))).toISOString();

/** Keeps a report, once per report id. */
export function addToOutbox(report: Report, now: number, retryAfterSeconds?: number): OutboxEntry[] {
  const entries = loadOutbox();
  if (entries.some((e) => e.report.metadata.reportId === report.metadata.reportId)) return entries;
  return save([...entries, { report, queuedAt: new Date(now).toISOString(), attempts: 1, nextAttempt: after(now, 1, retryAfterSeconds) }], now);
}

/** The site accepted it: the only way a report leaves. */
export function removeFromOutbox(reportId: string, now: number): OutboxEntry[] {
  return save(loadOutbox().filter((e) => e.report.metadata.reportId !== reportId), now);
}

/** A retry didn't get through: count it and push the next one out. */
export function deferInOutbox(reportId: string, now: number, retryAfterSeconds?: number): OutboxEntry[] {
  return save(loadOutbox().map((e) => (e.report.metadata.reportId === reportId
    ? { ...e, attempts: e.attempts + 1, nextAttempt: after(now, e.attempts + 1, retryAfterSeconds) }
    : e)), now);
}

export const isStale = (entry: OutboxEntry, now: number) => now - Date.parse(entry.queuedAt) > STALE_AFTER_MS;
