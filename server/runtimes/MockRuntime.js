// Scripted runtime: the same events a real agent produces, with no model and no
// cost. Used for `runtime: "mock"` agents, for every agent with HQ_RUNTIME=mock,
// and by the tests. It never touches files or runs commands.

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(abortError());
  const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(abortError()); };
  signal.addEventListener('abort', onAbort, { once: true });
});
const abortError = () => Object.assign(new Error('Task cancelled'), { name: 'AbortError' });

export class MockRuntime {
  /** @param {{ stepMs?: number }} o time per scripted step (tests use 0) */
  constructor({ stepMs = 1200 } = {}) { this.stepMs = stepMs; }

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

    emit('agent.thinking', {});
    await wait();
    emit('agent.message', { text: `(mock) On it: ${task}` });
    await tool('TaskCreate', 'Review the evidence', 'plan');
    await tool('Skill', 'server-breach-triage', 'skill');
    await tool('Read', 'notes.md');

    const allowed = await requestApproval({ tool: 'Bash', summary: 'echo "mock check"', input: { command: 'echo "mock check"' } });
    if (allowed) await tool('Bash', 'echo "mock check"');
    else emit('agent.message', { text: '(mock) Skipping the shell check you declined.' });

    await wait();
    emit('agent.completed', {
      result: `(mock) ${agent.name} finished: "${task}". No model was called; run "npm run server" for real work.`,
      cost_usd: 0, duration_ms: null, turns: 4,
    });
    return { sessionId: sessionId ?? `mock-${agent.id}` };
  }
}
