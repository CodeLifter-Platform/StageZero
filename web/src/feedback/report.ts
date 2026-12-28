// What a Help & Feedback report carries (Platform-Standards/process/feedback.md → The contract).
// Everything StageZero adds on its own is a word from a fixed vocabulary or a version: never a
// hostname, an address, a record, a token or the operator's email. What the person types is
// theirs and is sent as written.

export const APP_NAME = 'StageZero';
/** Which head sent it: the platform's word for a web app. */
export const CLIENT = 'web';
export const TITLE_LIMIT = 200;
export const BODY_LIMIT = 8000;
const SHORT_LIMIT = 120;
const METADATA_LIMIT = 4000;

/** The release this build belongs to; the image build sets it (StageZero/Dockerfile). */
export const APP_VERSION: string = (import.meta.env.VITE_APP_VERSION as string | undefined)?.trim() || '0.0.0-dev';

export type Screen =
  | 'home' | 'ip-monitor' | 'dns' | 'tunnel-setup' | 'tunnel-routes' | 'storage' | 'settings' | 'sign-in' | 'other';

const SCREENS: Record<string, Screen> = {
  '': 'home', 'ip-monitor': 'ip-monitor', 'dns-config': 'dns', 'tunnel-settings': 'tunnel-setup', 'tunnel-routes': 'tunnel-routes',
  storage: 'storage', settings: 'settings',
  login: 'sign-in', setup: 'sign-in', 'forgot-password': 'sign-in', 'reset-password': 'sign-in', 'account-setup': 'sign-in',
};

/** The page's name from the path's first part; ids further along never reach a report. */
export function screenOf(pathname: string): Screen {
  const first = pathname.split('/')[1] ?? '';
  return Object.hasOwn(SCREENS, first) ? SCREENS[first] ?? 'other' : 'other';
}

/** "Web · macOS · Chrome 131": a browser says no more than this reliably. */
export function platformOf(userAgent: string): string {
  const os =
    /iPad|iPhone|iPod/.test(userAgent) ? 'iOS'
    : /Android/.test(userAgent) ? 'Android'
    : /Windows/.test(userAgent) ? 'Windows'
    : /Mac OS X|Macintosh/.test(userAgent) ? 'macOS'
    : /CrOS/.test(userAgent) ? 'ChromeOS'
    : /Linux/.test(userAgent) ? 'Linux'
    : 'Unknown OS';
  const browsers: [string, RegExp][] = [
    ['Edge', /Edg(?:e|A|iOS)?\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
    ['Safari', /Version\/(\d+)[\d.]* .*Safari/],
  ];
  for (const [name, pattern] of browsers) {
    const major = pattern.exec(userAgent)?.[1];
    if (major) return `Web · ${os} · ${name} ${major}`;
  }
  return `Web · ${os} · Unknown browser`;
}

/** A UUID v7 (RFC 9562): 48 bits of Unix milliseconds, then random bits. */
export function uuidv7(now: number = Date.now()): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ms = Math.floor(now);
  for (let i = 5; i >= 0; i -= 1) { bytes[i] = ms % 256; ms = Math.floor(ms / 256); }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** What the person wrote: the design system form's payload, as far as it is used. */
export interface Draft {
  type: 'bug' | 'feature';
  title: string;
  body: string;
  repro?: string;
  importance: number;
  contactOk: boolean;
  email?: string;
}

/** What StageZero knows on its own. */
export interface Diagnostics {
  reportId: string;
  appVersion: string;
  platform: string;
  screen: Screen;
}

/** One report exactly as it is posted; also what the outbox keeps. */
export interface Report {
  kind: 'bug' | 'feature';
  title: string;
  body: string;
  appVersion: string;
  platform: string;
  reporterEmail?: string;
  metadata: { reportId: string; client: string; screen: string; importance: number; repro?: string };
}

/** At most `limit` UTF-16 units, never ending on half a surrogate pair. */
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, Math.max(0, limit));
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export function buildReport(draft: Draft, diagnostics: Diagnostics): Report {
  const metadata: Report['metadata'] = {
    reportId: diagnostics.reportId,
    client: CLIENT,
    screen: diagnostics.screen,
    importance: Math.min(5, Math.max(0, Math.round(draft.importance))),
  };
  let repro = draft.type === 'bug' ? (draft.repro ?? '').trim() : '';
  if (repro) metadata.repro = repro;
  // The steps are the only free text in metadata, so they are what gets shorter.
  while (repro && JSON.stringify(metadata).length > METADATA_LIMIT) {
    repro = clip(repro, repro.length - Math.max(64, Math.floor(repro.length / 4)));
    if (repro) metadata.repro = `${repro}…`; else delete metadata.repro;
  }

  const report: Report = {
    kind: draft.type,
    title: clip(draft.title.trim(), TITLE_LIMIT),
    body: clip(draft.body.trim(), BODY_LIMIT),
    appVersion: clip(diagnostics.appVersion.trim(), SHORT_LIMIT),
    platform: clip(diagnostics.platform.trim(), SHORT_LIMIT),
    metadata,
  };
  const email = clip((draft.email ?? '').trim(), SHORT_LIMIT);
  if (draft.contactOk && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) report.reporterEmail = email;
  return report;
}

/** The plain text Copy report puts on the clipboard (the standard's lines, in its order; never the address). */
export function reportText(report: Report): string {
  return [
    `Report ID: ${report.metadata.reportId}`,
    `${report.kind === 'bug' ? 'Bug' : 'Feature request'}: ${report.title}`,
    '',
    report.body,
    ...(report.metadata.repro ? ['', 'Steps to reproduce:', report.metadata.repro] : []),
    '',
    `App: ${APP_NAME} ${report.appVersion}`,
    `OS: ${report.platform}`,
    `Screen: ${report.metadata.screen}`,
  ].join('\n');
}
