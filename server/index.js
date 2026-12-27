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
//   server -> office  { type: 'hello', agents: [...status], cve }
//                     { type: 'cve', cve }                  board, settings and scan state
//                     { type: 'event', event }              a shared/agentEvents.js event
//                     { type: 'approval', requestId, agentId, tool, summary }
//                     { type: 'approval.resolved', requestId, agentId, allow, by }
//                     { type: 'reply', id, ok, error? }     answer to a message that had an id
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadAgents, DEFAULT_AGENTS_DIR } from './agents/registry.js';
import { defaultWorkspaceRoot, prepareWorkspace } from './agents/workspace.js';
import { AgentHub } from './AgentHub.js';
import { ClaudeRuntime } from './runtimes/ClaudeRuntime.js';
import { MockRuntime } from './runtimes/MockRuntime.js';
import { CveService, defaultDataDir } from './cve/CveService.js';
import { cveTools } from './cve/cveTools.js';

const REPO_DIR = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.HQ_SERVER_PORT ?? 8787);
const CVE_AGENT = 'bulma';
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
const runtimes = { claude: new ClaudeRuntime({ officeTools: cveTools(cve) }), mock: new MockRuntime() };
const runtimeFor = (agent) => (forceMock ? runtimes.mock : runtimes[agent.runtime] ?? null);

const clients = new Set();
const broadcast = (msg) => {
  const text = JSON.stringify(msg);
  for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(text);
};

const hub = new AgentHub({ agents, runtimeFor, workspaceFor: (a) => workspaces.get(a.id), broadcast });

const http = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, agents: hub.status() }));
    return;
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
  ws.send(JSON.stringify({ type: 'hello', agents: hub.status(), cve: cve.snapshot() }));
  ws.on('close', () => clients.delete(ws));
  ws.on('message', (raw) => {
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
});

const stop = async () => {
  cve.stop();
  await hub.shutdown();
  wss.close();
  http.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
