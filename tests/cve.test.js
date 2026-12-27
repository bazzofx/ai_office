import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CveService } from '../server/cve/CveService.js';
import { cveTools } from '../server/cve/cveTools.js';
import { officeMcpServers, officeToolsFor } from '../server/officeTools.js';
import { loadAgents } from '../server/agents/registry.js';
import { summarizeTool, createClaudeTranslator } from '../server/runtimes/claudeEvents.js';
import { CVE_SOURCES, defaultCveSettings, validateCveSettings } from '../shared/cveSettings.js';
import { relativeTime } from '../src/ui/dom.js';
import { root } from './helpers.js';

const python = process.env.HQ_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const silent = { warn() {}, error() {} };
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hq-cve-')); });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

const found = (id, extra = {}) => ({
  id, title: `Bug ${id}`, description: 'x', cvss: 9.1, vector: null, exploited: false, publicExploit: false, epss: 0.2,
  topics: ['Node.js'], products: [], rank: 50, published: '2026-12-20T00:00:00Z', exploitedSince: null,
  sources: [{ id: 'nvd', name: 'NVD', url: `https://nvd.nist.gov/vuln/detail/${id}` }], ...extra,
});
const result = (findings, extra = {}) => ({ query: null, findings, belowLimit: [], withoutScore: 0, sources: [{ id: 'nvd', name: 'NVD', ok: true, count: 1, error: null }], ...extra });
const service = (o = {}) => new CveService({ dir, log: silent, scanner: async () => result([found('CVE-2026-1000')]), ...o });

describe('CVE settings', () => {
  it('accepts its own defaults and fills in missing fields', () => {
    expect(validateCveSettings(defaultCveSettings())).toEqual({ settings: defaultCveSettings(), errors: [] });
    expect(validateCveSettings({ minCvss: 9 }).settings).toMatchObject({ minCvss: 9, intervalMinutes: 60 });
  });

  it('rejects bad values with a reason', () => {
    const bad = (s) => validateCveSettings(s).errors.join('\n');
    expect(bad({ minCvss: 11 })).toMatch(/lowest CVSS/);
    expect(bad({ minCvss: null })).toMatch(/lowest CVSS/);
    expect(bad({ intervalMinutes: 1 })).toMatch(/intervalMinutes/);
    expect(bad({ customFeeds: [{ url: 'http://x.com/feed' }] })).toMatch(/https/);
    expect(bad({ customFeeds: [{ url: 'file:///etc/passwd' }] })).toMatch(/https/);
    expect(bad({ topics: [{ name: 'X', keywords: [] }] })).toMatch(/keyword/);
    expect(bad({ sources: Object.fromEntries(CVE_SOURCES.map((s) => [s.id, s.id === 'epss'])) })).toMatch(/at least one source/);
  });

  it('offers exactly the sources the Python scanner has', () => {
    const r = spawnSync(python, ['-B', join(root, 'server/cve/scanner.py'), '--sources'], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout).sort()).toEqual(CVE_SOURCES.map((s) => s.id).sort());
  });
});

describe('scanner.py', () => {
  it('passes its own tests', () => {
    const r = spawnSync(python, ['-B', join(root, 'tests/scanner_test.py')], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  });
});

describe('CveService', () => {
  it('adds findings once and keeps the decision when they are found again', async () => {
    const s = service();
    expect((await s.scan()).added).toEqual(['CVE-2026-1000']);
    expect(s.mark('CVE-2026-1000', 'dismissed')).toEqual({ ok: true });
    expect((await s.scan()).added).toEqual([]);
    expect(s.board()[0].status).toBe('dismissed');
    // and after a restart
    expect(service().board()[0]).toMatchObject({ id: 'CVE-2026-1000', status: 'dismissed' });
  });

  it('refuses unknown CVEs and statuses, malformed ids and non-https links', async () => {
    const s = service({ scanner: async () => result([
      found('CVE-2026-1000', { sources: [{ id: 'x', name: 'X', url: 'javascript:alert(1)' }] }), found('<img>')]) });
    await s.scan();
    expect(s.board()).toHaveLength(1);
    expect(s.board()[0].sources).toEqual([]);
    expect(s.mark('CVE-2026-9999', 'triage').ok).toBe(false);
    expect(s.mark('CVE-2026-1000', 'gone').ok).toBe(false);
  });

  it('saves valid settings, passes them to the scanner, and refuses invalid ones', async () => {
    const seen = [];
    const s = service({ scanner: async (r) => { seen.push(r); return result([]); } });
    expect(s.saveSettings({ ...defaultCveSettings(), minCvss: 8.5 }).ok).toBe(true);
    expect(s.saveSettings({ minCvss: 'high' }).ok).toBe(false);
    await s.scan('  Node.js ');
    expect(seen[0]).toMatchObject({ query: 'Node.js', settings: { minCvss: 8.5 } });
    expect(service().settings.minCvss).toBe(8.5);
  });

  it('runs one scan at a time', async () => {
    let active = 0, most = 0;
    const s = service({ scanner: async () => { most = Math.max(most, ++active); await new Promise((r) => setTimeout(r, 5)); active--; return result([]); } });
    const first = s.scan();
    const second = s.scan('nginx');
    await Promise.resolve();
    expect(s.request('php')).toMatchObject({ ok: false });
    await Promise.all([first, second]);
    expect(most).toBe(1);
  });

  it('reports a failed scan and keeps the board', async () => {
    let fail = false;
    const events = [];
    const s = service({ onScan: (type, d) => events.push([type, d.level]), scanner: async () => { if (fail) throw new Error('no python'); return result([found('CVE-2026-1000')]); } });
    await s.check();
    fail = true;
    await expect(s.check()).rejects.toThrow('no python');
    expect(s.board()).toHaveLength(1);
    expect(s.snapshot().scan).toMatchObject({ running: false, last: { error: 'no python' } });
    expect(events.at(-1)).toEqual(['agent.idle', 'error']);
  });

  it('treats "no source answered" as a failure', async () => {
    const s = service({ scanner: async () => result([], { sources: [{ id: 'nvd', name: 'NVD', ok: false, count: 0, error: 'x' }] }) });
    await expect(s.scan()).rejects.toThrow(/no CVE source/);
  });

  it('checks on schedule, follows a new frequency, and stops when turned off', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-27T12:00:00Z') });
    let scans = 0;
    const s = service({ scanner: async () => { scans++; return result([]); } });
    s.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(scans).toBe(1);
    await vi.advanceTimersByTimeAsync(60 * 60000);
    expect(scans).toBe(2);
    s.saveSettings({ ...defaultCveSettings(), intervalMinutes: 15 });
    await vi.advanceTimersByTimeAsync(15 * 60000);
    expect(scans).toBe(3);
    s.saveSettings({ ...defaultCveSettings(), enabled: false });
    await vi.advanceTimersByTimeAsync(24 * 3600000);
    expect(scans).toBe(3);
    expect(s.snapshot().scan.nextAt).toBeNull();
    s.stop();
  });

  it('a check for one topic does not postpone the full one', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-27T12:00:00Z') });
    const queries = [];
    const s = service({ scanner: async ({ query }) => { queries.push(query); return result([]); } });
    s.start();
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(50 * 60000);
    await s.scan('nginx');
    await vi.advanceTimersByTimeAsync(11 * 60000);
    expect(queries).toEqual([null, 'nginx', null]);
    s.stop();
  });

  it('forgets stale new items but keeps triaged ones', async () => {
    let t = Date.parse('2026-10-01T00:00:00Z');
    let list = [found('CVE-2026-1000'), found('CVE-2026-1001')];
    const s = service({ now: () => t, scanner: async () => result(list) });
    await s.scan();
    s.mark('CVE-2026-1001', 'triage');
    t += 40 * 86400000;
    list = [];
    await s.scan();
    expect(s.board().map((i) => i.id)).toEqual(['CVE-2026-1001']);
  });

  it('sets a damaged board file aside instead of overwriting it', () => {
    writeFileSync(join(dir, 'cve-board.json'), '{ nope');
    expect(service().board()).toEqual([]);
    const kept = readdirSync(dir).find((f) => f.includes('damaged'));
    expect(readFileSync(join(dir, kept), 'utf8')).toBe('{ nope');
    expect(existsSync(join(dir, 'cve-board.json'))).toBe(false);
  });
});

describe('Bulma', () => {
  const agent = (id) => loadAgents().agents.find((a) => a.id === id);

  it('gets the CVE tools and no shell or file writing; Goku gets no office tools', () => {
    const tools = cveTools(service());
    expect(officeToolsFor(agent('bulma'), tools).map((t) => t.name)).toEqual(['check_cves', 'read_cve_board']);
    expect(agent('bulma').tools.deny).toEqual(expect.arrayContaining(['Bash', 'Write', 'Edit']));
    const sdk = { tool: (name, _d, _s, handler) => ({ name, handler }), createSdkMcpServer: (o) => o };
    expect(officeMcpServers(sdk, agent('goku'), tools)).toBeUndefined();
    expect(officeMcpServers(sdk, agent('bulma'), tools).office.tools).toHaveLength(2);
  });

  it('check_cves updates the board and reports what is new', async () => {
    const s = service();
    const [check, read] = cveTools(s);
    const out = await check.run({ topic: 'Node.js' });
    expect(out).toMatchObject({ new_on_board: ['CVE-2026-1000'], findings: [{ id: 'CVE-2026-1000', status: 'new', links: [expect.stringContaining('nvd.nist.gov')] }] });
    s.mark('CVE-2026-1000', 'dismissed');
    expect((await read.run({})).total).toBe(0);
    expect((await read.run({ status: 'dismissed' })).total).toBe(1);
  });

  it('shows office tools by their plain name', () => {
    const [[, started]] = createClaudeTranslator()({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'mcp__office__check_cves', input: { topic: 'nginx' } }] } });
    expect(started).toMatchObject({ tool: 'check_cves', summary: 'nginx' });
    expect(summarizeTool('mcp__office__check_cves', {})).toBe('');
  });
});

it('relativeTime reads naturally both ways', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  expect(relativeTime('2026-12-27T11:48:00Z', now)).toBe('12 min ago');
  expect(relativeTime('2026-12-27T15:00:00Z', now)).toBe('in 3 h');
  expect(relativeTime(null, now)).toBe('unknown');
});
