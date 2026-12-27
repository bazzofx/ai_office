// Cyber Samurai HQ agent server: runs the agents' tasks and streams their events to
// the office over a WebSocket. Start it with `npm run server` (port 8787); the Vite
// dev server proxies /ws and /api to it.
//
// Protocol (JSON messages)
//   office -> server  { type: 'task',   agentId, text }
//                     { type: 'cancel', agentId }
//                     { type: 'reset',  agentId }          forget the conversation
//                     { type: 'answer', requestId, allow }  approval decision
//                     { type: 'cve.scan', query? }          check for CVEs now (no model call)
//                     { type: 'cve.mark', cveId, status }   new | triage | dismissed
//                     { type: 'cve.settings', settings }    save Bulma's query settings
//                     { type: 'report.act', reportId, action }  approve | write | ask | archive | restore
//                     { type: 'report.read', reportId }     the full hand-over, in the reply
//   server -> office  { type: 'hello', agents: [...status], cve, reports }
//                     { type: 'reports', reports }          the report queue
//                     { type: 'cve', cve }                  board, settings and scan state
//                     { type: 'event', event }              a shared/agentEvents.js event
//                     { type: 'approval', requestId, agentId, tool, summary }
//                     { type: 'approval.resolved', requestId, agentId, allow, by }
//                     { type: 'reply', id, ok, error? }     answer to a message that had an id
// HTTP: GET /api/health, GET /api/reports/<id> (finished report; ?download saves it)
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadAgents, DEFAULT_AGENTS_DIR } from './agents/registry.js';
import { defaultWorkspaceRoot, prepareWorkspace } from './agents/workspace.js';
import { AgentHub } from './AgentHub.js';
import { ClaudeRuntime } from './runtimes/ClaudeRuntime.js';
import { MockRuntime } from './runtimes/MockRuntime.js';
import { CveService, defaultDataDir } from './cve/CveService.js';
import { cveTools } from './cve/cveTools.js';
import { ReportQueue } from './reports/ReportQueue.js';
import { reportTools } from './reports/reportTools.js';
import { REPORT_CSP } from './reports/renderReport.js';
import { ModelService } from './models/ModelService.js';

const REPO_DIR = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.HQ_SERVER_PORT ?? 8787);
const CVE_AGENT = 'bulma';
const REPORT_AGENT = 'laboon';
const HOST = '127.0.0.1'; // agents can run tools: never listen beyond this machine
// Only the office pages may connect: any website you visit could otherwise open a
// WebSocket to localhost and hand your agents tasks.
const ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:4173', 'http://localhost:4173',
  ...(process.env.HQ_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
]);

const { agents, office, errors } = loadAgents(DEFAULT_AGENTS_DIR);
for (const e of errors) console.warn(`! ${e}`);

const root = defaultWorkspaceRoot();
const workspaces = new Map();
for (const agent of agents) {
  workspaces.set(agent.id, prepareWorkspace(agent, office, { root, repoDir: REPO_DIR }).dir);
}

const forceMock = process.env.HQ_RUNTIME === 'mock' || process.argv.includes('--mock');
const cve = new CveService({
  dir: defaultDataDir(),
  onChange: () => broadcast({ type: 'cve', cve: cve.snapshot() }),
  // Show scheduled checks on her character, unless she is busy with a task of her own.
  onScan: (type, data) => { if (agents.some((a) => a.id === CVE_AGENT) && !hub.runs.has(CVE_AGENT)) hub.emit(CVE_AGENT, type, data); },
});
// Every report starts a new conversation: one client's details must not reach the next report.
const reports = new ReportQueue({
  dir: join(defaultDataDir(), forceMock ? 'reports-mock' : 'reports'), // sample reports stay apart from real ones
  onChange: () => broadcast({ type: 'reports', reports: reports.snapshot() }),
  startWriter: (task) => hub.submit(REPORT_AGENT, task, { fresh: true }),
  writerBusy: () => hub.runs.has(REPORT_AGENT),
  // Not a fresh conversation: he answers with what he learned during the test.
  askTester: (agentId, task) => hub.submit(agentId, task),
});
// Which provider and model each agent runs on. Keys come from .env; a change updates
// everyone's readiness, so push the agent status with it.
const models = new ModelService({
  dir: defaultDataDir(),
  onChange: () => broadcast({ type: 'models', models: models.snapshot(), agents: hub.status() }),
});
const officeTools = [...cveTools(cve), ...reportTools(reports)];
const runtimes = { claude: new ClaudeRuntime({ officeTools, models }), mock: new MockRuntime({ officeTools }) };
const runtimeFor = (agent) => (forceMock ? runtimes.mock : runtimes[agent.runtime] ?? null);

const clients = new Set();
const broadcast = (msg) => {
  const text = JSON.stringify(msg);
  for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(text);
};

const hub = new AgentHub({
  agents, runtimeFor, workspaceFor: (a) => workspaces.get(a.id), broadcast,
  onRunEnd: (agentId, error) => { if (agentId === REPORT_AGENT) reports.writerFinished(error); },
});

const http = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, agents: hub.status() }));
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const report = /^\/api\/reports\/(R-\d{4,8})$/.exec(url.pathname);
  if (req.method === 'GET' && report) {
    // Reports are confidential: a website that points its own name at 127.0.0.1 must not read them.
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    const file = ['127.0.0.1', 'localhost'].includes(host) ? reports.file(report[1]) : null;
    if (file) {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'content-security-policy': REPORT_CSP, 'referrer-policy': 'no-referrer',
        'content-disposition': `${url.searchParams.has('download') ? 'attachment' : 'inline'}; filename="${file.name}"`,
      });
      res.end(readFileSync(file.path));
      return;
    }
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({
  server: http,
  path: '/ws',
  maxPayload: 64 * 1024,
  verifyClient: ({ origin }) => ALLOWED_ORIGINS.has(origin),
});

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.send(JSON.stringify({ type: 'hello', agents: hub.status(), cve: cve.snapshot(), reports: reports.snapshot(), models: models.snapshot() }));
  ws.on('close', () => clients.delete(ws));
  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    let reply;
    switch (msg?.type) {
      case 'task': reply = hub.submit(msg.agentId, msg.text); break;
      case 'cancel': reply = hub.cancel(msg.agentId); break;
      case 'reset': reply = hub.reset(msg.agentId); break;
      case 'answer': reply = hub.answer(msg.requestId, msg.allow); break;
      case 'cve.scan': reply = cve.request(msg.query); break;
      case 'cve.mark': reply = cve.mark(msg.cveId, msg.status); break;
      case 'cve.settings': reply = cve.saveSettings(msg.settings); break;
      case 'report.act': reply = reports.act(msg.reportId, msg.action); break;
      case 'report.read': reply = reports.read(msg.reportId); break;
      case 'model.settings': reply = models.save(msg.settings); break;
      case 'model.ollama': reply = await models.ollamaModels(msg.host); break;
      case 'status': reply = { ok: true, agents: hub.status() }; break;
      default: reply = { ok: false, error: `unknown message type "${msg?.type}"` };
    }
    if (msg?.id !== undefined) ws.send(JSON.stringify({ type: 'reply', id: msg.id, ...reply }));
  });
});

http.listen(PORT, HOST, () => {
  console.log(`Agent server on http://${HOST}:${PORT} (ws /ws)${forceMock ? ' — HQ_RUNTIME=mock: no model calls' : ''}`);
  for (const s of hub.status()) {
    console.log(`  ${s.ready ? '✓' : '✗'} ${s.id} (${forceMock ? 'mock' : s.runtime}${s.model ? `, ${s.model}` : ''})${s.reason ? ` — ${s.reason}` : ''}`);
  }
  if (agents.some((a) => a.id === CVE_AGENT)) cve.start(); // scheduled CVE checks
  if (agents.some((a) => a.id === REPORT_AGENT)) reports.start(); // writes what is approved
});

const stop = async () => {
  cve.stop();
  reports.stop();
  await hub.shutdown();
  wss.close();
  http.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
