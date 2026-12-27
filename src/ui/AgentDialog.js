// The character dialog: opens when a character is clicked. Shows the portrait cut
// from the character's sprite atlas, the conversation with the agent (your tasks,
// its steps, its outcome), approval prompts, and a box to type the next task.
// DOM only: talks to the game through the bus and to the server through `client`.

const STATE_LABEL = {
  idle: 'Idle', walking: 'Walking', thinking: 'Thinking', working: 'Working',
  error: 'Error', charging: 'Powering up',
};
const STEP_ICON = { delegate: '⇢', plan: '☐', skill: '✦', tool: '▸' };
const PORTRAIT_SIZE = 144;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
};

const images = new Map();
function loadImage(url) {
  if (!images.has(url)) {
    images.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    }));
  }
  return images.get(url);
}

const money = (usd) => (typeof usd === 'number' && usd > 0 ? ` · $${usd.toFixed(usd < 0.1 ? 3 : 2)}` : '');
const seconds = (ms) => (typeof ms === 'number' ? ` · ${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s` : '');

/**
 * @param {HTMLElement} host element the dialog floats in (the game area)
 * @param {import('../core/EventBus.js').EventBus} bus
 * @param {import('../net/AgentServerClient.js').AgentServerClient} client
 */
export function mountAgentDialog(host, bus, client) {
  const agents = new Map();   // id -> office model (name, role, state)
  const server = new Map();   // id -> server status (ready, reason, busy, model, mock)
  const logs = new Map();     // id -> transcript entries
  const approvals = new Map(); // requestId -> { agentId, tool, summary }
  let online = false;
  let openId = null;
  let portrait = null;

  // ---- skeleton (built once, so typing is never interrupted by re-renders) ----
  const canvas = el('canvas', { className: 'portrait', width: PORTRAIT_SIZE, height: PORTRAIT_SIZE });
  const cardImg = el('img', { className: 'portrait-card', hidden: true, decoding: 'async' });
  const frame = el('div', { className: 'portrait-frame' }, canvas, cardImg);
  const nameEl = el('h2', { id: 'agent-dialog-name' });
  const roleEl = el('p', { className: 'role' });
  const badge = el('span', { className: 'badge' });
  const closeBtn = el('button', { type: 'button', className: 'icon', textContent: '✕', title: 'Close (Esc)', ariaLabel: 'Close' });
  const transcript = el('ol', { className: 'transcript', ariaLive: 'polite' });
  const approvalBox = el('div', { className: 'approvals' });
  const input = el('textarea', { rows: 2, maxLength: 8000, ariaLabel: 'Task' });
  const newBtn = el('button', { type: 'button', textContent: 'New chat', title: 'Forget the conversation; the next task starts fresh' });
  const stopBtn = el('button', { type: 'button', className: 'danger', textContent: 'Stop' });
  const sendBtn = el('button', { type: 'submit', className: 'primary', textContent: 'Send' });
  const status = el('p', { className: 'server-status' });
  const form = el('form', { className: 'task-form' }, input, el('div', { className: 'task-buttons' }, newBtn, stopBtn, sendBtn));

  const box = el('section', { className: 'agent-dialog', hidden: true },
    frame,
    el('div', { className: 'dialog-main' },
      el('header', { className: 'dialog-head' }, el('div', {}, nameEl, roleEl), badge, closeBtn),
      transcript, approvalBox, form, status));
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-labelledby', 'agent-dialog-name');
  host.append(box);

  // ---- conversation model ----
  const entries = (id) => { if (!logs.has(id)) logs.set(id, []); return logs.get(id); };
  const push = (id, entry) => { entries(id).push(entry); if (id === openId) renderTranscript(); };

  function onEvent(e) {
    const id = e.agent_id, d = e.data ?? {};
    const s = server.get(id) ?? {};
    switch (e.event) {
      case 'agent.started': server.set(id, { ...s, busy: true, task: d.task }); break;
      case 'agent.message': push(id, { kind: 'agent', text: d.text }); break;
      case 'agent.tool.started':
        push(id, { kind: 'step', step: d.kind ?? 'tool', tool: d.tool, text: d.summary, toolId: d.id, sub: d.subagent });
        break;
      case 'agent.tool.completed': {
        const step = entries(id).findLast((x) => x.kind === 'step' && x.toolId === d.id);
        if (step) { step.done = true; step.failed = d.ok === false; step.error = d.error; if (id === openId) renderTranscript(); }
        break;
      }
      case 'agent.completed':
        server.set(id, { ...s, busy: false, task: null });
        // On a Claude Code login the SDK's cost is an API-price estimate; the plan pays.
        push(id, { kind: 'result', text: d.result || '(no text)', meta: `Done${seconds(d.duration_ms)}${
          s.auth?.startsWith('local') ? (d.cost_usd ? ` · plan usage (≈$${d.cost_usd.toFixed(2)} at API prices)` : '') : money(d.cost_usd)}` });
        break;
      case 'agent.error':
        server.set(id, { ...s, busy: false, task: null });
        push(id, { kind: 'error', text: d.message });
        break;
      case 'agent.stopped':
        server.set(id, { ...s, busy: false, task: null });
        push(id, { kind: 'note', text: 'Stopped.' });
        break;
      default: break;
    }
    if (id === openId) renderControls();
  }

  // ---- rendering ----
  function renderTranscript() {
    const list = entries(openId);
    const items = list.map((x) => {
      if (x.kind === 'step') {
        const mark = x.failed ? '✗' : x.done ? '✓' : '…';
        return el('li', { className: `step step-${x.step}${x.failed ? ' failed' : ''}${x.sub ? ' sub' : ''}`, title: x.error ?? '' },
          el('span', { className: 'step-icon', textContent: STEP_ICON[x.step] ?? '▸' }),
          el('span', { className: 'step-tool', textContent: x.tool }),
          el('span', { className: 'step-text', textContent: x.text ?? '' }),
          el('span', { className: 'step-mark', textContent: mark }));
      }
      const who = { you: 'You', agent: agents.get(openId)?.name ?? openId, result: 'Outcome', error: 'Error', note: '' }[x.kind];
      return el('li', { className: `msg msg-${x.kind}` },
        who ? el('strong', { textContent: who }) : null,
        el('div', { className: 'msg-text', textContent: x.text }),
        x.meta ? el('small', { textContent: x.meta }) : null);
    });
    if (!items.length) {
      const name = agents.get(openId)?.name ?? 'This agent';
      items.push(el('li', { className: 'msg msg-note', textContent: `${name} is ready. Type a task below and press Enter.` }));
    }
    const atBottom = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 40;
    transcript.replaceChildren(...items);
    if (atBottom || list.at(-1)?.kind === 'you') transcript.scrollTop = transcript.scrollHeight;
  }

  function renderControls() {
    if (!openId) return;
    const a = agents.get(openId) ?? {};
    const s = server.get(openId);
    const state = a.state ?? 'idle';
    nameEl.textContent = a.name ?? openId;
    roleEl.textContent = a.role ?? '';
    badge.className = `badge state-${state}`;
    badge.textContent = STATE_LABEL[state] ?? state;

    const busy = Boolean(s?.busy);
    const ready = online && s?.ready;
    input.placeholder = `Give ${a.name ?? 'the agent'} a task…  (Enter to send, Shift+Enter for a new line)`;
    sendBtn.disabled = !ready || busy;
    stopBtn.hidden = !busy;
    newBtn.hidden = busy || !entries(openId).length;

    if (!online) status.textContent = 'Agent server offline: start it with npm run server (npm run server:mock for no model calls).';
    else if (!s) status.textContent = `${a.name ?? openId} has no runtime on the agent server.`;
    else if (!s.ready) status.textContent = `Can't run tasks: ${s.reason}`;
    else status.textContent = `${s.mock ? 'Mock runtime (no model calls)' : `${s.runtime}${s.model ? ` · ${s.model}` : ''}${s.auth ? ` · ${s.auth}` : ''}`}${busy ? ' · working…' : ''}`;
    status.className = `server-status${ready ? '' : ' warn'}`;

    const mine = [...approvals.entries()].filter(([, r]) => r.agentId === openId);
    approvalBox.replaceChildren(...mine.map(([requestId, r]) => el('div', { className: 'approval' },
      el('p', {},
        el('strong', { textContent: `${a.name ?? openId} wants to use ${r.tool}` }),
        r.summary ? el('code', { textContent: r.summary }) : null),
      el('div', { className: 'task-buttons' },
        el('button', { type: 'button', className: 'danger', textContent: 'Deny', onclick: () => answer(requestId, false) }),
        el('button', { type: 'button', className: 'primary', textContent: 'Allow once', onclick: () => answer(requestId, true) })))));
  }

  async function drawPortrait() {
    // A character card (character.json portrait.image) is shown whole as an <img>;
    // otherwise a crop of the sprite atlas is drawn on the canvas.
    const card = portrait?.kind === 'image';
    frame.classList.toggle('card', card);
    cardImg.hidden = !card;
    canvas.hidden = card;
    if (card) {
      cardImg.src = portrait.url;
      cardImg.alt = portrait.alt || `${agents.get(openId)?.name ?? openId} portrait`;
      return;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
    if (!portrait) return;
    try {
      const img = await loadImage(portrait.url);
      ctx.imageSmoothingEnabled = false; // pixel art stays crisp
      ctx.clearRect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
      ctx.drawImage(img, portrait.sx, portrait.sy, portrait.sw, portrait.sh, 0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
    } catch { /* no portrait: the frame stays empty */ }
  }

  // ---- actions ----
  function open(agentId, p) {
    openId = agentId;
    portrait = p ?? null;
    box.hidden = false;
    drawPortrait();
    renderTranscript();
    renderControls();
    input.focus();
  }

  function close() {
    openId = null;
    box.hidden = true;
    if (box.contains(document.activeElement)) document.activeElement.blur();
    bus.emit('ui:typing', false);
  }

  async function send() {
    const text = input.value.trim();
    if (!text || !openId || sendBtn.disabled) return;
    const id = openId;
    sendBtn.disabled = true;
    const reply = await client.task(id, text);
    if (reply.ok) {
      push(id, { kind: 'you', text });
      input.value = '';
    } else {
      push(id, { kind: 'error', text: reply.error });
    }
    renderControls();
  }

  async function answer(requestId, allow) {
    const reply = await client.answer(requestId, allow);
    if (!reply.ok) { approvals.delete(requestId); renderControls(); }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  closeBtn.addEventListener('click', close);
  stopBtn.addEventListener('click', () => openId && client.cancel(openId));
  newBtn.addEventListener('click', async () => {
    if (!openId) return;
    const reply = await client.reset(openId);
    if (reply.ok) { logs.set(openId, []); renderTranscript(); renderControls(); }
  });
  // Release the game's keyboard while focus is inside the dialog.
  box.addEventListener('focusin', () => bus.emit('ui:typing', true));
  box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) bus.emit('ui:typing', false); });

  // ---- bus ----
  bus.on('agent:open', ({ agentId, portrait: p }) => open(agentId, p));
  bus.on('agents:registered', (list) => { for (const a of list) agents.set(a.id, a); renderControls(); });
  bus.on('agent:updated', (a) => {
    const prev = agents.get(a.id);
    agents.set(a.id, a);
    if (a.id === openId && prev?.state !== a.state) renderControls();
  });
  bus.on('server:status', ({ online: on }) => { online = on; if (!on) approvals.clear(); renderControls(); });
  bus.on('server:agents', (list) => {
    for (const s of list) {
      server.set(s.id, s);
      for (const p of s.pending ?? []) approvals.set(p.requestId, { agentId: s.id, tool: p.tool, summary: p.summary });
    }
    renderControls();
  });
  bus.on('agent:event', onEvent);
  bus.on('agent:approval', ({ requestId, agentId, tool, summary }) => {
    approvals.set(requestId, { agentId, tool, summary });
    if (agentId !== openId) push(agentId, { kind: 'note', text: `Waiting for your approval to use ${tool}.` });
    renderControls();
  });
  bus.on('agent:approval-resolved', ({ requestId, agentId, allow, by }) => {
    const r = approvals.get(requestId);
    approvals.delete(requestId);
    if (r && by !== 'user') push(agentId, { kind: 'note', text: `${r.tool} request ${by === 'timeout' ? 'timed out' : 'was cancelled'}.` });
    else if (r) push(agentId, { kind: 'note', text: `${allow ? 'Allowed' : 'Denied'} ${r.tool}.` });
    renderControls();
  });

  return { open, close };
}
