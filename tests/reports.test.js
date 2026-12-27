import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { ReportQueue } from '../server/reports/ReportQueue.js';
import { reportTools } from '../server/reports/reportTools.js';
import { prose, renderReport } from '../server/reports/renderReport.js';
import { officeToolsFor } from '../server/officeTools.js';
import { AgentHub } from '../server/AgentHub.js';
import { buildClaudeOptions } from '../server/runtimes/ClaudeRuntime.js';
import { MockRuntime } from '../server/runtimes/MockRuntime.js';
import { loadAgents } from '../server/agents/registry.js';
import { severityCounts } from '../src/ui/ReportQueue.js';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hq-reports-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const silent = { warn() {}, error() {} };
const elliot = { id: 'elliot', name: 'Elliot', role: 'Pen Tester' };
const laboon = { name: 'Laboon', role: 'Report Writer' };
const fact = (title, severity, extra = {}) => ({ title, severity, status: 'confirmed', affected: '/x', evidence: 'HTTP 200', ...extra });
const request = (extra = {}) => ({
  title: 'Test of shop.example.com', kind: 'pentest', target: 'https://shop.example.com', summary: 'Two issues.',
  findings: [fact('No rate limit', 'low'), fact('Order IDOR', 'high')], ...extra,
});
const words = (...refs) => refs.map((ref) => ({ ref, title: `Title ${ref}`, description: 'd', impact: 'i', recommendation: 'r' }));
const draft = (extra = {}) => ({ title: 'Shop test', executive_summary: 'Fix F1 first.', findings: words('F1', 'F2'), next_steps: ['Fix it'], ...extra });

function setup({ reply = { ok: true } } = {}) {
  const tasks = [];
  const state = { busy: false, reply };
  const make = () => new ReportQueue({ dir, log: silent, writerBusy: () => state.busy, startWriter: (t) => { tasks.push(t); return state.reply; } });
  const queue = make();
  queue.start();
  return { queue, tasks, state, make, status: (id) => queue.get(id).status };
}

describe('ReportQueue', () => {
  it('hands requests to the writer one at a time, oldest first', () => {
    const { queue, tasks, status } = setup();
    expect([queue.add(request(), elliot), queue.add(request(), elliot)]).toEqual(['R-0001', 'R-0002']);
    expect(tasks).toEqual([expect.stringContaining('R-0001')]);
    expect([status('R-0001'), status('R-0002')]).toEqual(['writing', 'queued']);
    queue.save('R-0001', draft(), laboon);
    queue.writerFinished();
    expect([status('R-0001'), status('R-0002')]).toEqual(['done', 'writing']);
    expect(tasks[1]).toContain('R-0002');
  });

  it('waits while the writer is busy with something else', () => {
    const { queue, tasks, state } = setup();
    state.busy = true;
    queue.add(request(), elliot);
    expect(tasks).toEqual([]);
    state.busy = false;
    queue.writerFinished();
    expect(tasks).toHaveLength(1);
  });

  it('marks a run without a saved report as failed, and retries only when asked', () => {
    const { queue, tasks } = setup();
    queue.add(request(), elliot);
    queue.writerFinished('Stopped: reached the budget limit');
    expect(queue.snapshot().items[0]).toMatchObject({ status: 'failed', error: 'Stopped: reached the budget limit', hasReport: false });
    expect(tasks).toHaveLength(1);
    expect(queue.act('R-0001', 'write')).toEqual({ ok: true });
    expect(tasks).toHaveLength(2);
  });

  it('keeps a request waiting, with the reason, when the writer cannot start', () => {
    const { queue, state, status } = setup({ reply: { ok: false, error: 'not signed in' } });
    queue.add(request(), elliot);
    expect(status('R-0001')).toBe('queued');
    expect(queue.snapshot().blocked).toBe('not signed in');
    state.reply = { ok: true };
    queue.pump();
    expect(status('R-0001')).toBe('writing');
    expect(queue.snapshot().blocked).toBeNull();
    queue.stop();
  });

  it('survives a restart: an interrupted report goes back in line, finished ones stay', () => {
    const { queue, make } = setup();
    queue.add(request(), elliot);
    queue.save('R-0001', draft(), laboon);
    queue.writerFinished();
    queue.add(request(), elliot);
    const again = make();
    expect([again.get('R-0001').status, again.get('R-0002').status]).toEqual(['done', 'queued']);
    expect(again.file('R-0001').name).toBe('R-0001-test-of-shop-example-com.html');
    expect(again.add(request(), elliot)).toBe('R-0003');
  });

  it('puts the current report back in line when the server stops', () => {
    const { queue, status } = setup();
    queue.add(request(), elliot);
    queue.stop();
    queue.writerFinished('Stopped.');
    expect(status('R-0001')).toBe('queued');
  });

  it('refuses a report that drops, adds or repeats a finding', () => {
    const { queue, status } = setup();
    queue.add(request(), elliot);
    const save = (...refs) => () => queue.save('R-0001', draft({ findings: words(...refs) }), laboon);
    expect(save('F1')).toThrow(/F2 is missing/);
    expect(save('F1', 'F2', 'F3')).toThrow(/F3 is not in the request/);
    expect(save('F1', 'F1', 'F2')).toThrow(/F1 appears twice/);
    expect(status('R-0001')).toBe('writing');
    expect(queue.file('R-0001')).toBeNull();
  });

  it('archives and restores without starting the writer, and locks a report being written', () => {
    const { queue, tasks, status } = setup();
    queue.add(request(), elliot);
    expect(queue.act('R-0001', 'archive').ok).toBe(false);
    queue.writerFinished('x');
    queue.act('R-0001', 'archive');
    expect(queue.act('R-0001', 'write').ok).toBe(false);
    queue.act('R-0001', 'restore');
    expect(status('R-0001')).toBe('failed');
    expect(tasks).toHaveLength(1);
    expect(queue.act('R-0001', 'explode').ok).toBe(false);
    expect(queue.act('../x', 'write').ok).toBe(false);
    expect(queue.file('../report-queue')).toBeNull();
  });

  it('does not send evidence to the panel', () => {
    const { queue } = setup();
    queue.add(request({ findings: [fact('A', 'low', { evidence: 'SECRET-EVIDENCE' })] }), elliot);
    expect(JSON.stringify(queue.snapshot())).not.toContain('SECRET-EVIDENCE');
  });
});

describe('report rendering', () => {
  const render = (r = request(), d = draft()) => renderReport(
    { ...r, findings: r.findings.map((f, n) => ({ ...f, ref: `F${n + 1}` })) }, d,
    { id: 'R-0001', from: elliot, writer: laboon, writtenAt: '2026-12-27T12:00:00Z' });

  it('uses the shared stylesheet and banner, with nothing loaded from elsewhere', () => {
    const html = render();
    const css = readFileSync(new URL('../public/reference/global_report.css', import.meta.url), 'utf8');
    const banner = readFileSync(new URL('../public/reference/cyber_samurai_banner.jpg', import.meta.url)).toString('base64');
    expect(html).toContain(css);
    expect(html).toContain(banner);
    expect(html.replace(css, '').match(/(?:src|href)\s*=/g)).toBeNull();
  });

  it('prints severity and evidence from the request and the wording from the writer', () => {
    const html = render();
    expect(html).toContain('Title F2');
    expect(html).toContain('<span class="badge badge-red">high</span>');
    expect(html).toContain('<pre class="evidence">HTTP 200</pre>');
  });

  it('escapes everything a tested site or a model could put in', () => {
    const evil = '<img src=x onerror=alert(1)></pre><script>alert(1)</script>';
    const html = render(
      request({ title: evil, target: evil, scope: evil, authorisation: evil, not_tested: evil, method: evil, findings: [fact(evil, 'low', { evidence: evil, reproduce: evil, affected: evil, cvss: evil })] }),
      draft({ title: evil, executive_summary: evil, next_steps: [evil], sections: [{ heading: evil, body: `- ${evil}\n\`${evil}\`` }], findings: [{ ref: 'F1', title: evil, description: evil, impact: evil, recommendation: evil }] }));
    expect(html).not.toContain('<img');
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it('turns plain text into paragraphs, lists and code', () => {
    expect(prose('One\n\n- a\n- `b`\n1. c')).toBe('<p>One</p>\n<ul><li>a</li><li><code>b</code></li></ul>\n<ol><li>c</li></ol>');
  });

  it('says so when nothing was found, and leaves findings out of other work', () => {
    expect(render(request({ findings: [] }), draft({ findings: [] }))).toContain('No findings');
    expect(render(request({ kind: 'other', findings: [] }), draft({ findings: [] }))).not.toContain('No findings');
  });
});

describe('Elliot to Laboon', () => {
  const { agents } = loadAgents();
  const agent = (id) => agents.find((a) => a.id === id);

  it('gives each of them only their side of the queue', () => {
    const names = (id) => officeToolsFor(agent(id), reportTools({})).map((t) => t.name);
    expect(names('elliot')).toEqual(['queue_report']);
    expect(names('laboon')).toEqual(['read_report_request', 'save_report']);
    expect(names('goku')).toEqual([]);
    expect(agent('laboon').tools.deny).toEqual(expect.arrayContaining(['Bash', 'PowerShell', 'Write', 'WebFetch', 'WebSearch', 'Read']));
  });

  it('sends him back once when he finishes without queueing', async () => {
    const hooksOf = (id) => buildClaudeOptions(agent(id), { cwd: '.', canUseTool: () => {} }).hooks ?? {};
    const call = (list, input) => list[0].hooks[0](input);
    const h = hooksOf('elliot');
    expect(await call(h.Stop, { stop_hook_active: false })).toMatchObject({ decision: 'block', reason: expect.stringMatching(/queue_report/) });
    expect(await call(h.Stop, { stop_hook_active: true })).toEqual({});
    await call(h.PostToolUse, { tool_name: 'mcp__office__queue_report' });
    expect(await call(h.Stop, { stop_hook_active: false })).toEqual({});
    expect(h.PreToolUse).toHaveLength(1); // approvals still in place
    expect(hooksOf('laboon').Stop).toBeUndefined();
  });

  it('checks what the tools are given', () => {
    const { queue } = setup();
    const schema = z.object(reportTools(queue).find((t) => t.name === 'queue_report').schema);
    expect(schema.safeParse(request()).success).toBe(true);
    expect(schema.safeParse(request({ findings: [fact('A', 'terrible')] })).success).toBe(false);
  });

  it('takes a finished task from his run to a written report (mock runtime)', async () => {
    let hub;
    const queue = new ReportQueue({
      dir, log: silent, writerBusy: () => hub.runs.has('laboon'), startWriter: (t) => hub.submit('laboon', t, { fresh: true }),
    });
    const runtime = new MockRuntime({ stepMs: 0, officeTools: reportTools(queue) });
    hub = new AgentHub({
      agents, runtimeFor: () => runtime, workspaceFor: () => dir, log: silent,
      broadcast: (m) => { if (m.type === 'approval') queueMicrotask(() => hub.answer(m.requestId, true)); },
      onRunEnd: (id, error) => { if (id === 'laboon') queue.writerFinished(error); },
    });
    hub.sessions.set('laboon', 'earlier-client');
    queue.start();
    hub.submit('elliot', 'Test the shop');
    await hub.runs.get('elliot').done;
    await hub.runs.get('laboon')?.done;
    expect(queue.snapshot().items[0]).toMatchObject({ id: 'R-0001', status: 'done', from: 'Elliot' });
    expect(readFileSync(queue.file('R-0001').path, 'utf8')).toContain('Laboon, Report Writer');
    expect(hub.sessions.get('laboon')).toBe('mock-laboon'); // not the earlier conversation
  });

  it('counts severities worst first', () => {
    expect(severityCounts([{ severity: 'low' }, { severity: 'high' }, { severity: 'low' }])).toEqual([['high', 1], ['low', 2]]);
  });
});
