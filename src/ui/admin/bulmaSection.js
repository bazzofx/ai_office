// Admin section "Bulma": which sources she uses, how often she checks, and what is
// worth posting to the CVE board. Edits a draft; Save sends it to the server, which validates it.
import { CVE_INTERVALS, CVE_SOURCES, defaultCveSettings, validateCveSettings } from '../../../shared/cveSettings.js';
import { el } from '../dom.js';

const copy = (v) => JSON.parse(JSON.stringify(v));

export function bulmaSection(bus, client) {
  let saved = null;   // settings on the server
  let scan = null;
  let draft = null;
  let online = false;

  const body = el('div', { className: 'admin-fields' });
  const note = el('p', { className: 'admin-note', role: 'status' });
  const saveBtn = el('button', { type: 'submit', className: 'primary', textContent: 'Save settings' });
  const resetBtn = el('button', { type: 'button', textContent: 'Restore defaults', title: 'Fill in the defaults; nothing changes until you save' });
  const root = el('form', { className: 'admin-section', noValidate: true },
    el('header', {},
      el('h3', { textContent: 'Bulma query settings' }),
      el('p', { textContent: 'Where Bulma looks for CVEs, how often, and what goes on the board. Checks run a local Python script on free public feeds: no API keys, no AI usage.' })),
    body,
    el('footer', {}, note, resetBtn, saveBtn));

  const say = (text, kind = '') => { note.textContent = text; note.className = `admin-note ${kind}`; };
  const isDirty = () => Boolean(draft && saved && JSON.stringify(draft) !== JSON.stringify(saved));
  function changed() {
    saveBtn.disabled = !online || !isDirty();
    if (!online) say('Agent server offline: start it with npm run server.', 'warn');
    else say(isDirty() ? 'Unsaved changes' : '');
  }

  const check = (label, about, on, set, extra = null) => el('label', { className: 'admin-check' },
    el('input', { type: 'checkbox', checked: on, onchange: (e) => { set(e.target.checked); changed(); } }),
    el('span', {}, el('b', { textContent: label }), about ? el('small', { textContent: about }) : null, extra));

  const number = (label, about, key, { min, max, step, scale = 1 }) => el('label', { className: 'admin-field' },
    el('b', { textContent: label }),
    el('input', { type: 'number', min, max, step, value: Math.round(draft[key] * scale * 100) / 100,
      oninput: (e) => { draft[key] = e.target.value === '' ? null : Number(e.target.value) / scale; changed(); } }),
    el('small', { textContent: about }));

  const text = (value, label, set, props = {}) => el('input', { type: 'text', value, ariaLabel: label, ...props,
    oninput: (e) => { set(e.target.value); changed(); } });

  const group = (title, ...children) => el('fieldset', {}, el('legend', { textContent: title }), ...children);

  function sourceState(id) {
    const s = scan?.last?.sources?.find((x) => x.id === id);
    if (!s) return null;
    return el('small', { className: s.ok ? 'ok' : 'warn', textContent: s.ok ? `Last check: ${s.count} CVEs read` : `Last check failed: ${s.error}` });
  }

  function render() {
    if (!draft) { body.replaceChildren(el('p', { className: 'muted', textContent: 'Waiting for the agent server…' })); changed(); return; }
    const frequency = el('select', { onchange: (e) => { draft.intervalMinutes = Number(e.target.value); changed(); } },
      ...CVE_INTERVALS.map(([m, label]) => el('option', { value: m, textContent: label, selected: m === draft.intervalMinutes })));

    const remove = (list, i, what) => el('button', { type: 'button', className: 'icon', textContent: '✕', title: `Remove ${what}`, ariaLabel: `Remove ${what}`,
      onclick: () => { list.splice(i, 1); render(); } });

    body.replaceChildren(
      group('Schedule',
        check('Check automatically', 'While the agent server is running', draft.enabled, (v) => { draft.enabled = v; }),
        el('label', { className: 'admin-field' }, el('b', { textContent: 'How often' }), frequency)),

      group('What goes on the board',
        el('div', { className: 'admin-grid' },
          number('Lowest CVSS score', '7.0 is where "high" starts, 9.0 is critical', 'minCvss', { min: 0, max: 10, step: 0.1 }),
          number('Likely exploited from (%)', 'EPSS chance that counts as likely to be exploited', 'minEpss', { min: 0, max: 100, step: 1, scale: 100 }),
          number('Look back (days)', 'Published, or first seen exploited, within this time', 'lookbackDays', { min: 1, max: 90, step: 1 }),
          number('Most results per check', 'The most urgent ones are kept', 'maxResults', { min: 5, max: 100, step: 1 })),
        check('Include high-attention CVEs outside my topics', 'Exploited now or likely to be; at most a third of each check', draft.includeTrending, (v) => { draft.includeTrending = v; }),
        check('Only likely exploited', 'Skip CVEs with no known exploit and a low exploit chance', draft.onlyLikelyExploited, (v) => { draft.onlyLikelyExploited = v; })),

      group('Topics',
        el('p', { className: 'muted', textContent: 'A CVE belongs to a topic when a keyword appears in its title, product or description. Separate keywords with commas.' }),
        ...draft.topics.map((t, i) => el('div', { className: 'admin-row' },
          el('input', { type: 'checkbox', checked: t.enabled, ariaLabel: `Use topic ${t.name}`, onchange: (e) => { t.enabled = e.target.checked; changed(); } }),
          text(t.name, 'Topic name', (v) => { t.name = v; }, { className: 'narrow', placeholder: 'Name', maxLength: 60 }),
          text(t.keywords.join(', '), `Keywords for ${t.name || 'this topic'}`, (v) => { t.keywords = v.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean); }, { placeholder: 'keyword, keyword' }),
          remove(draft.topics, i, `topic ${t.name}`))),
        el('button', { type: 'button', textContent: 'Add topic', onclick: () => { draft.topics.push({ name: '', keywords: [], enabled: true }); render(); } })),

      group('Sources',
        el('div', { className: 'admin-sources' }, ...CVE_SOURCES.map((s) =>
          check(s.name, s.about, draft.sources[s.id], (v) => { draft.sources[s.id] = v; }, sourceState(s.id))))),

      group('Your own feeds',
        el('p', { className: 'muted', textContent: 'Any public RSS or Atom feed that mentions CVE ids. Scores are looked up from the official CVE records.' }),
        ...draft.customFeeds.map((f, i) => el('div', { className: 'admin-row' },
          el('input', { type: 'checkbox', checked: f.enabled, ariaLabel: `Use feed ${f.name}`, onchange: (e) => { f.enabled = e.target.checked; changed(); } }),
          text(f.name, 'Feed name', (v) => { f.name = v; }, { className: 'narrow', placeholder: 'Name', maxLength: 60 }),
          text(f.url, 'Feed address', (v) => { f.url = v; }, { placeholder: 'https://example.com/feed.xml', type: 'url' }),
          remove(draft.customFeeds, i, `feed ${f.name}`),
          sourceState(`feed:${f.url}`))),
        el('button', { type: 'button', textContent: 'Add feed', onclick: () => { draft.customFeeds.push({ name: '', url: '', enabled: true }); render(); } })),
    );
    changed();
  }

  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saveBtn.disabled) return;
    const { settings, errors } = validateCveSettings(draft);
    if (!settings) { say(`Not saved: ${errors.join('; ')}.`, 'warn'); return; }
    saveBtn.disabled = true;
    const reply = await client.cveSettings(settings);
    if (!reply.ok) { changed(); say(`Not saved: ${reply.error}`, 'warn'); return; }
    saved = settings;
    draft = copy(settings);
    render();
    say('Saved. The next check uses these settings.', 'ok');
  });
  resetBtn.addEventListener('click', () => { draft = defaultCveSettings(); render(); });

  bus.on('server:status', (s) => { online = s.online; changed(); });
  bus.on('cve:updated', (c) => {
    const dirty = isDirty();
    const same = JSON.stringify(saved) === JSON.stringify(c.settings);
    saved = c.settings;
    scan = c.scan;
    if (!dirty && !same) { draft = copy(saved); render(); } // never overwrite edits in progress
  });

  return { id: 'bulma', name: 'Bulma', about: 'CVE query settings', root, onOpen: () => { if (!isDirty()) draft = saved ? copy(saved) : null; render(); } };
}
