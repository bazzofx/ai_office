// Validates the office fields of an agent (the roster served at /config/agents.json,
// built from agents/<id>/agent.json; see shared/agentManifest.js for the runtime fields).
// An agent names its character (sprite set) instead of embedding art details,
// so adding an agent never touches engine code.

const REQUIRED = ['id', 'name', 'role', 'character'];

export function validateAgentConfig(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return { agent: null, errors: ['agent entry is not an object'] };
  for (const key of REQUIRED) {
    if (typeof raw[key] !== 'string' || !raw[key].trim()) errors.push(`"${key}" must be a non-empty string`);
  }
  if (raw.id && !/^[a-z0-9-]+$/.test(raw.id)) errors.push('"id" may only contain a-z, 0-9 and -');
  if (raw.position && !(Number.isFinite(raw.position.x) && Number.isFinite(raw.position.y))) {
    errors.push('"position" needs numeric x and y');
  }
  if (errors.length) return { agent: null, errors };
  return {
    errors,
    agent: {
      id: raw.id,
      name: raw.name,
      role: raw.role,
      character: raw.character,
      room: raw.room ?? null,            // home room id
      workstation: raw.workstation ?? null,
      spawn: raw.spawn ?? raw.id,         // AgentSpawns object name
      position: raw.position ?? null,     // overrides spawn when set
      state: raw.state ?? 'idle',
      task: raw.task ?? null,
      enabled: raw.enabled !== false,
      order: Number.isFinite(raw.order) ? raw.order : 100, // roster order; the first agent starts selected
    },
  };
}

export function loadAgentConfigs(list, warn = console.warn) {
  const seen = new Set();
  const agents = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const { agent, errors } = validateAgentConfig(raw);
    if (!agent) { warn(`agents.json: skipping ${raw?.id ?? 'entry'}: ${errors.join('; ')}`); continue; }
    if (seen.has(agent.id)) { warn(`agents.json: duplicate id "${agent.id}" skipped`); continue; }
    seen.add(agent.id);
    if (agent.enabled) agents.push(agent);
  }
  return agents;
}
