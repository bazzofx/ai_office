// WebSocket link to the agent server (server/index.js, proxied by Vite at /ws).
// Incoming messages become bus events; requests (task, cancel, reset, answer)
// return a promise with the server's reply. Reconnects with backoff.
//
// bus events emitted:
//   server:status            { online: boolean }
//   server:agents            [{ id, ready, reason, busy, task, model, mock, pending }]
//   agent:event              a shared/agentEvents.js event
//   agent:approval           { requestId, agentId, tool, summary }
//   cve:updated              { board, settings, scan }  see server/cve/CveService.js
//   reports:updated          { blocked, items }          see server/reports/ReportQueue.js
//   agent:approval-resolved  { requestId, agentId, allow, by }

const REQUEST_TIMEOUT_MS = 10000;

export const defaultServerUrl = (loc = location) => `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;

export class AgentServerClient {
  constructor(bus, { url = defaultServerUrl(), WebSocketImpl = globalThis.WebSocket } = {}) {
    this.bus = bus;
    this.url = url;
    this.WebSocketImpl = WebSocketImpl;
    this.ws = null;
    this.online = false;
    this.nextId = 1;
    this.pending = new Map(); // id -> { resolve, timer }
    this.retryMs = 1000;
    this.stopped = false;
  }

  connect() {
    if (this.stopped) return;
    const ws = new this.WebSocketImpl(this.url);
    this.ws = ws;
    ws.onopen = () => { this.retryMs = 1000; this.setOnline(true); };
    ws.onmessage = (e) => this.receive(e.data);
    ws.onclose = () => {
      this.setOnline(false);
      for (const [id, p] of this.pending) { clearTimeout(p.timer); p.resolve({ ok: false, error: 'lost connection to the agent server' }); this.pending.delete(id); }
      if (!this.stopped) setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 10000);
    };
    ws.onerror = () => {}; // onclose follows and handles it
  }

  close() { this.stopped = true; this.ws?.close(); }

  setOnline(on) {
    if (this.online === on) return;
    this.online = on;
    this.bus.emit('server:status', { online: on });
  }

  receive(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    switch (msg.type) {
      case 'hello': this.bus.emit('server:agents', msg.agents); if (msg.cve) this.bus.emit('cve:updated', msg.cve); if (msg.reports) this.bus.emit('reports:updated', msg.reports); if (msg.models) this.bus.emit('models:updated', msg.models); break;
      case 'models': this.bus.emit('models:updated', msg.models); if (msg.agents) this.bus.emit('server:agents', msg.agents); break;
      case 'reports': this.bus.emit('reports:updated', msg.reports); break;
      case 'cve': this.bus.emit('cve:updated', msg.cve); break;
      case 'event': this.bus.emit('agent:event', msg.event); break;
      case 'approval': this.bus.emit('agent:approval', msg); break;
      case 'approval.resolved': this.bus.emit('agent:approval-resolved', msg); break;
      case 'reply': {
        const p = this.pending.get(msg.id);
        if (p) { clearTimeout(p.timer); this.pending.delete(msg.id); p.resolve(msg); }
        break;
      }
      default: break;
    }
  }

  request(type, payload) {
    if (!this.online || this.ws?.readyState !== 1) {
      return Promise.resolve({ ok: false, error: 'the agent server is offline (start it with npm run server)' });
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, error: 'the agent server did not answer' }); }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, timer });
      this.ws.send(JSON.stringify({ type, id, ...payload }));
    });
  }

  task(agentId, text) { return this.request('task', { agentId, text }); }
  cancel(agentId) { return this.request('cancel', { agentId }); }
  reset(agentId) { return this.request('reset', { agentId }); }
  cveScan(query) { return this.request('cve.scan', { query }); }
  cveMark(cveId, status) { return this.request('cve.mark', { cveId, status }); }
  cveSettings(settings) { return this.request('cve.settings', { settings }); }
  reportAct(reportId, action) { return this.request('report.act', { reportId, action }); }
  reportRead(reportId) { return this.request('report.read', { reportId }); }
  modelSettings(settings) { return this.request('model.settings', { settings }); }
  ollamaModels(host) { return this.request('model.ollama', { host }); }
  answer(requestId, allow) { return this.request('answer', { requestId, allow }); }
}
