// The CVE board: slides in from the right. Lists what Bulma found, most urgent first,
// with links to the sources, and lets the person triage or dismiss each one.
// Everything shown came from public feeds: only textContent, only https links.
import { el, holdKeyboard, relativeTime, releaseFocus } from './dom.js';

const TABS = [['new', 'New'], ['triage', 'Triage'], ['dismissed', 'Dismissed']];
const EMPTY = {
  new: 'Nothing new. Bulma will post here when she finds something.',
  triage: 'Nothing to triage. Mark a CVE for triage and it moves here.',
  dismissed: 'Nothing dismissed.',
};
const ACTIONS = { // status -> [label, next status, class]
  new: [['Dismiss', 'dismissed', ''], ['Mark to triage', 'triage', 'primary']],
  triage: [['Back to new', 'new', ''], ['Dismiss', 'dismissed', '']],
  dismissed: [['Restore', 'new', '']],
};

export const severityOf = (cvss) => (cvss >= 9 ? 'critical' : cvss >= 7 ? 'high' : cvss >= 4 ? 'medium' : 'low');
const percent = (p) => (p >= 0.1 ? `${Math.round(p * 100)}%` : p >= 0.01 ? `${(p * 100).toFixed(1)}%` : '<1%');
const safeUrl = (url) => (/^https:\/\//.test(url ?? '') ? url : null);

/**
 * @param {HTMLElement} host
 * @param {HTMLButtonElement} toggle the top-bar button
 */
export function mountCveBoard(host, toggle, bus, client) {
  let data = null;      // { board, settings, scan }
  let online = false;
  let tab = 'new';
  let filter = '';
  let isOpen = false;
  let message = null;   // { text, warn }
  let pending = false;  // this page asked for a check

  const count = el('span', { className: 'count', hidden: true });
  toggle.append(count);
  const portrait = el('img', { className: 'cve-portrait', src: 'assets/characters/bulma/portrait.png', alt: '' });
  const statusLine = el('p', { className: 'cve-status', ariaLive: 'polite' });
  const closeBtn = el('button', { type: 'button', className: 'icon', textContent: '✕', title: 'Close (Esc)', ariaLabel: 'Close the CVE board' });
  const query = el('input', { type: 'text', maxLength: 80, placeholder: 'All topics, or e.g. Node.js', ariaLabel: 'What to check for' });
  const checkBtn = el('button', { type: 'submit', className: 'primary', textContent: 'Check now' });
  const form = el('form', { className: 'cve-check' }, query, checkBtn);
  const tabs = el('div', { className: 'cve-tabs' });
  const search = el('input', { type: 'search', placeholder: 'Filter this list', ariaLabel: 'Filter this list' });
  const list = el('ol', { className: 'cve-list' });
  const settingsBtn = el('button', { type: 'button', textContent: 'Query settings', onclick: () => bus.emit('admin:open', { section: 'bulma' }) });

  const box = el('section', { className: 'cve-board', inert: true },
    el('header', { className: 'cve-head' },
      portrait,
      el('div', {}, el('h2', { id: 'cve-title', textContent: 'CVE board' }), statusLine),
      closeBtn),
    form, tabs, search, list,
    el('footer', {}, settingsBtn));
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-labelledby', 'cve-title');
  host.append(box);

  function renderStatus() {
    const scan = data?.scan;
    checkBtn.disabled = !online || Boolean(scan?.running);
    checkBtn.textContent = scan?.running ? 'Checking…' : 'Check now';
    box.classList.toggle('scanning', Boolean(scan?.running));
    let text;
    let warn = false;
    if (!online) { text = 'Agent server offline: start it with npm run server.'; warn = true; }
    else if (message) ({ text, warn } = message);
    else if (scan?.running) text = scan.query ? `Bulma is checking for ${scan.query}…` : 'Bulma is checking her sources…';
    else if (scan?.last?.error) { text = `Last check failed: ${scan.last.error}`; warn = true; }
    else if (scan?.last) {
      const l = scan.last;
      const failed = (l.sources ?? []).filter((s) => !s.ok);
      text = `Checked ${relativeTime(l.checkedAt)}${l.query ? ` for ${l.query}` : ''}: ${l.found ? `${l.found} matched, ${l.added} new` : 'nothing matched'}.`;
      if (failed.length) { text += ` No answer from ${failed.map((s) => s.name).join(', ')}.`; warn = true; }
      if (scan.nextAt) text += ` Next check ${relativeTime(scan.nextAt)}.`;
      else if (!data.settings.enabled) text += ' Automatic checks are off.';
    } else text = 'No check yet.';
    statusLine.textContent = text;
    statusLine.classList.toggle('warn', warn);
  }

  function card(item) {
    const flags = el('div', { className: 'cve-flags' });
    if (item.exploited) flags.append(el('span', { className: 'flag exploited', textContent: 'Exploited now', title: 'Confirmed exploited (CISA)' }));
    else if (item.publicExploit) flags.append(el('span', { className: 'flag exploit', textContent: 'Public exploit' }));
    if (typeof item.epss === 'number') {
      flags.append(el('span', { className: `flag${item.epss >= (data.settings.minEpss ?? 0.1) ? ' exploit' : ''}`, textContent: `EPSS ${percent(item.epss)}`, title: 'Estimated chance of being exploited in the next 30 days' }));
    }
    for (const t of item.topics) flags.append(el('span', { className: 'flag topic', textContent: t }));

    const links = item.sources.filter((s) => safeUrl(s.url)).map((s) =>
      el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', textContent: `${s.name} ↗` }));
    const buttons = (ACTIONS[item.status] ?? []).map(([label, next, cls]) =>
      el('button', { type: 'button', className: cls, textContent: label, ariaLabel: `${label}: ${item.id}`, disabled: !online, onclick: () => mark(item, next) }));

    return el('li', { className: `cve-card sev-${severityOf(item.cvss)}` },
      el('div', { className: 'cve-score', title: item.vector ?? '' },
        el('b', { textContent: item.cvss.toFixed(1) }), el('small', { textContent: severityOf(item.cvss) })),
      el('div', { className: 'cve-body' },
        el('p', { className: 'cve-id' }, el('strong', { textContent: item.id }),
          el('span', { textContent: item.published ? new Date(item.published).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '' })),
        el('h3', { textContent: item.title }),
        flags,
        item.description && item.description !== item.title
          ? el('details', {}, el('summary', { textContent: 'Details' }), el('p', { textContent: item.description })) : null,
        el('div', { className: 'cve-links' }, ...links),
        el('div', { className: 'cve-actions' }, ...buttons)));
  }

  function renderList() {
    const items = data?.board ?? [];
    const of = (s) => items.filter((i) => i.status === s);
    const fresh = of('new').length;
    count.textContent = fresh > 99 ? '99+' : fresh;
    count.hidden = !fresh;
    toggle.classList.toggle('alert', of('new').some((i) => i.exploited));
    if (!isOpen) return;
    tabs.replaceChildren(...TABS.map(([id, label]) => {
      const b = el('button', { type: 'button', className: id === tab ? 'active' : '', textContent: `${label} (${of(id).length})`,
        onclick: () => { tab = id; list.scrollTop = 0; renderList(); tabs.querySelector('.active')?.focus(); } });
      b.setAttribute('aria-pressed', String(id === tab));
      return b;
    }));
    const needle = filter.toLowerCase();
    const shown = of(tab).filter((i) => !needle
      || [i.id, i.title, i.description, ...i.topics, ...i.products].join(' ').toLowerCase().includes(needle));
    const top = list.scrollTop;
    list.replaceChildren(...(shown.length ? shown.map(card)
      : [el('li', { className: 'cve-empty', textContent: needle ? 'No match in this list.' : tab === 'new' && data?.scan.running ? 'Bulma is looking…' : EMPTY[tab] })]));
    list.scrollTop = top;
  }

  const render = () => { renderStatus(); renderList(); };

  function open() {
    isOpen = true;
    box.inert = false;
    box.classList.add('open');
    toggle.setAttribute('aria-expanded', 'true');
    render();
  }
  function close() {
    isOpen = false;
    releaseFocus(box, bus);
    box.inert = true;
    box.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  }

  async function mark(item, status) {
    const reply = await client.cveMark(item.id, status);
    message = reply.ok ? null : { text: `Couldn't update ${item.id}: ${reply.error}`, warn: true };
    renderStatus();
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (checkBtn.disabled) return;
    message = null;
    pending = true;
    const reply = await client.cveScan(query.value.trim() || null);
    if (!reply.ok) { pending = false; message = { text: `Couldn't start the check: ${reply.error}`, warn: true }; renderStatus(); }
  });
  search.addEventListener('input', () => { filter = search.value.trim(); renderList(); });
  toggle.addEventListener('click', () => (isOpen ? close() : open()));
  closeBtn.addEventListener('click', () => { close(); toggle.focus(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); toggle.focus(); } });
  holdKeyboard(box, bus);

  bus.on('cve:open', open);
  bus.on('server:status', (s) => { online = s.online; if (!online) { message = null; pending = false; } render(); });
  bus.on('cve:updated', (next) => {
    const finished = data?.scan.running && !next.scan.running;
    data = next;
    if (finished) {
      message = null;
      // Something the person asked for (here or in her dialog) turned up: show it.
      const asked = pending || next.scan.last?.query;
      pending = false;
      if (asked && next.scan.last?.added && !next.scan.last.error) { tab = 'new'; if (!isOpen) open(); }
    }
    render();
  });
  setInterval(() => { if (isOpen) renderStatus(); }, 30000); // keep "5 min ago" true
  render();
  return { open, close };
}
