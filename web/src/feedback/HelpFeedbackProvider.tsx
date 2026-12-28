import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { resetPreferences } from '../app/preferences';
import { useSession } from '../app/session';
import { FeedbackWidget, HelpFeedbackPanel, type FeedbackPayload, type HelpReset, type KnownIssuesState } from '../ui';
import { HelpFeedbackContext } from './context';
import { isStale, loadOutbox, type OutboxEntry } from './outbox';
import { APP_NAME, APP_VERSION, buildReport, platformOf, reportText, screenOf, uuidv7 } from './report';
import { flushOutbox, submitReport } from './sending';

/** The soonest the outbox is tried again on its own. */
const MIN_RETRY_MS = 30_000;
/** The longest one timer runs (a browser's own limit is under the 30 days a site may ask for). */
const MAX_TIMER_MS = 6 * 60 * 60 * 1000;

/**
 * Help & Feedback (Platform-Standards/process/feedback.md): the design system's panel and report
 * form, with what they need from StageZero: known issues, a report id minted before the form
 * opens, sending with the outbox behind it, and the resets.
 */
export function HelpFeedbackProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { info, signOut } = useSession();
  const signedIn = Boolean(info?.user);
  const [panelOpen, setPanelOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [known, setKnown] = useState<KnownIssuesState>({ state: 'loading' });
  const [boardUrl, setBoardUrl] = useState<string | undefined>();
  const [waiting, setWaiting] = useState<OutboxEntry[]>(loadOutbox);
  const [reportId, setReportId] = useState(() => uuidv7());
  const latestRead = useRef(0);

  const loadKnown = useCallback(async () => {
    const mine = ++latestRead.current;
    setKnown({ state: 'loading' });
    let next: KnownIssuesState;
    try {
      const { items, boardUrl: board } = await api.feedback.knownIssues();
      if (!Array.isArray(items)) throw new Error('not the expected answer');
      next = { state: 'ready', items: items.map((i) => ({ ...i, status: i.status ?? undefined })) };
      if (mine === latestRead.current) setBoardUrl(board ?? undefined);
    } catch {
      next = { state: 'error' }; // "Couldn't check", never "no known issues"
    }
    if (mine === latestRead.current) setKnown(next);
  }, []);

  const flush = useCallback(async (force: boolean) => {
    if (loadOutbox().length > 0) setWaiting(await flushOutbox(force));
  }, []);

  // Retried once someone is signed in (the API takes no report otherwise), then on a back-off.
  useEffect(() => { if (signedIn) void flush(true); }, [signedIn, flush]);
  useEffect(() => {
    if (!signedIn || waiting.length === 0) return;
    const next = Math.min(...waiting.map((e) => Date.parse(e.nextAttempt)));
    const timer = window.setTimeout(() => { void flush(false); }, Math.min(MAX_TIMER_MS, Math.max(MIN_RETRY_MS, next - Date.now())));
    return () => window.clearTimeout(timer);
  }, [signedIn, waiting, flush]);

  const open = useCallback(() => {
    setPanelOpen(true);
    void loadKnown();
    void flush(true);
  }, [loadKnown, flush]);

  const diagnostics = useMemo(() => ({
    reportId, appVersion: APP_VERSION, platform: platformOf(navigator.userAgent), screen: screenOf(pathname),
  }), [reportId, pathname]);

  const submit = async (payload: FeedbackPayload) => {
    try {
      return await submitReport(buildReport({ ...payload, email: payload.user?.email }, diagnostics));
    } finally {
      setWaiting(loadOutbox());
    }
  };

  const changeReportOpen = (next: boolean) => {
    setReportOpen(next);
    // The next report gets its own id; an open form keeps the one it shows.
    if (!next) setReportId(uuidv7());
  };

  const resets: HelpReset[] = [
    {
      id: 'preferences', label: 'Reset preferences',
      description: 'The theme and the sidebar go back to their defaults in this browser.',
      confirm: "Put this browser's theme and sidebar back to their defaults? Nothing on the server changes.",
      onReset: resetPreferences,
    },
    {
      id: 'sign-out', label: 'Sign out',
      description: 'Ends your session in this browser.',
      confirm: 'Sign out of StageZero in this browser?', confirmLabel: 'Sign out',
      onReset: async () => { await signOut(); setPanelOpen(false); navigate('/login'); },
    },
  ];

  const value = useMemo(() => ({
    open,
    pending: waiting.length,
    stale: waiting.some((e) => isStale(e, Date.now())),
    waitingText: () => loadOutbox().map((e) => reportText(e.report)).join('\n\n----\n\n'),
  }), [open, waiting]);

  return (
    <HelpFeedbackContext.Provider value={value}>
      {children}
      <HelpFeedbackPanel open={panelOpen && signedIn} onClose={() => setPanelOpen(false)} app={APP_NAME} appVersion={APP_VERSION}
        knownIssues={known} onRetryKnownIssues={() => void loadKnown()} boardUrl={boardUrl}
        onReport={() => setReportOpen(true)} pending={waiting.length} onSendPending={() => void flush(true)} resets={resets} />
      <FeedbackWidget trigger="none" open={reportOpen && signedIn} onOpenChange={changeReportOpen} submit={submit}
        context={{ app: APP_NAME, appVersion: APP_VERSION, screen: diagnostics.screen, os: diagnostics.platform, reportId }} />
    </HelpFeedbackContext.Provider>
  );
}
