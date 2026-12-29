import { APP_NAME, BODY_LIMIT, buildReport, clip, platformOf, TITLE_LIMIT, uuidv7, type Report } from './report';

// A crash (Platform-Standards/process/feedback.md → Crash reports): the failure that replaced the
// page. Its report is the failure's type and the calls, and nothing else: an error's message can
// hold a hostname, an address or an answer from Cloudflare, so it is left out, and so is every
// URL, which would name the operator's own domain on a public board.

export const FRAME_LIMIT = 60;
const NAME_LIMIT = 120;

export interface Crash {
  id: string;
  at: Date;
  appVersion: string;
  platform: string;
  reason: string;
  /** Innermost first: `HomePage (index-3f2a.js:12:345)`. */
  frames: string[];
}

export function crashFrom(error: unknown, run: { appVersion: string; userAgent: string; origin: string; now: number }): Crash {
  return {
    id: uuidv7(run.now),
    at: new Date(run.now),
    appVersion: run.appVersion,
    platform: platformOf(run.userAgent),
    reason: reasonOf(error),
    frames: error instanceof Error ? framesOf(error, run.origin) : [],
  };
}

/** The error's type. A name can be set to anything, so only an identifier counts. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return 'A thrown value that is not an error';
  return /^[A-Za-z_$][\w$]{0,60}$/.test(error.name) ? error.name : 'Error';
}

// Chrome and Edge: "    at name (https://host/assets/x.js:1:2)", or without a name.
const CHROMIUM = /^\s*at (?:(.*?) \()?(\S+?):(\d+):(\d+)\)?$/;
// Firefox and Safari: "name@https://host/assets/x.js:1:2".
const GECKO = /^\s*(.*?)@(\S+?):(\d+):(\d+)$/;
const FUNCTION_NAME = /^[\w$.<>*/#[\] ]+$/;

function framesOf(error: Error, origin: string): string[] {
  let stack = typeof error.stack === 'string' ? error.stack : '';
  // Chrome starts with "TypeError: " and the message, whose own lines could look like calls.
  const header = /^[\w$.]+: /.exec(stack)?.[0].length ?? 0;
  if (error.message && stack.startsWith(error.message, header)) stack = stack.slice(header + error.message.length);

  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    const found = CHROMIUM.exec(line) ?? GECKO.exec(line);
    const file = found ? fileOf(found[2] ?? '', origin) : null;
    if (!found || !file) continue;
    const name = found[1] && FUNCTION_NAME.test(found[1]) ? found[1].trim().slice(0, NAME_LIMIT) : 'anonymous';
    frames.push(`${name} (${file}:${found[3]}:${found[4]})`);
    if (frames.length === FRAME_LIMIT) break;
  }
  return frames;
}

/** The file's own name without its address; null when it isn't StageZero's (a browser extension's calls are another program's). */
function fileOf(url: string, origin: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== origin) return null;
    const name = parsed.pathname.split('/').at(-1) ?? '';
    // A script in the page itself has the page's address, which can end in an id.
    return /^[\w.-]+\.(?:m?js|tsx?|jsx)$/.test(name) ? name.slice(0, NAME_LIMIT) : 'page';
  } catch {
    return null;
  }
}

/** The report as it would be sent: a bug, with what the person was doing as its steps. */
export function crashReport(crash: Crash, note: string): Report {
  const place = crash.frames[0]?.split(' (')[0];
  const body = [
    `A page of ${APP_NAME} stopped working.`,
    '',
    `Reason: ${crash.reason}`,
    `When: ${crash.at.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    ...(crash.frames.length ? crash.frames : ['No calls were recorded.']),
  ].join('\n');
  return buildReport({
    type: 'bug',
    title: clip(`Crash: ${crash.reason}${place ? ` in ${place}` : ''}`, TITLE_LIMIT),
    body: clip(body, BODY_LIMIT),
    repro: note,
    importance: 0,
    contactOk: false,
  }, { reportId: crash.id, appVersion: crash.appVersion, platform: crash.platform, screen: 'other' });
}
