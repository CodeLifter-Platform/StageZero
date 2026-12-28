import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { SIDEBAR_KEY, THEME_KEY } from '../app/preferences';
import { owner, renderApp, sessionInfo } from '../test/render';
import { server } from '../test/server';
import { OUTBOX_KEY } from './outbox';

const MESSAGE = 'no record for home.example.test';
const breakage = vi.hoisted(() => ({ on: false }));
vi.mock('../pages/HomePage', () => ({
  HomePage: () => {
    if (breakage.on) throw new TypeError('no record for home.example.test');
    return <h1>home</h1>;
  },
}));

let posted: Record<string, unknown>[];
const answer = (respond: () => Response) => server.use(http.post('/api/feedback', async ({ request }) => {
  posted.push(await request.json() as Record<string, unknown>);
  return respond();
}));
const known = (respond: () => Response) => server.use(http.get('/api/feedback/known-issues', respond));

beforeEach(() => {
  breakage.on = false;
  posted = [];
  server.use(
    http.get('/api/auth/session', () => HttpResponse.json(sessionInfo({ user: owner }))),
    http.get('/api/ip/current', () => HttpResponse.json({ ipAddress: null, lastChecked: null })),
  );
  known(() => HttpResponse.json({ items: [], boardUrl: 'https://feedback.test/stagezero' }));
  answer(() => HttpResponse.json({ id: '42', url: 'https://feedback.test/stagezero' }, { status: 201 }));
});

const openPanel = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /^Help & Feedback/ }));
  return screen.findByRole('dialog', { name: 'Help & Feedback' });
};

const waiting = {
  report: { kind: 'bug', title: 'from last time', body: 'b', appVersion: '1', platform: 'Web', metadata: { reportId: '0193b6f2-7c1e-7a4d-9e21-5f0c3d8a1b44', client: 'web', screen: 'home', importance: 0 } },
  queuedAt: '2026-12-01T00:00:00.000Z', attempts: 1, nextAttempt: '2099-01-01T00:00:00.000Z',
};

describe('the crash screen', () => {
  const crash = async () => {
    breakage.on = true;
    vi.spyOn(console, 'error').mockImplementation(() => {}); // React logs what it caught
    render(<MemoryRouter><App /></MemoryRouter>);
    return screen.findByRole('alert');
  };

  it('replaces the page, shows the whole report, and sends it only on Send report', async () => {
    expect(await crash()).toHaveTextContent('This page stopped working');
    const shown = screen.getByLabelText('Crash report');
    expect(shown).toHaveTextContent('Crash: TypeError');
    expect(document.body.textContent).not.toContain(MESSAGE);
    expect(screen.getByText(/public board at codelifter\.net/)).toBeInTheDocument();
    expect(posted).toHaveLength(0);

    await userEvent.type(screen.getByLabelText(/What were you doing/), 'Opening Home');
    expect(shown).toHaveTextContent('Opening Home');
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));

    expect(await screen.findByText('Crash report sent. Thank you.')).toBeInTheDocument();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: 'bug', metadata: { client: 'web', screen: 'other', repro: 'Opening Home' } });
    expect(JSON.stringify(posted[0])).not.toContain('example.test');
    expect(screen.queryByRole('button', { name: 'Send report' })).not.toBeInTheDocument();
  });

  it("sends nothing after Don't send", async () => {
    await crash();
    await userEvent.click(screen.getByRole('button', { name: "Don't send" }));
    expect(screen.getByText('Nothing was sent.')).toBeInTheDocument();
    expect(posted).toHaveLength(0);
    expect(localStorage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it('keeps the report when it cannot be sent yet', async () => {
    answer(() => HttpResponse.json({ reason: 'unavailable' }, { status: 503 }));
    await crash();
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/Crash report saved/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '')).toHaveLength(1);
  });

  it('stays up to be copied when the report is refused', async () => {
    answer(() => HttpResponse.json({ reason: 'unauthorized' }, { status: 502 }));
    const user = userEvent.setup();
    await crash();
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/This build can't send reports/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy report' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toContain('Crash: TypeError');
  });
});

describe('Help & Feedback', () => {
  it('lists the open bugs with their status, votes and the board', async () => {
    known(() => HttpResponse.json({
      boardUrl: 'https://feedback.test/stagezero',
      items: [{ id: '7', title: 'Chip stalls', status: 'In progress', votes: 12, url: 'https://feedback.test/stagezero' }],
    }));
    renderApp('/');
    const panel = await openPanel();
    expect(await within(panel).findByText('Chip stalls')).toBeInTheDocument();
    expect(within(panel).getByText('In progress')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /See all of them/ })).toHaveAttribute('href', 'https://feedback.test/stagezero');
  });

  it('says it could not check, never "no known issues", when the read failed', async () => {
    known(() => HttpResponse.json({ reason: 'unavailable' }, { status: 502 }));
    renderApp('/');
    const panel = await openPanel();
    expect(await within(panel).findByText("Couldn't check for known issues.")).toBeInTheDocument();
    expect(within(panel).queryByText(/No known issues/)).not.toBeInTheDocument();

    known(() => HttpResponse.json({ items: [], boardUrl: null }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Retry' }));
    expect(await within(panel).findByText('No known issues on our end.')).toBeInTheDocument();
  });

  it('sends what the form shows, from the page it was opened on', async () => {
    renderApp('/');
    await openPanel();
    await userEvent.click(screen.getByRole('button', { name: 'Report an issue' }));
    await userEvent.click(await screen.findByRole('button', { name: /Something is broken/ }));
    await userEvent.type(screen.getByLabelText(/Summary/), 'Chip stalls');
    await userEvent.type(screen.getByLabelText(/Details/), 'It never updates.');
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(await screen.findByRole('heading', { name: 'Sent' })).toBeInTheDocument();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: 'bug', title: 'Chip stalls', metadata: { client: 'web', screen: 'home' } });
    expect(JSON.stringify(posted[0])).not.toContain(owner.email);
    // The id to quote on the thank-you is the one that was sent.
    expect(screen.getByText((posted[0]?.metadata as { reportId: string }).reportId)).toBeInTheDocument();
  });

  it('sends what an earlier visit left waiting once someone is signed in', async () => {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([waiting]));
    renderApp('/');
    await waitFor(() => expect(posted).toEqual([waiting.report]));
    await waitFor(() => expect(localStorage.getItem(OUTBOX_KEY)).toBe('[]'));
  });

  it('posts nothing while signed out', async () => {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([waiting]));
    server.use(http.get('/api/auth/session', () => HttpResponse.json(sessionInfo())));
    renderApp('/login');
    await screen.findByRole('button', { name: /sign in/i });
    expect(screen.queryByRole('button', { name: /Help & Feedback/ })).not.toBeInTheDocument();
    expect(posted).toHaveLength(0);
  });

  it('offers a report that cannot be sent for copying, on Settings', async () => {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([waiting]));
    answer(() => HttpResponse.json({ reason: 'unauthorized' }, { status: 502 }));
    server.use(http.get('/api/settings/cloudflare', () => HttpResponse.json({ title: 'x' }, { status: 409 })));
    renderApp('/settings?section=help');
    expect(await screen.findByText(/1 report is waiting to send\. One has waited over a week/)).toBeInTheDocument();
    expect(screen.getByLabelText('Waiting reports')).toHaveTextContent('from last time');
  });

  it('resets the theme and the sidebar after asking, and leaves waiting reports alone', async () => {
    answer(() => HttpResponse.json({ reason: 'unavailable' }, { status: 503 }));
    localStorage.setItem(THEME_KEY, 'light');
    localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([waiting]));
    renderApp('/');
    const panel = await openPanel();
    await userEvent.click(within(panel).getByText('Reset options'));
    await userEvent.click(within(panel).getAllByRole('button', { name: 'Reset' })[0] as HTMLElement);
    expect(localStorage.getItem(THEME_KEY)).toBe('light');

    await userEvent.click(within(within(panel).getByRole('alertdialog')).getByRole('button', { name: 'Reset' }));

    await waitFor(() => expect(localStorage.getItem(THEME_KEY)).toBeNull());
    expect(localStorage.getItem(SIDEBAR_KEY)).toBeNull();
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '')).toHaveLength(1);
  });
});
