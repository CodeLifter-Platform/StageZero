import { describe, expect, it } from 'vitest';
import { crashFrom, crashReport, FRAME_LIMIT } from './crash';
import { buildReport, clip, platformOf, reportText, screenOf, uuidv7, type Draft } from './report';

const diagnostics = { reportId: '0193b6f2-7c1e-7a4d-9e21-5f0c3d8a1b44', appVersion: '1.2.3', platform: 'Web · macOS · Chrome 143', screen: 'dns' as const };
const draft = (patch: Partial<Draft> = {}): Draft => ({ type: 'bug', title: 'A title', body: 'A body', importance: 3, contactOk: false, ...patch });

describe('a report', () => {
  it('has exactly the fields of the contract', () => {
    expect(buildReport(draft({ title: ' A title ', repro: ' Click ', email: 'me@example.com' }), diagnostics)).toEqual({
      kind: 'bug', title: 'A title', body: 'A body', appVersion: '1.2.3', platform: 'Web · macOS · Chrome 143',
      metadata: { reportId: diagnostics.reportId, client: 'web', screen: 'dns', importance: 3, repro: 'Click' },
    });
  });

  it('carries an address only when contact is allowed and it is one', () => {
    expect(buildReport(draft({ contactOk: true, email: ' me@example.com ' }), diagnostics).reporterEmail).toBe('me@example.com');
    expect(buildReport(draft({ contactOk: true, email: 'me at home' }), diagnostics)).not.toHaveProperty('reporterEmail');
  });

  it('gives a feature request no steps', () => {
    expect(buildReport(draft({ type: 'feature', repro: 'x' }), diagnostics).metadata).not.toHaveProperty('repro');
  });

  it.each(['a', '"\n', '😀', '\u0001'])('shortens the steps, and only them, to fit the metadata limit (%j)', (unit) => {
    const { metadata } = buildReport(draft({ repro: `x${unit.repeat(9000)}` }), diagnostics);

    expect(JSON.stringify(metadata).length).toBeLessThanOrEqual(4000);
    expect(metadata.repro).toMatch(/…$/);
    expect(metadata.repro).not.toMatch(/[\uD800-\uDBFF]…$/);
    expect(metadata.reportId).toBe(diagnostics.reportId);
  });

  it('clips the title at a whole character', () => {
    expect(clip(`${'a'.repeat(199)}😀`, 200)).toBe('a'.repeat(199));
    expect(buildReport(draft({ title: 'a'.repeat(300), body: 'b'.repeat(9000) }), diagnostics)).toMatchObject({ title: 'a'.repeat(200), body: 'b'.repeat(8000) });
  });

  it('copies as the lines of the standard, without the address', () => {
    const report = buildReport(draft({ repro: 'Click', contactOk: true, email: 'me@example.com' }), diagnostics);
    expect(reportText(report)).toBe([
      `Report ID: ${diagnostics.reportId}`, 'Bug: A title', '', 'A body', '', 'Steps to reproduce:', 'Click', '',
      'App: StageZero 1.2.3', 'OS: Web · macOS · Chrome 143', 'Screen: dns',
    ].join('\n'));
  });

  it('names a page without the ids in its address', () => {
    expect(['/', '/tunnel-routes/edit/31', '/dns-config', '/login', '/constructor', '/home.example.com'].map(screenOf))
      .toEqual(['home', 'tunnel-routes', 'dns', 'sign-in', 'other', 'other']);
  });

  it('mints a v7 id that starts with the time', () => {
    const id = uuidv7(Date.UTC(2026, 11, 28));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(parseInt(id.replace('-', '').slice(0, 12), 16)).toBe(Date.UTC(2026, 11, 28));
  });

  it('reads the browser and system from the user agent', () => {
    expect(platformOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0')).toBe('Web · Windows · Edge 143');
    expect(platformOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/19.1 Safari/605.1.15')).toBe('Web · macOS · Safari 19');
    expect(platformOf('curl')).toBe('Web · Unknown OS · Unknown browser');
  });
});

describe('a crash', () => {
  const origin = 'https://dns.example.test';
  const run = { appVersion: '1.2.3', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/143.0.0.0 Safari/537.36', origin, now: Date.UTC(2026, 11, 28, 9, 30, 15) };
  const failure = (name: string, message: string, stack: string) => Object.assign(new Error(message), { name, stack });

  it('keeps the type, the calls and the file names, and nothing a message or an address said', () => {
    const secret = `no record for home.example.test in /home/someone/zones.txt\n    at someone (${origin}/assets/secret.js:1:2)`;
    const crash = crashFrom(failure('TypeError', secret, `TypeError: ${secret}
    at DnsConfigPage (${origin}/assets/index-3f2a.js:12:345)
    at Object.foo [as bar] (${origin}/assets/index-3f2a.js?v=7:3:4)
    at ${origin}/assets/index-3f2a.js:5:6
    at async load (${origin}/tunnel-routes/edit/secret-id:7:8)
    at Array.map (<anonymous>)
    at hook (chrome-extension://abcdefgh/content.js:1:1)`), run);

    expect(crash.reason).toBe('TypeError');
    expect(crash.frames).toEqual([
      'DnsConfigPage (index-3f2a.js:12:345)', 'Object.foo [as bar] (index-3f2a.js:3:4)', 'anonymous (index-3f2a.js:5:6)', 'async load (page:7:8)',
    ]);
    const everything = JSON.stringify(crashReport(crash, '')) + reportText(crashReport(crash, ''));
    expect(everything).not.toMatch(/example\.test|https?:|someone|secret|zones|extension/i);
  });

  it('reads the calls Firefox and Safari write', () => {
    const crash = crashFrom(failure('RangeError', 'x', `save/<@${origin}/assets/a.js:1:2\nmap@[native code]\n@${origin}/assets/a.js:3:4`), run);
    expect(crash.frames).toEqual(['save/< (a.js:1:2)', 'anonymous (a.js:3:4)']);
  });

  it('never takes a name that is not an identifier, or the text of a thrown value', () => {
    expect(crashFrom(failure('Failed for home.example.test', '', ''), run).reason).toBe('Error');
    const thrown = crashReport(crashFrom('secret text', run), '');
    expect(thrown.title).toBe('Crash: A thrown value that is not an error');
    expect(JSON.stringify(thrown)).not.toContain('secret');
  });

  it('is an ordinary bug report within the limits', () => {
    const long = 'f'.repeat(300);
    const crash = crashFrom(failure('Error', '', Array.from({ length: 200 }, () => `    at ${long} (${origin}/assets/${long}.js:1:2)`).join('\n')), run);
    const report = crashReport(crash, 'Opening DNS');

    expect(crash.frames).toHaveLength(FRAME_LIMIT);
    expect(report.title.length).toBeLessThanOrEqual(200);
    expect(report.body.length).toBeLessThanOrEqual(8000);
    expect(report.body).toMatch(/^A page of StageZero stopped working\.\n\nReason: Error\nWhen: 2026-12-28 09:30 UTC\n\n/);
    expect(report.metadata).toEqual({ reportId: crash.id, client: 'web', screen: 'other', importance: 0, repro: 'Opening DNS' });
  });
});
