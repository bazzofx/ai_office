// Tiny event emitter: the only connection between the game, the agent model and the DOM UI.
//
// Events:
//   agents:registered  [agentModel]            agent list is known
//   office:ready       { places }              map loaded; places agents can walk to
//   agent:updated      agentModel              state/room/task/place/auto changed
//   agent:activity     { agentId, text, time, level }
//   agent:command      { agentId, type, value } UI -> game ('goto' | 'action' | 'auto' | 'state')
//   debug:toggled      boolean
//   agent:open-request { agentId }             UI asks the game to open an agent's dialog
//   agent:open         { agentId, portrait }   game -> dialog (portrait: atlas url + crop)
//   ui:typing          boolean                 focus is in a text field: game releases the keyboard
//   server:status      { online }              agent server link (src/net/AgentServerClient.js)
//   server:agents      [status]                what the server can run, per agent
//   agent:selected     { agentId, special }    the character that is steered changed
//   cve:updated        { board, settings, scan }  CVE board state from the server
//   cve:open / admin:open                      open the CVE board / the Admin panel
//   reports:updated    { blocked, items }      report queue from the server
//   agent:event        shared/agentEvents.js event from the server
//   agent:approval     { requestId, agentId, tool, summary }   an agent asks to use a tool
//   agent:approval-resolved { requestId, agentId, allow, by }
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
