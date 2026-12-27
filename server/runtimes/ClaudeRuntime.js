// Runs one task for a `claude` agent on the Claude Agent SDK, in the agent's
// prepared workspace, and reports progress as agent.* events.
//
// - cwd = the workspace, settingSources ['project']: loads its CLAUDE.md (office rules +
//   persona) and .claude/skills, and NOT your personal ~/.claude settings or skills.
// - tools.allow are pre-approved, tools.deny removed; anything else that needs
//   approval (tools.ask, e.g. Bash) is sent to the office as an approval request.
// - "Assigning tasks": the built-in task list (TaskCreate/TaskUpdate) and subagents
//   (Agent) are available; the dialog shows them as plan / delegate steps.
// - The SDK session id is kept by the hub, so the next task continues the conversation.
import { spawnSync } from 'node:child_process';
import { approvalText, createClaudeTranslator } from './claudeEvents.js';
import { officeMcpServers } from '../officeTools.js';
import { resolveProvider } from '../../shared/modelSettings.js';

const PERMISSION_MODE = { ask: 'default', 'read-only': 'dontAsk', 'workspace-write': 'acceptEdits' };
const WRITE_TOOLS = ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell'];
// Shells ask by themselves, except for simple read-only commands (ls, git status).
const SHELLS = ['Bash', 'PowerShell'];

/**
 * Claude Code runs some tools without asking (starting a subagent, for one). This hook
 * makes every other tool in the agent's `ask` list go to the person each time.
 */
function askHooks(agent) {
  const tools = agent.tools.ask.filter((t) => !SHELLS.includes(t));
  if (!tools.length) return undefined;
  const ask = async (input) => (tools.includes(input.tool_name === 'Task' ? 'Agent' : input.tool_name)
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Listed under tools.ask in agent.json' } }
    : {});
  return { PreToolUse: [{ hooks: [ask] }] };
}

const QUEUE_TOOL = 'mcp__office__queue_report';
const HANDOVER_REMINDER = [
  'You have not called queue_report for this task.',
  'If you scanned, tested or reviewed anything, however small and whatever you found, call mcp__office__queue_report now with every finding',
  '(and with `replaces` if you were answering questions about a returned request),',
  'then give your final message again in full, with the request id.',
  'Only if you refused the task or examined nothing: repeat your final message as it was, without mentioning this reminder.',
].join(' ');

/**
 * For agents that hand their work to the report queue: the first time one tries to finish
 * without having done so, send it back once. Instructions alone were not enough: in real
 * runs Elliot answered in the dialog and skipped the queue.
 */
function handoverHooks(agent) {
  if (!agent.tools.allow.includes(QUEUE_TOOL)) return undefined;
  let queued = false;
  return {
    PostToolUse: [{ hooks: [async (input) => { if (input.tool_name === QUEUE_TOOL) queued = true; return {}; }] }],
    Stop: [{ hooks: [async (input) => (queued || input.stop_hook_active ? {} : { decision: 'block', reason: HANDOVER_REMINDER })] }],
  };
}

export const DEFAULT_LIMITS = { maxTurns: 60, maxBudgetUsd: 2 };

const OFFICE_NOTE = [
  'You are running inside Cyber Samurai HQ. A person typed this task into your dialog box in the office',
  'and reads your final message there, so end with a clear, self-contained outcome.',
  'Nobody can answer questions while you work: make a reasonable assumption, state it, and continue.',
].join(' ');

/**
 * Is the local Claude Code CLI signed in? (`claude auth status` prints JSON.)
 * Personal use only: tasks then count against that account's plan, and an app offered
 * to other people must not run on a claude.ai login (use ANTHROPIC_API_KEY instead).
 */
export function localClaudeLogin(run = spawnSync) {
  try {
    const r = run('claude', ['auth', 'status'], { encoding: 'utf8', timeout: 15000, shell: process.platform === 'win32' });
    const status = JSON.parse(r.stdout);
    return status.loggedIn ? { ok: true, method: status.authMethod ?? 'unknown' } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/**
 * Can this runtime start, and on which credentials? An API key (or Bedrock/Vertex)
 * wins; otherwise the local Claude Code login, when HQ_CLAUDE_AUTH isn't "api-key".
 */
export function claudeReadiness(env = process.env, login = () => localClaudeLogin()) {
  if (env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX) return { ok: true, auth: 'api-key' };
  if (env.HQ_CLAUDE_AUTH !== 'api-key') {
    const local = login();
    if (local.ok) return { ok: true, auth: `local Claude Code (${local.method})` };
  }
  return { ok: false, reason: 'No Claude credentials: sign in with `claude` (Claude Code) or set ANTHROPIC_API_KEY in .env, then restart the agent server' };
}

/**
 * Agent SDK options for one task. Pure (no SDK import) so it is unit-tested.
 * @param {object} agent manifest from loadAgents()
 * @param {{ cwd: string, sessionId?: string|null, abortController?: AbortController,
 *           canUseTool?: Function, limits?: {maxTurns:number,maxBudgetUsd:number}, stderr?: Function }} o
 */
export function buildClaudeOptions(agent, { cwd, sessionId = null, abortController, canUseTool, limits = DEFAULT_LIMITS, stderr, mcpServers, env = process.env, provider = null }) {
  const permissionMode = PERMISSION_MODE[agent.permissionMode] ?? 'default';
  const deny = [...agent.tools.deny];
  if (agent.permissionMode === 'read-only') deny.push(...WRITE_TOOLS.filter((t) => !deny.includes(t)));
  // The office can't answer AskUserQuestion mid-task (see OFFICE_NOTE).
  if (!deny.includes('AskUserQuestion')) deny.push('AskUserQuestion');
  const allow = agent.tools.allow.filter((t) => !deny.includes(t));

  const options = {
    cwd,
    settingSources: ['project'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: OFFICE_NOTE },
    allowedTools: allow,
    disallowedTools: deny,
    permissionMode,
    maxTurns: limits.maxTurns,
    maxBudgetUsd: limits.maxBudgetUsd,
  };
  // A provider override (DeepSeek, OpenRouter, Ollama) pins the model; else the manifest's.
  if (provider?.model) options.model = provider.model;
  else if (agent.model) options.model = agent.model;
  if (sessionId) options.resume = sessionId;
  if (abortController) options.abortController = abortController;
  // dontAsk never calls it; in default mode it decides everything nothing else approved.
  if (canUseTool && permissionMode !== 'dontAsk') {
    options.canUseTool = canUseTool;
    const hooks = askHooks(agent);
    if (hooks) options.hooks = hooks;
  }
  const handover = handoverHooks(agent);
  if (handover) options.hooks = { ...options.hooks, ...handover };
  const envPatch = {};
  // Claude Code only offers its PowerShell tool when this is set.
  if ([...allow, ...agent.tools.ask].includes('PowerShell') && !deny.includes('PowerShell')) {
    envPatch.CLAUDE_CODE_USE_POWERSHELL_TOOL = '1';
  }
  // A non-Claude provider points the SDK at its Anthropic-compatible endpoint.
  if (provider?.env) Object.assign(envPatch, provider.env);
  if (Object.keys(envPatch).length) options.env = { ...env, ...envPatch };
  if (stderr) options.stderr = stderr;
  if (mcpServers) options.mcpServers = mcpServers;
  return options;
}

export class ClaudeRuntime {
  constructor({ env = process.env, limits = DEFAULT_LIMITS, login = () => localClaudeLogin(), loadSdk = () => import('@anthropic-ai/claude-agent-sdk'), officeTools = [], models = null } = {}) {
    this.officeTools = officeTools; // see server/officeTools.js
    this.login = login;
    this.env = env;
    this.limits = limits;
    this.loadSdk = loadSdk;
    this.models = models; // ModelService: per-agent provider/model override (or null)
  }

  /**
   * Can this agent run, and on what? A provider override (DeepSeek/OpenRouter/Ollama)
   * needs only its key in .env; otherwise the shared Claude readiness (cached a minute).
   */
  readiness(agent) {
    const override = agent && this.models?.get(agent.id);
    if (override && override.provider && override.provider !== 'claude') {
      const r = resolveProvider(override, this.env);
      return r.ok ? { ok: true, auth: r.name, model: r.model } : { ok: false, reason: r.reason };
    }
    const now = Date.now();
    if (!this.ready || now - this.readyAt > 60000) {
      this.ready = claudeReadiness(this.env, this.login);
      this.readyAt = now;
    }
    return override?.model ? { ...this.ready, model: override.model } : this.ready;
  }

  /**
   * @param {{ agent, task: string, cwd: string, sessionId?: string, signal: AbortSignal,
   *           emit: (type: string, data?: object) => void,
   *           requestApproval: (req: {tool: string, summary: string, input: object}) => Promise<boolean> }} ctx
   * @returns {Promise<{ sessionId: string|null }>}
   */
  async run({ agent, task, cwd, sessionId, signal, emit, requestApproval }) {
    const sdk = await this.loadSdk();
    const { query } = sdk;
    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    signal.addEventListener('abort', onAbort, { once: true });

    const canUseTool = async (toolName, input) => {
      const allowed = await requestApproval({ tool: toolName, summary: approvalText(toolName, input), input });
      return allowed
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: 'The person in the office declined this action. Continue without it or explain what you needed.' };
    };

    const resolved = resolveProvider(this.models?.get(agent.id) ?? null, this.env);
    const stderrTail = [];
    const options = buildClaudeOptions(agent, {
      cwd, sessionId, abortController, canUseTool, limits: this.limits, env: this.env,
      provider: resolved.ok ? resolved : null,
      mcpServers: officeMcpServers(sdk, agent, this.officeTools),
      stderr: (line) => { stderrTail.push(line); if (stderrTail.length > 20) stderrTail.shift(); },
    });

    const translate = createClaudeTranslator();
    let session = sessionId ?? null;
    let finished = false;
    try {
      for await (const msg of query({ prompt: task, options })) {
        if (msg.session_id) session = msg.session_id;
        for (const [type, data] of translate(msg)) {
          if (type === 'agent.completed' || type === 'agent.error') finished = true;
          emit(type, data);
        }
      }
    } catch (err) {
      // A one-shot query() throws after yielding an error result: already reported.
      if (!finished || signal.aborted) {
        if (signal.aborted) throw err;
        const detail = stderrTail.join('').trim().split('\n').slice(-3).join(' ');
        throw new Error(detail ? `${err.message} (${detail})` : err.message);
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
    return { sessionId: session };
  }
}
