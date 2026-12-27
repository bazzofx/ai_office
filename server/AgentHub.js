// Runs tasks for the office's agents: one task at a time per agent, events and
// approval requests broadcast to every connected office, answers routed back.
// Transport-free (index.js wires it to WebSockets), so it is tested directly.
import { agentEvent, validateAgentEvent } from '../shared/agentEvents.js';

export const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_TASK_LENGTH = 8000;

export class AgentHub {
  /**
   * @param {object} o
   * @param {object[]} o.agents manifests from loadAgents()
   * @param {(agent) => {readiness(): {ok:boolean, reason?:string, mock?:boolean}, run(ctx): Promise<{sessionId}>}|null} o.runtimeFor
   * @param {(agent) => string} o.workspaceFor workspace dir (cwd) of an agent
   * @param {(msg: object) => void} o.broadcast to every connected client
   * @param {(agentId: string, error: string|null) => void} o.onRunEnd a task ended; the agent is free again
   */
  constructor({ agents, runtimeFor, workspaceFor, broadcast, onRunEnd = () => {}, approvalTimeoutMs = APPROVAL_TIMEOUT_MS, log = console }) {
    this.agents = new Map(agents.map((a) => [a.id, a]));
    this.runtimeFor = runtimeFor;
    this.workspaceFor = workspaceFor;
    this.broadcast = broadcast;
    this.onRunEnd = onRunEnd;
    this.approvalTimeoutMs = approvalTimeoutMs;
    this.log = log;
    this.runs = new Map();      // agentId -> { task, controller, done }
    this.sessions = new Map();  // agentId -> SDK session id (conversation continues across tasks)
    this.approvals = new Map(); // requestId -> { agentId, resolve, timer, request }
    this.nextApproval = 1;
  }

  status() {
    return [...this.agents.values()].map((a) => {
      const runtime = this.runtimeFor(a);
      const ready = runtime ? runtime.readiness(a) : { ok: false, reason: `the ${a.runtime} runtime is not available yet` };
      const run = this.runs.get(a.id);
      return {
        id: a.id, name: a.name, runtime: a.runtime, model: ready.model ?? a.model,
        ready: ready.ok, reason: ready.reason ?? null, mock: Boolean(ready.mock), auth: ready.auth ?? null,
        busy: Boolean(run), task: run?.task ?? null,
        pending: [...this.approvals.entries()].filter(([, p]) => p.agentId === a.id).map(([id, p]) => ({ requestId: id, ...p.request })),
      };
    });
  }

  emit(agentId, type, data = {}) {
    const event = agentEvent(agentId, type, data);
    const { ok, errors } = validateAgentEvent(event);
    if (!ok) { this.log.warn(`[hub] dropped invalid event ${type}: ${errors.join('; ')}`); return; }
    const run = this.runs.get(agentId);
    if (run && type === 'agent.error') run.error = data.message;
    if (run && type === 'agent.stopped') run.error = 'Stopped.';
    this.broadcast({ type: 'event', event });
  }

  /** Start a task. Resolves when it is accepted (not when it finishes); `done` settles at the end.
   *  `fresh` starts a new conversation, so nothing from earlier tasks reaches this one. */
  submit(agentId, text, { fresh = false } = {}) {
    const agent = this.agents.get(agentId);
    const task = typeof text === 'string' ? text.trim() : '';
    if (!agent) return { ok: false, error: `unknown agent "${agentId}"` };
    if (!task) return { ok: false, error: 'the task is empty' };
    if (task.length > MAX_TASK_LENGTH) return { ok: false, error: `the task is longer than ${MAX_TASK_LENGTH} characters` };
    if (this.runs.has(agentId)) return { ok: false, error: `${agent.name} is still working on the last task` };
    const runtime = this.runtimeFor(agent);
    const ready = runtime?.readiness(agent) ?? { ok: false, reason: `the ${agent.runtime} runtime is not available yet` };
    if (!ready.ok) return { ok: false, error: ready.reason };

    const controller = new AbortController();
    const run = { task, controller, done: null, error: null };
    if (fresh) this.sessions.delete(agentId);
    this.runs.set(agentId, run);
    this.emit(agentId, 'agent.started', { task, runtime: agent.runtime, mock: Boolean(ready.mock) });

    run.done = (async () => {
      try {
        const out = await runtime.run({
          agent, task,
          cwd: this.workspaceFor(agent),
          sessionId: this.sessions.get(agentId) ?? null,
          signal: controller.signal,
          emit: (type, data) => this.emit(agentId, type, data),
          requestApproval: (req) => this.requestApproval(agentId, req, controller.signal),
        });
        if (out?.sessionId) this.sessions.set(agentId, out.sessionId);
      } catch (err) {
        if (controller.signal.aborted) this.emit(agentId, 'agent.stopped', { reason: 'cancelled' });
        else {
          this.log.error(`[hub] ${agentId} task failed:`, err);
          this.emit(agentId, 'agent.error', { message: err?.message ?? String(err) });
        }
      } finally {
        this.runs.delete(agentId);
        this.onRunEnd(agentId, run.error);
      }
    })();
    return { ok: true };
  }

  cancel(agentId) {
    const run = this.runs.get(agentId);
    if (!run) return { ok: false, error: 'nothing to stop' };
    run.controller.abort();
    return { ok: true };
  }

  /** Forget the conversation so the next task starts fresh. */
  reset(agentId) {
    if (this.runs.has(agentId)) return { ok: false, error: 'stop the running task first' };
    this.sessions.delete(agentId);
    return { ok: true };
  }

  requestApproval(agentId, request, signal) {
    const requestId = `${agentId}-${this.nextApproval++}`;
    const req = { tool: request.tool, summary: request.summary ?? '' };
    return new Promise((resolve) => {
      const settle = (allow, by) => {
        const p = this.approvals.get(requestId);
        if (!p) return;
        clearTimeout(p.timer);
        signal?.removeEventListener('abort', onAbort);
        this.approvals.delete(requestId);
        this.broadcast({ type: 'approval.resolved', requestId, agentId, allow, by });
        resolve(allow);
      };
      const onAbort = () => settle(false, 'cancelled');
      const timer = setTimeout(() => settle(false, 'timeout'), this.approvalTimeoutMs);
      this.approvals.set(requestId, { agentId, request: req, timer, settle });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.broadcast({ type: 'approval', requestId, agentId, ...req });
    });
  }

  answer(requestId, allow) {
    const p = this.approvals.get(requestId);
    if (!p) return { ok: false, error: 'that request is no longer open' };
    p.settle(allow === true, 'user');
    return { ok: true };
  }

  /** Stop everything (server shutdown). */
  async shutdown() {
    for (const run of this.runs.values()) run.controller.abort();
    await Promise.allSettled([...this.runs.values()].map((r) => r.done));
  }
}
