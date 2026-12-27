// The one event vocabulary every agent runtime (Claude Agent SDK, DeepSeek Harness,
// mock) translates its native stream into, and the office consumes. Pure; shared by
// server and frontend.
//
// {
//   "agent_id": "goku",
//   "event": "agent.thinking",
//   "timestamp": "2026-12-05T20:00:00Z",
//   "data": { "task": "Investigating suspicious activity" }
// }

export const AGENT_EVENT_TYPES = Object.freeze([
  'agent.created',
  'agent.started',
  'agent.idle',
  'agent.thinking',
  'agent.working',
  'agent.walking',
  'agent.completed',
  'agent.error',
  'agent.stopped',
  'agent.message',
  'agent.tool.started',
  'agent.tool.completed',
]);

/** Required `data` fields per event type (others are optional). */
const REQUIRED_DATA = {
  'agent.message': ['text'],
  'agent.tool.started': ['tool'],
  'agent.tool.completed': ['tool'],
  'agent.error': ['message'],
};

/** @returns {{ ok: boolean, errors: string[] }} */
export function validateAgentEvent(e) {
  const errors = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { ok: false, errors: ['event is not an object'] };
  if (typeof e.agent_id !== 'string' || !/^[a-z0-9-]+$/.test(e.agent_id)) errors.push('"agent_id" must be an agent id');
  if (!AGENT_EVENT_TYPES.includes(e.event)) errors.push(`unknown event type "${e.event}"`);
  if (typeof e.timestamp !== 'string' || Number.isNaN(Date.parse(e.timestamp))) {
    errors.push('"timestamp" must be an ISO 8601 date');
  }
  if (e.data !== undefined && (typeof e.data !== 'object' || e.data === null || Array.isArray(e.data))) {
    errors.push('"data" must be an object when present');
  }
  for (const key of REQUIRED_DATA[e.event] ?? []) {
    if (e.data?.[key] === undefined) errors.push(`"${e.event}" needs data.${key}`);
  }
  return { ok: errors.length === 0, errors };
}

/** Build a valid event (timestamp now unless given). */
export function agentEvent(agentId, event, data = {}, timestamp = new Date().toISOString()) {
  return { agent_id: agentId, event, timestamp, data };
}
