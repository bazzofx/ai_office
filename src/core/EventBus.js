// Tiny event emitter: the only connection between the game, the agent model and the DOM UI.
//
// Events:
//   agents:registered  [agentModel]            agent list is known
//   office:ready       { places }              map loaded; places agents can walk to
//   agent:updated      agentModel              state/room/task/place/auto changed
//   agent:activity     { agentId, text, time, level }
//   agent:command      { agentId, type, value } UI -> game ('goto' | 'action' | 'auto')
//   debug:toggled      boolean
export class EventBus {
  constructor() { this.handlers = new Map(); }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(fn);
    return () => this.off(event, fn);
  }

  off(event, fn) { this.handlers.get(event)?.delete(fn); }

  emit(event, payload) {
    for (const fn of [...(this.handlers.get(event) ?? [])]) {
      try { fn(payload); } catch (err) { console.error(`EventBus handler for "${event}" failed`, err); }
    }
  }
}
