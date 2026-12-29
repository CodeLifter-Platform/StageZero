import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../test/server';
import { addToOutbox, backoffMs, isStale, loadOutbox, OUTBOX_KEY, STALE_AFTER_MS } from './outbox';
import { buildReport, uuidv7, type Report } from './report';
import { flushOutbox, submitReport } from './sending';

const NOW = Date.UTC(2026, 11, 28, 12);
const report = (title = 'Chip stalls'): Report => buildReport(
  { type: 'bug', title, body: 'It never stops.', repro: 'Open it', importance: 3, contactOk: false },
  { reportId: uuidv7(), appVersion: '1.4.0', platform: 'Web · macOS · Chrome 143', screen: 'home' },
);

/** What StageZero's API answers (StageZero/Api/FeedbackEndpoints.cs). */
const refused = (status: number, reason: string, headers = {}) => () => HttpResponse.json({ title: 'x', reason }, { status, headers });
const sent = () => HttpResponse.json({ id: '42', url: 'https://feedback.test/stagezero' }, { status: 201 });
const unavailable = refused(503, 'unavailable');
const offline = () => HttpResponse.error();

let posted: Report[];
const answer = (respond: (report: Report) => Response) => server.use(http.post('/api/feedback', async ({ request }) => {
  const body = await request.json() as Report;
  posted.push(body);
  return respond(body);
}));

beforeEach(() => { posted = []; vi.spyOn(Date, 'now').mockReturnValue(NOW); });
afterEach(() => vi.restoreAllMocks());

describe('sending a report', () => {
  it('posts it as built and gives back the item it became', async () => {
    answer(sent);
    const mine = report();
    expect(await submitReport(mine)).toEqual({ id: '42', url: 'https://feedback.test/stagezero' });
    expect(posted).toEqual([mine]);
    expect(loadOutbox()).toEqual([]);
  });

  it.each([
    ['the site is down', unavailable],
    ['a proxy answers with a page', () => new HttpResponse('<html>', { status: 502 })],
    ['there is no network', offline],
    ['the session ended', () => new HttpResponse(null, { status: 401 })],
  ])('keeps it when %s', async (_why, respond) => {
    answer(respond);
    const mine = report();
    expect(await submitReport(mine)).toEqual({ queued: true });
    expect(loadOutbox()).toEqual([{ report: mine, queuedAt: new Date(NOW).toISOString(), attempts: 1, nextAttempt: new Date(NOW + 60_000).toISOString() }]);
  });

  it('waits as long as the site asked', async () => {
    answer(refused(503, 'unavailable', { 'Retry-After': '120' }));
    await submitReport(report());
    expect(loadOutbox()[0]?.nextAttempt).toBe(new Date(NOW + 120_000).toISOString());
  });

  it.each([['unauthorized', 502], ['closed', 502], ['invalid', 400]])('is refused as %s without being queued', async (reason, status) => {
    answer(refused(status, reason));
    await expect(submitReport(report())).rejects.toEqual({ reason });
    expect(loadOutbox()).toEqual([]);
  });
});

describe('the outbox', () => {
  it('sends what is waiting, oldest first, and then is empty', async () => {
    const [first, second] = [report('first'), report('second')];
    addToOutbox(first, NOW);
    addToOutbox(second, NOW);
    addToOutbox(second, NOW);
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '')).toHaveLength(2);
    answer(sent);

    // Two passes at once (launch and the panel opening) post each report once.
    await Promise.all([flushOutbox(true), flushOutbox(true)]);
    expect(posted).toEqual([first, second]);
    expect(loadOutbox()).toEqual([]);
  });

  it('leaves alone what is not due unless forced, and backs off after a failure', async () => {
    answer(unavailable);
    addToOutbox(report(), NOW);
    await flushOutbox(false);
    expect(posted).toHaveLength(0);
    const [entry] = await flushOutbox(true);
    expect(entry).toMatchObject({ attempts: 2, nextAttempt: new Date(NOW + 120_000).toISOString() });
    expect(backoffMs(40)).toBe(6 * 60 * 60 * 1000);
  });

  it.each([
    ['unauthorized', refused(502, 'unauthorized')],
    ['closed', refused(502, 'closed')],
    ['rate limited', refused(503, 'unavailable', { 'Retry-After': '60' })],
  ])('keeps everything and stops the pass when %s', async (_why, respond) => {
    answer(respond);
    addToOutbox(report('first'), NOW);
    addToOutbox(report('second'), NOW);
    expect(await flushOutbox(true)).toHaveLength(2);
    expect(posted).toHaveLength(1);
  });

  it('keeps a report the site will not take and sends the ones behind it', async () => {
    answer((r) => (r.title === 'bad' ? refused(400, 'invalid')() : sent()));
    addToOutbox(report('bad'), NOW);
    addToOutbox(report('good'), NOW);
    expect((await flushOutbox(true)).map((e) => e.report.title)).toEqual(['bad']);
  });

  it('never drops a report for being old', async () => {
    answer(unavailable);
    addToOutbox(report(), NOW - STALE_AFTER_MS - 1);
    const [entry] = await flushOutbox(true);
    expect(entry && isStale(entry, NOW)).toBe(true);
  });

  it('sets aside what it cannot read before writing over it, and keeps the rest', () => {
    addToOutbox(report('kept'), NOW);
    const damaged = JSON.stringify([...JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? ''), { half: 'an entry' }]);
    localStorage.setItem(OUTBOX_KEY, damaged);

    addToOutbox(report('new'), NOW);

    expect(loadOutbox().map((e) => e.report.title)).toEqual(['kept', 'new']);
    expect(localStorage.getItem(`${OUTBOX_KEY}.unreadable-20261228120000`)).toBe(damaged);
  });
});
