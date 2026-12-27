// Scripted runtime: the same events a real agent produces, with no model and no
// cost. Used for `runtime: "mock"` agents, for every agent with HQ_RUNTIME=mock,
// and by the tests. It never touches files or runs commands; agents with report tools
// use them with sample data, so the report queue can be tried without a model.
import { officeToolsFor } from '../officeTools.js';

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(abortError());
  const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(abortError()); };
  signal.addEventListener('abort', onAbort, { once: true });
});
const abortError = () => Object.assign(new Error('Task cancelled'), { name: 'AbortError' });

const mockRequest = (task) => ({
  title: '(mock) Web application test of shop.example.com', kind: 'pentest', target: 'https://shop.example.com',
  authorisation: '(mock) Sample data: nothing was tested', scope: 'Sample data', method: '(mock) None', summary: `(mock) Sample request for the task: ${task}`,
  findings: [
    { title: '(mock) Missing rate limit on login', severity: 'medium', status: 'confirmed', affected: '/login', evidence: 'HTTP/1.1 200 OK (sample)',
      reproduce: 'Not determined', impact: '(mock) Impact.', fix: '(mock) Fix.' },
    { title: "(mock) Another customer's order is readable", severity: 'high', status: 'confirmed', affected: '/api/orders/{id}',
      evidence: 'GET /api/orders/1002 -> 200 (sample)', reproduce: '1. Sign in as test user A\n2. Request an order of test user B',
      impact: '(mock) Impact.', fix: '(mock) Fix.' },
  ],
  not_tested: '(mock) Everything: this is sample data.',
});
const mockReport = (id, request) => ({
  id, title: request.title, executive_summary: '(mock) Sample report. No system was tested and no model was called.',
  findings: request.findings.map((f) => ({ ref: f.ref, title: f.title, description: '(mock) Description.', impact: '(mock) Impact.', recommendation: '(mock) Recommendation.' })),
  next_steps: ['(mock) Run the real agent server with npm run server.'],
});

export class MockRuntime {
  /** @param {{ stepMs?: number }} o time per scripted step (tests use 0) */
  constructor({ stepMs = 1200, officeTools = [] } = {}) { this.stepMs = stepMs; this.officeTools = officeTools; }

  readiness() { return { ok: true, mock: true }; }

  async run({ agent, task, sessionId, signal, emit, requestApproval }) {
    const wait = (n = 1) => sleep(this.stepMs * n, signal);
    const tool = async (name, summary, kind = 'tool', id = `mock-${name}-${Date.now()}`) => {
      emit('agent.tool.started', { tool: name, id, kind, summary });
      emit('agent.working', { tool: name });
      await wait(1.5);
      emit('agent.tool.completed', { tool: name, id, ok: true });
      emit('agent.thinking', {});
    };

    const office = Object.fromEntries((agent.tools ? officeToolsFor(agent, this.officeTools) : []).map((t) => [t.name, t]));
    const finish = (result) => {
      emit('agent.completed', { result, cost_usd: 0, duration_ms: null, turns: 4 });
      return { sessionId: sessionId ?? `mock-${agent.id}` };
    };

    emit('agent.thinking', {});
    await wait();
    const reportId = /\bR-\d{4,8}\b/.exec(task)?.[0];
    if (office.save_report && reportId) {
      const { request } = await office.read_report_request.run({ id: reportId }, { agent });
      await tool('read_report_request', reportId);
      await tool('save_report', reportId);
      await office.save_report.run(mockReport(reportId, request), { agent });
      return finish(`(mock) Saved ${reportId}. No model was called.`);
    }
    if (office.read_returned_request && reportId) {
      const { request } = await office.read_returned_request.run({ id: reportId }, { agent });
      await tool('read_returned_request', reportId);
      await tool('queue_report', reportId);
      await office.queue_report.run({ ...request, replaces: reportId }, { agent });
      return finish(`(mock) Answered the questions about ${reportId}. No model was called.`);
    }
    emit('agent.message', { text: `(mock) On it: ${task}` });
    await tool('TaskCreate', 'Review the evidence', 'plan');
    await tool('Skill', 'server-breach-triage', 'skill');
    await tool('Read', 'notes.md');

    const allowed = await requestApproval({ tool: 'Bash', summary: 'echo "mock check"', input: { command: 'echo "mock check"' } });
    if (allowed) await tool('Bash', 'echo "mock check"');
    else emit('agent.message', { text: '(mock) Skipping the shell check you declined.' });

    await wait();
    if (office.queue_report) {
      await tool('queue_report', '(mock) sample request');
      await office.queue_report.run(mockRequest(task), { agent });
    }
    return finish(`(mock) ${agent.name} finished: "${task}". No model was called; run "npm run server" for real work.`);
  }
}
