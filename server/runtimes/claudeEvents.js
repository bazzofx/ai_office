// Translates the Claude Agent SDK message stream into the office's agent.* events.
// Pure: no SDK import, so it is unit-tested with plain objects.
//
//   assistant thinking/text block   -> agent.thinking (+ agent.message for text)
//   assistant tool_use block        -> agent.tool.started (+ agent.working)
//   user tool_result block          -> agent.tool.completed (+ agent.thinking when no tool is left running)
//   result success / error_*        -> agent.completed / agent.error
//
// The office shows "thinking" while Claude reasons and "working" (Goku: power up)
// while any tool runs.

const MAX_SUMMARY = 140;

const clip = (s, n = MAX_SUMMARY) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const baseName = (p) => String(p ?? '').split(/[\\/]/).pop();

/** One short line describing a tool call, for the dialog and the activity log. */
export function summarizeTool(name, input = {}) {
  switch (name) {
    case 'Bash': case 'PowerShell': return clip(input.command);
    case 'Read': case 'Write': case 'Edit': case 'NotebookEdit': return baseName(input.file_path ?? input.notebook_path);
    case 'Glob': case 'Grep': return clip(input.pattern);
    case 'WebFetch': return clip(input.url);
    case 'WebSearch': return clip(input.query);
    case 'Skill': return clip(input.skill ?? input.name);
    case 'Agent': case 'Task': return clip(input.description ?? input.subagent_type);
    case 'TaskCreate': return clip(input.subject ?? input.description);
    case 'TaskUpdate': return clip([input.taskId, input.status].filter(Boolean).join(' → '));
    case 'TodoWrite': return `${input.todos?.length ?? 0} items`;
    default: return clip(Object.values(input).find((v) => typeof v === 'string') ?? '');
  }
}

/**
 * Everything a person needs to decide on a tool call: the whole input, never shortened,
 * so nothing can hide behind an ellipsis. Shown in the approval box.
 */
export function approvalText(name, input = {}) {
  const main = { Bash: 'command', PowerShell: 'command', WebFetch: 'url' }[name];
  const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  const rest = Object.entries(input).filter(([k]) => k !== main).map(([k, v]) => `${k}: ${show(v)}`);
  return (main && input[main] !== undefined ? [show(input[main]), ...rest] : rest).join('\n');
}

/** What kind of step a tool is, so the dialog can show delegation and planning differently. */
export function toolKind(name) {
  if (name === 'Agent' || name === 'Task') return 'delegate';
  if (name === 'TaskCreate' || name === 'TaskUpdate' || name === 'TodoWrite') return 'plan';
  if (name === 'Skill') return 'skill';
  return 'tool';
}

/** Office tools arrive as "mcp__office__check_cves"; people see "check_cves". */
export const toolLabel = (name) => String(name).replace(/^mcp__[a-z0-9-]+__/i, '');

const textOfResult = (content) => (Array.isArray(content)
  ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
  : String(content ?? ''));

/**
 * @returns {(msg: object) => Array<[string, object]>} call once per SDK message; returns [eventType, data] pairs
 */
export function createClaudeTranslator() {
  const running = new Map(); // tool_use id -> tool name
  let phase = null;           // 'thinking' | 'working'

  const enter = (next, data, out) => {
    if (phase !== next) { phase = next; out.push([`agent.${next}`, data]); }
  };

  return function translate(msg) {
    const out = [];
    if (!msg || typeof msg !== 'object') return out;

    if (msg.type === 'assistant') {
      // Subagent frames (parent_tool_use_id set) are the delegate's own steps: count
      // their tools too, but don't repeat their prose as the agent's own message.
      const fromSubagent = Boolean(msg.parent_tool_use_id);
      for (const block of msg.message?.content ?? []) {
        if (block.type === 'thinking' || block.type === 'redacted_thinking') {
          if (!running.size) enter('thinking', {}, out);
        } else if (block.type === 'text' && block.text?.trim()) {
          if (!running.size) enter('thinking', {}, out);
          if (!fromSubagent) out.push(['agent.message', { text: block.text }]);
        } else if (block.type === 'tool_use') {
          const tool = toolLabel(block.name);
          running.set(block.id, tool);
          out.push(['agent.tool.started', {
            tool, id: block.id, kind: toolKind(block.name),
            summary: summarizeTool(block.name, block.input), subagent: fromSubagent,
          }]);
          enter('working', { tool }, out);
        }
      }
    } else if (msg.type === 'user') {
      const content = msg.message?.content;
      for (const block of Array.isArray(content) ? content : []) {
        if (block.type !== 'tool_result') continue;
        const tool = running.get(block.tool_use_id) ?? 'tool';
        running.delete(block.tool_use_id);
        const data = { tool, id: block.tool_use_id, ok: !block.is_error };
        if (block.is_error) data.error = clip(textOfResult(block.content), 300);
        out.push(['agent.tool.completed', data]);
      }
      if (!running.size && phase === 'working') enter('thinking', {}, out);
    } else if (msg.type === 'result') {
      const stats = {
        cost_usd: msg.total_cost_usd ?? null,
        duration_ms: msg.duration_ms ?? null,
        turns: msg.num_turns ?? null,
      };
      if (msg.subtype === 'success' && !msg.is_error) {
        out.push(['agent.completed', { result: msg.result ?? '', ...stats }]);
      } else {
        const why = {
          error_max_turns: 'Stopped: reached the turn limit',
          error_max_budget_usd: 'Stopped: reached the budget limit',
        }[msg.subtype];
        const detail = Array.isArray(msg.errors) ? msg.errors.join('; ') : msg.result;
        out.push(['agent.error', { message: why ?? clip(detail || msg.subtype || 'Task failed', 300), subtype: msg.subtype, ...stats }]);
      }
      running.clear();
      phase = null;
    }
    return out;
  };
}
