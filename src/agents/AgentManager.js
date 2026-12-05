// Owns the agent models (plain data) and announces changes on the bus.
// The game reports what characters do; later the Agent State Manager (Phase 3)
// will drive the same models from backend events. The UI only reads models.

export const AGENT_STATES = ['idle', 'walking', 'thinking', 'working', 'error'];

const MAX_HISTORY = 100;

const ACTIVITY_TEXT = {
  thinking: 'is thinking',
  working: 'started working',
  error: 'hit an error',
  charging: 'is powering up',
};

export class AgentManager {
  constructor(bus, now = () => Date.now()) {
    this.bus = bus;
    this.now = now;
    this.agents = new Map();
  }

  register(configs) {
    for (const c of configs) {
      this.agents.set(c.id, {
        id: c.id, name: c.name, role: c.role, character: c.character,
        homeRoom: c.room, state: c.state, task: c.task, room: null, place: null,
        auto: false, history: [],
      });
    }
    this.bus.emit('agents:registered', this.list());
  }

  list() { return [...this.agents.values()]; }

  get(id) { return this.agents.get(id) ?? null; }

  /**
   * Merge changes into an agent. Emits agent:updated only when something changed,
   * plus an activity entry for meaningful changes (room entered, action started, arrival).
   * @param {{state?, room?: {id,name}|null, place?: string|null, task?, auto?}} changes
   */
  update(id, changes) {
    const a = this.agents.get(id);
    if (!a) return;
    let changed = false;
    const set = (key, value) => { if (value !== undefined && a[key] !== value) { const old = a[key]; a[key] = value; changed = true; return old; } return undefined; };

    if (changes.room !== undefined) {
      const roomName = changes.room?.name ?? null;
      if ((a.room?.name ?? null) !== roomName) {
        a.room = changes.room ? { id: changes.room.id, name: changes.room.name } : null;
        changed = true;
        if (roomName) this.log(id, `entered ${roomName}`);
      }
    }
    if (set('state', changes.state) !== undefined && ACTIVITY_TEXT[a.state]) this.log(id, ACTIVITY_TEXT[a.state]);
    if (set('place', changes.place) !== undefined && a.place) this.log(id, `arrived at ${a.place}`);
    if (set('task', changes.task) !== undefined && a.task) this.log(id, `task: ${a.task}`);
    set('auto', changes.auto);

    if (changed) this.bus.emit('agent:updated', { ...a });
  }

  log(id, text, level = 'info') {
    const a = this.agents.get(id);
    if (!a) return;
    const entry = { agentId: id, name: a.name, text, level, time: this.now() };
    a.history.push(entry);
    if (a.history.length > MAX_HISTORY) a.history.shift();
    this.bus.emit('agent:activity', entry);
  }
}
