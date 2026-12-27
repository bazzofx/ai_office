// Admin section "Elliot's model": pick the provider and model Elliot runs on —
// Claude (default), DeepSeek, OpenRouter or a local Ollama model. The server keeps the
// API keys (in .env); this panel only chooses provider and model. Edits a draft; Save
// sends the whole overrides map so other agents' choices are untouched.
import { el } from '../dom.js';

const AGENT = 'elliot';

export function elliotModelSection(bus, client) {
  let snap = null;    // { overrides, providers, keys } from the server
  let draft = null;   // { provider, model, host } for Elliot
  let online = false;
  let ollama = { list: null, note: '' }; // models fetched from the local Ollama

  const body = el('div', { className: 'admin-fields' });
  const note = el('p', { className: 'admin-note', role: 'status' });
  const saveBtn = el('button', { type: 'submit', className: 'primary', textContent: 'Save' });
  const resetBtn = el('button', { type: 'button', textContent: 'Back to Claude', title: 'Run Elliot on the default Claude model' });
  const root = el('form', { className: 'admin-section admin-models', noValidate: true },
    el('header', {},
      el('h3', { textContent: "Elliot's model" }),
      el('p', { textContent: 'Which AI model Elliot runs on. His tools, skills and approvals stay the same — only the model behind him changes. Restart the agent server after adding a key to .env.' })),
    body,
    el('footer', {}, note, resetBtn, saveBtn));

  const providerOf = (id) => snap?.providers?.[id];
  const fromDraft = () => {
    const p = draft.provider;
    if (p === 'claude') return { provider: 'claude', ...(draft.model ? { model: draft.model } : {}) };
    const o = { provider: p, model: (draft.model || '').trim() };
    if (p === 'ollama' && draft.host) o.host = draft.host.trim();
    return o;
  };
  const current = () => snap?.overrides?.[AGENT] ?? null;
  const isDirty = () => JSON.stringify(fromDraft()) !== JSON.stringify(current() ?? { provider: 'claude' });

  const say = (text, kind = '') => { note.textContent = text; note.className = `admin-note ${kind}`; };
  function changed() {
    const p = providerOf(draft.provider);
    const needsModel = draft.provider !== 'claude' && !(draft.model || '').trim();
    saveBtn.disabled = !online || !isDirty() || needsModel;
    if (!online) say('Agent server offline: start it with npm run server.', 'warn');
    else if (needsModel) say('Choose or type a model name.', 'warn');
    else if (p?.keyEnv && !snap.keys[draft.provider]) say(`Needs ${p.keyEnv} in .env, then restart the agent server. You can still save the choice.`, 'warn');
    else say(isDirty() ? 'Unsaved changes' : '');
  }

  const field = (label, control, hint) => el('label', { className: 'admin-field' },
    el('b', { textContent: label }), control, hint ? el('small', { textContent: hint }) : null);

  function render() {
    if (!draft || !snap) { body.replaceChildren(el('p', { className: 'muted', textContent: 'Waiting for the agent server…' })); changed(); return; }
    const p = providerOf(draft.provider);
    const rows = [];

    rows.push(field('Provider',
      el('select', { onchange: (e) => { draft.provider = e.target.value; draft.model = ''; ollama = { list: null, note: '' }; render(); } },
        ...Object.entries(snap.providers).map(([id, pr]) => el('option', { value: id, textContent: pr.name, selected: id === draft.provider }))),
      p?.about));

    if (draft.provider === 'ollama') {
      rows.push(field('Ollama address',
        el('input', { type: 'text', value: draft.host || p.defaultHost || '', placeholder: p.defaultHost,
          oninput: (e) => { draft.host = e.target.value; changed(); } }),
        'Where your Ollama server runs (Ollama 0.14+).'));
    }

    // Model: a dropdown of suggestions, free text when the provider allows any id.
    const options = (ollama.list ?? p?.models ?? []);
    if (p?.freeModel) {
      const listId = `models-${draft.provider}`;
      rows.push(field('Model',
        el('span', { className: 'admin-inline' },
          el('input', { type: 'text', value: draft.model, list: listId, placeholder: options[0] || 'model name',
            oninput: (e) => { draft.model = e.target.value; changed(); } }),
          draft.provider === 'ollama'
            ? el('button', { type: 'button', textContent: ollama.list ? 'Refresh' : 'List local models',
                onclick: fetchOllama })
            : null),
        el('datalist', { id: listId }, ...options.map((m) => el('option', { value: m })))));
      if (ollama.note) rows.push(el('small', { className: 'admin-note warn', textContent: ollama.note }));
    } else {
      const models = options.length ? options : ['(default)'];
      rows.push(field('Model',
        el('select', { onchange: (e) => { draft.model = e.target.value === '(default)' ? '' : e.target.value; changed(); } },
          ...(draft.provider === 'claude' ? [el('option', { value: '(default)', textContent: 'Default', selected: !draft.model })] : []),
          ...models.filter((m) => m !== '(default)').map((m) => el('option', { value: m, textContent: m, selected: m === draft.model }))),
        draft.provider === 'claude' ? "Leave on Default to use the agent's own model." : null));
    }

    const keyEnv = p?.keyEnv;
    if (keyEnv) {
      const has = snap.keys[draft.provider];
      rows.push(el('p', { className: `admin-note ${has ? 'ok' : 'warn'}` },
        el('b', { textContent: `${keyEnv}: ` }), el('span', { textContent: has ? 'set in .env' : 'not set — add it to .env and restart the server' })));
    }

    body.replaceChildren(...rows);
    changed();
  }

  async function fetchOllama() {
    ollama = { list: null, note: 'Looking for local models…' }; render();
    const r = await client.ollamaModels(draft.host || providerOf('ollama')?.defaultHost);
    ollama = r.ok ? { list: r.models, note: r.models.length ? '' : 'No models found. Pull one with `ollama pull <name>`.' }
                  : { list: null, note: r.error };
    render();
  }

  function load(s) {
    snap = s;
    const o = s.overrides?.[AGENT];
    if (!draft) draft = { provider: o?.provider ?? 'claude', model: o?.model ?? '', host: o?.host ?? '' };
    render();
  }

  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saveBtn.disabled) return;
    const overrides = { ...(snap.overrides ?? {}) };
    const entry = fromDraft();
    if (entry.provider === 'claude' && !entry.model) delete overrides[AGENT]; // true default
    else overrides[AGENT] = entry;
    saveBtn.disabled = true;
    const reply = await client.modelSettings({ overrides });
    say(reply.ok ? 'Saved. New tasks use it (same conversation keeps its model until New chat).' : reply.error, reply.ok ? 'ok' : 'warn');
  });
  resetBtn.addEventListener('click', () => { draft = { provider: 'claude', model: '', host: '' }; render(); });

  bus.on('models:updated', load);
  bus.on('server:status', ({ online: on }) => { online = on; changed(); });

  return { id: 'elliot-model', name: "Elliot's model", about: 'Provider & model', root, onOpen: () => render() };
}
