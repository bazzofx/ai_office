// Drives the office from agent events (the seed's Agent State Manager): each
// agent.* event from the server becomes a character state and an activity entry.
// The character's own config decides what a state looks like (Goku: "working"
// plays his power-up), so nothing here is specific to one agent.

/** Character state for an event, or undefined when the event doesn't change it. */
export const STATE_FOR_EVENT = Object.freeze({
  'agent.started': 'thinking',
  'agent.thinking': 'thinking',
  'agent.working': 'working',
  'agent.completed': 'idle',
  'agent.stopped': 'idle',
  'agent.idle': 'idle',
  'agent.error': 'error',
});

const STEP_VERB = { delegate: 'delegated', plan: 'planned', skill: 'used skill' };

/** Activity-log line for an event, or null. */
export function activityFor({ event, data = {} }) {
  switch (event) {
    case 'agent.working': case 'agent.idle': return data.note ? { text: data.note, level: data.level } : null;
    case 'agent.started': return { text: 'took a new task' };
    case 'agent.tool.started': {
      const verb = STEP_VERB[data.kind];
      if (verb) return { text: `${verb}: ${data.summary || data.tool}` };
      return { text: `uses ${data.tool}${data.summary ? `: ${data.summary}` : ''}` };
    }
    case 'agent.tool.completed': return data.ok === false ? { text: `${data.tool} failed`, level: 'warn' } : null;
    case 'agent.completed': return { text: 'finished the task' };
    case 'agent.stopped': return { text: 'stopped the task', level: 'warn' };
    case 'agent.error': return { text: data.message, level: 'error' };
    default: return null;
  }
}

/**
 * @param {import('../core/EventBus.js').EventBus} bus
 * @param {import('./AgentManager.js').AgentManager} manager
 * @returns {() => void} unsubscribe
 */
export function mountAgentStateManager(bus, manager) {
  return bus.on('agent:event', (e) => {
    if (!manager.get(e.agent_id)) return; // agents without a character on the map
    const state = STATE_FOR_EVENT[e.event];
    if (state) bus.emit('agent:command', { agentId: e.agent_id, type: 'state', value: state });
    if (e.event === 'agent.started') manager.update(e.agent_id, { task: e.data?.task ?? null });
    if (e.event === 'agent.completed' || e.event === 'agent.stopped') manager.update(e.agent_id, { task: null });
    const line = activityFor(e);
    if (line) manager.log(e.agent_id, line.text, line.level);
  });
}
