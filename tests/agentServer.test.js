import { describe, expect, it } from 'vitest';
import { approvalText, createClaudeTranslator, summarizeTool } from '../server/runtimes/claudeEvents.js';
import { buildClaudeOptions, claudeReadiness } from '../server/runtimes/ClaudeRuntime.js';
import { resolveProvider } from '../shared/modelSettings.js';
import { MockRuntime } from '../server/runtimes/MockRuntime.js';
import { AgentHub } from '../server/AgentHub.js';
import { validateAgentEvent } from '../shared/agentEvents.js';

const goku = {
  id: 'goku', name: 'Goku', runtime: 'claude', model: 'claude-opus-5-5', permissionMode: 'ask',
  tools: { allow: ['Read', 'Write', 'Skill'], ask: ['Bash'], deny: [] },
};

const assistant = (...content) => ({ type: 'assistant', message: { content } });
const toolResult = (id, extra = {}) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...extra }] } });

describe('Claude SDK stream -> agent events', () => {
  it('maps thinking, tools and the result to office states', () => {
    const t = createClaudeTranslator();
    const types = (msg) => t(msg).map(([type]) => type);
    expect(types({ type: 'system', subtype: 'init', session_id: 's1' })).toEqual([]);
    expect(types(assistant({ type: 'thinking', thinking: '...' }))).toEqual(['agent.thinking']);
    expect(types(assistant({ type: 'text', text: 'Let me look.' }))).toEqual(['agent.message']);
    expect(types(assistant({ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:/x/alert.log' } })))
      .toEqual(['agent.tool.started', 'agent.working']);
    // a second tool while one runs: no repeated state change
    expect(types(assistant({ type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: 'ssh' } }))).toEqual(['agent.tool.started']);
    expect(types(toolResult('t1'))).toEqual(['agent.tool.completed']);
    expect(types(toolResult('t2'))).toEqual(['agent.tool.completed', 'agent.thinking']);
    const [[type, data]] = t({ type: 'result', subtype: 'success', result: 'All clear', total_cost_usd: 0.12, duration_ms: 900, num_turns: 3 });
    expect(type).toBe('agent.completed');
    expect(data).toMatchObject({ result: 'All clear', cost_usd: 0.12, turns: 3 });
  });

  it('labels delegation and planning steps, and reports tool errors and limits', () => {
    const t = createClaudeTranslator();
    const [[, started]] = t(assistant({ type: 'tool_use', id: 'a', name: 'Agent', input: { description: 'Scan the logs' } }));
    expect(started).toMatchObject({ tool: 'Agent', kind: 'delegate', summary: 'Scan the logs' });
    const [[, done]] = t(toolResult('a', { is_error: true, content: [{ type: 'text', text: 'boom' }] }));
    expect(done).toMatchObject({ tool: 'Agent', ok: false, error: 'boom' });
    const [[type, data]] = t({ type: 'result', subtype: 'error_max_turns', is_error: true });
    expect(type).toBe('agent.error');
    expect(data.message).toMatch(/turn limit/);
  });

  it('every produced event is valid', () => {
    const t = createClaudeTranslator();
    const msgs = [assistant({ type: 'text', text: 'hi' }, { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'ls' } }),
      toolResult('x'), { type: 'result', subtype: 'success', result: 'done' }];
    for (const [event, data] of msgs.flatMap(t)) {
      expect(validateAgentEvent({ agent_id: 'goku', event, timestamp: new Date().toISOString(), data }).ok, event).toBe(true);
    }
  });

  it('summarizes tool calls in one line', () => {
    expect(summarizeTool('Write', { file_path: 'C:\\ws\\work\\report.md' })).toBe('report.md');
    expect(summarizeTool('Bash', { command: 'a'.repeat(300) })).toHaveLength(140);
  });

  it('shows the whole tool call when asking for approval', () => {
    const command = `echo ${'a'.repeat(300)} &&\n  curl https://example.test`;
    expect(approvalText('Bash', { command })).toBe(command);
    expect(approvalText('Bash', { command: 'ls', run_in_background: true })).toBe('ls\nrun_in_background: true');
    expect(approvalText('Write', { file_path: 'C:/ws/a.md', content: 'x'.repeat(500) })).toBe(`file_path: C:/ws/a.md\ncontent: ${'x'.repeat(500)}`);
  });
});

describe('Agent SDK options from the manifest', () => {
  it('loads the workspace project settings only and routes "ask" tools to the office', () => {
    const canUseTool = async () => ({ behavior: 'deny', message: 'no' });
    const o = buildClaudeOptions(goku, { cwd: 'C:/ws/goku', sessionId: 's1', canUseTool });
    expect(o).toMatchObject({
      cwd: 'C:/ws/goku', model: 'claude-opus-5-5', resume: 's1', settingSources: ['project'],
      permissionMode: 'default', allowedTools: ['Read', 'Write', 'Skill'],
    });
    expect(o.allowedTools).not.toContain('Bash');
    expect(o.disallowedTools).toContain('AskUserQuestion');
    expect(o.canUseTool).toBe(canUseTool);
    expect(o.maxBudgetUsd).toBeGreaterThan(0);
  });

  it('makes tools in "ask" ask even when Claude Code would not, and offers PowerShell only when listed', async () => {
    const agent = { ...goku, tools: { allow: ['Read'], ask: ['Bash', 'PowerShell', 'Agent'], deny: [] } };
    const o = buildClaudeOptions(agent, { cwd: '.', canUseTool: () => {}, env: { PATH: 'x' } });
    const decide = async (tool_name) => (await o.hooks.PreToolUse[0].hooks[0]({ tool_name })).hookSpecificOutput?.permissionDecision;
    expect(await decide('Agent')).toBe('ask');
    expect(await decide('Task')).toBe('ask'); // older name of the same tool
    expect(await decide('Read')).toBeUndefined();
    expect(o.env).toEqual({ PATH: 'x', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' });
    expect(buildClaudeOptions(goku, { cwd: '.', canUseTool: () => {} })).not.toHaveProperty('env');
  });

  it('runs an agent on a provider override: the model and Anthropic-compatible env', () => {
    const provider = resolveProvider({ provider: 'deepseek', model: 'deepseek-v4-pro' }, { DEEPSEEK_API_KEY: 'k' });
    const o = buildClaudeOptions(goku, { cwd: '.', env: { PATH: 'x' }, provider });
    expect(o.model).toBe('deepseek-v4-pro'); // overrides the manifest's model
    expect(o.env).toEqual({ PATH: 'x', ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic', ANTHROPIC_API_KEY: 'k' });
    // No override: the manifest model, and no provider env injected.
    const plain = buildClaudeOptions(goku, { cwd: '.', env: { PATH: 'x' } });
    expect(plain.model).toBe('claude-opus-5-5');
    expect(plain).not.toHaveProperty('env');
  });

  it('read-only agents lose write tools and are never asked', () => {
    const o = buildClaudeOptions({ ...goku, permissionMode: 'read-only' }, { cwd: '.', canUseTool: () => {} });
    expect(o.permissionMode).toBe('dontAsk');
    expect(o.disallowedTools).toEqual(expect.arrayContaining(['Write', 'Edit', 'Bash']));
    expect(o.allowedTools).toEqual(['Read', 'Skill']);
    expect(o.canUseTool).toBeUndefined();
  });

  it('uses an API key first, else the local Claude Code login', () => {
    const signedIn = () => ({ ok: true, method: 'claude.ai' });
    const signedOut = () => ({ ok: false });
    expect(claudeReadiness({ ANTHROPIC_API_KEY: 'x' }, signedIn)).toMatchObject({ ok: true, auth: 'api-key' });
    expect(claudeReadiness({}, signedIn)).toMatchObject({ ok: true, auth: 'local Claude Code (claude.ai)' });
    expect(claudeReadiness({}, signedOut).ok).toBe(false);
    expect(claudeReadiness({ HQ_CLAUDE_AUTH: 'api-key' }, signedIn).ok).toBe(false);
  });
});

describe('AgentHub', () => {
  const setup = ({ runtime = new MockRuntime({ stepMs: 0 }), answer } = {}) => {
    const sent = [];
    const hub = new AgentHub({
      agents: [goku], runtimeFor: () => runtime, workspaceFor: () => 'C:/ws/goku',
      broadcast: (m) => {
        sent.push(m);
        if (m.type === 'approval' && answer !== undefined) queueMicrotask(() => hub.answer(m.requestId, answer));
      },
      log: { warn() {}, error() {} },
    });
    const events = () => sent.filter((m) => m.type === 'event').map((m) => m.event.event);
    return { hub, sent, events };
  };

  it('runs a task to completion, asking before the shell step', async () => {
    const { hub, sent, events } = setup({ answer: true });
    expect(hub.submit('goku', 'Check the firewall')).toEqual({ ok: true });
    expect(hub.submit('goku', 'again')).toMatchObject({ ok: false });
    await hub.runs.get('goku').done;
    expect(events()[0]).toBe('agent.started');
    expect(events()).toContain('agent.working');
    expect(events().at(-1)).toBe('agent.completed');
    expect(sent.find((m) => m.type === 'approval')).toMatchObject({ agentId: 'goku', tool: 'Bash' });
    expect(sent.find((m) => m.type === 'approval.resolved')).toMatchObject({ allow: true, by: 'user' });
    expect(hub.sessions.get('goku')).toBe('mock-goku');
    expect(hub.runs.size).toBe(0);
  });

  it('cancels a running task and its open approval', async () => {
    const { hub, sent, events } = setup(); // nobody answers
    hub.submit('goku', 'Long job');
    await new Promise((r) => setTimeout(r, 20));
    expect(hub.status()[0]).toMatchObject({ busy: true, task: 'Long job' });
    expect(hub.status()[0].pending).toHaveLength(1);
    hub.cancel('goku');
    await hub.runs.get('goku')?.done;
    expect(events().at(-1)).toBe('agent.stopped');
    expect(sent.find((m) => m.type === 'approval.resolved')).toMatchObject({ allow: false, by: 'cancelled' });
  });

  it('refuses tasks when the runtime is not ready, and reports runtime crashes', async () => {
    const down = { readiness: () => ({ ok: false, reason: 'no key' }) };
    expect(setup({ runtime: down }).hub.submit('goku', 'x')).toEqual({ ok: false, error: 'no key' });
    const crash = { readiness: () => ({ ok: true }), run: async () => { throw new Error('spawn failed'); } };
    const { hub, sent } = setup({ runtime: crash });
    hub.submit('goku', 'x');
    await hub.runs.get('goku').done;
    expect(sent.at(-1).event).toMatchObject({ event: 'agent.error', data: { message: 'spawn failed' } });
  });
});
