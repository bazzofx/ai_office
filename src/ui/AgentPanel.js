// Sidebar card for the steered agent: identity, state, room, task, and controls.
// Reads agent models from bus events; sends user intent back as agent:command.

const STATE_LABEL = {
  idle: 'Idle', walking: 'Walking', thinking: 'Thinking', working: 'Working',
  error: 'Error', charging: 'Powering up',
};

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export function mountAgentPanel(root, bus) {
  let agent = null;
  let places = [];
  let special = null;
  let debugOn = false;

  root.replaceChildren(el('p', { className: 'muted', textContent: 'Loading agents…' }));

  const send = (type, value) => bus.emit('agent:command', { agentId: agent?.id, type, value });
  const button = (label, onClick, extra = {}) =>
    el('button', { type: 'button', textContent: label, onclick: (e) => { onClick(); e.currentTarget.blur(); }, ...extra });

  function render() {
    if (!agent) return;
    const state = agent.state ?? 'idle';
    const placeButtons = places.map((p) =>
      button(p.name, () => send('goto', p.name), { className: p.name === agent.place ? 'chip active' : 'chip' }));

    root.replaceChildren(
      el('div', { className: 'agent-head' },
        el('div', {},
          el('h2', { textContent: agent.name }),
          el('p', { className: 'role', textContent: agent.role })),
        el('span', { className: `badge state-${state}`, textContent: STATE_LABEL[state] ?? state })),
      el('dl', { className: 'facts' },
        el('dt', { textContent: 'Room' }), el('dd', { textContent: agent.room?.name ?? '—' }),
        el('dt', { textContent: 'Task' }), el('dd', { textContent: agent.task ?? 'No task assigned' }),
        el('dt', { textContent: 'At' }), el('dd', { textContent: agent.place ?? 'on the floor' })),
      el('div', { className: 'actions' },
        button('Give a task…', () => bus.emit('agent:open-request', { agentId: agent.id }), { className: 'primary' }),
        button('Think (T)', () => send('action', 'thinking'), { className: state === 'thinking' ? 'active' : '' }),
        ...(special ? [button('Power up (C)', () => send('action', special), { className: state === special ? 'active' : '' })] : []),
        button('Auto roam', () => send('auto', !agent.auto), { className: agent.auto ? 'active' : '', ariaPressed: String(agent.auto) }),
        button('Debug (G)', () => bus.emit('debug:set', !debugOn), { className: debugOn ? 'active' : '' })),
      el('h3', { textContent: 'Go to' }),
      el('div', { className: 'places' }, ...placeButtons),
    );
  }

  const agents = new Map();
  bus.on('agents:registered', (list) => {
    for (const a of list) agents.set(a.id, a);
    agent = list[0] ? { ...list[0] } : null;
    render();
  });
  bus.on('agent:selected', (s) => { agent = agents.get(s.agentId) ?? agent; special = s.special; render(); });
  bus.on('office:ready', (info) => { places = info.places; special = info.special; render(); });
  bus.on('agent:updated', (a) => { agents.set(a.id, a); if (a.id === agent?.id) { agent = a; render(); } });
  bus.on('debug:toggled', (on) => { debugOn = on; render(); });
}
