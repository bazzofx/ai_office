// The report queue panel: what Elliot handed in, for the person to approve, and what Laboon
// has written up since.
// Slides in from the right like the CVE board, and sits beside it when both are open.
// Texts can come from a tested site: only textContent.
import { el, holdKeyboard, relativeTime, releaseFocus } from './dom.js';

const TABS = [ // [id, label, statuses]
  ['review', 'Needs you', ['review', 'returned']], ['queue', 'Writing', ['queued', 'writing', 'failed']], ['done', 'Reports', ['done']], ['archived', 'Archived', ['archived']],
];
const EMPTY = {
  review: 'Nothing needs you. When Elliot finishes a job he sends it here.',
  queue: 'Nothing being written. Approve a request and Laboon picks it up.',
  done: 'No reports yet.',
  archived: 'Nothing archived.',
};
const STATUS = { review: 'Approve?', returned: 'Questions', queued: 'Next up', writing: 'Writing', failed: 'Failed', done: 'Ready', archived: 'Archived' };
const ACTIONS = { // status -> [label, action, class]
  review: [['Archive', 'archive', ''], ['Approve', 'approve', 'primary']],
  returned: [['Archive', 'archive', ''], ['Write as it is', 'write', ''], ['Ask the tester', 'ask', 'primary']],
  queued: [['Archive', 'archive', '']],
  failed: [['Archive', 'archive', ''], ['Try again', 'write', 'primary']],
  done: [['Archive', 'archive', ''], ['Write again', 'write', '']],
  archived: [['Restore', 'restore', '']],
};
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

/** "2 high", "1 medium": one flag per severity that occurs, worst first. */
export const severityCounts = (findings) => SEVERITIES
  .map((s) => [s, findings.filter((f) => f.severity === s).length]).filter(([, n]) => n);

export function mountReportQueue(host, toggle, bus, client) {
  let data = null;     // { blocked, items }
  let online = false;
  let tab = 'review';
  let isOpen = false;
  let message = null;
  const expanded = new Set(); // ids whose hand-over is open, kept across updates
  const handovers = new Map(); // id and revision -> full request

  const count = el('span', { className: 'count', hidden: true });
  toggle.append(count);
  const statusLine = el('p', { className: 'cve-status', ariaLive: 'polite' });
  const closeBtn = el('button', { type: 'button', className: 'icon', textContent: '✕', title: 'Close (Esc)', ariaLabel: 'Close the report queue' });
  const tabs = el('div', { className: 'cve-tabs' });
  const list = el('ol', { className: 'cve-list' });
  const box = el('section', { className: 'cve-board report-board', inert: true },
    el('header', { className: 'cve-head' },
      el('img', { className: 'cve-portrait', src: 'assets/characters/laboon/portrait.png', alt: '' }),
      el('div', {}, el('h2', { id: 'report-title', textContent: 'Report queue' }), statusLine),
      closeBtn),
    tabs, list);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-labelledby', 'report-title');
  host.append(box);

  const items = () => data?.items ?? [];
  const inTab = (id) => items().filter((i) => TABS.find(([t]) => t === id)[2].includes(i.status));

  function renderStatus() {
    const writing = items().find((i) => i.status === 'writing');
    const waiting = inTab('queue').filter((i) => i.status === 'queued').length;
    const toApprove = inTab('review').length;
    let text = toApprove ? `${toApprove} waiting for you.` : 'Laboon is free.';
    let warn = false;
    if (!online) { text = 'Agent server offline: start it with npm run server.'; warn = true; }
    else if (message) { text = message; warn = true; }
    else if (data?.blocked) { text = `Laboon can't write right now: ${data.blocked}`; warn = true; }
    else if (writing) text = `Laboon is writing ${writing.id}.${waiting ? ` ${waiting} more approved.` : ''}`;
    else if (waiting) text = `${waiting} approved, waiting until Laboon is free.`;
    statusLine.textContent = text;
    statusLine.classList.toggle('warn', warn);
    box.classList.toggle('scanning', Boolean(online && writing));
  }

  /** The hand-over behind a card: loaded when first opened, evidence included. */
  function handover(item) {
    const body = el('div', { className: 'handover' });
    const key = `${item.id}:${item.revision}`; // answers to her questions make a new revision
    const fill = async () => {
      if (!handovers.has(key)) {
        body.textContent = 'Loading…';
        const reply = await client.reportRead(item.id);
        if (!reply.ok) { body.textContent = `Couldn't load it: ${reply.error}`; return; }
        handovers.set(key, reply.request);
      }
      const r = handovers.get(key);
      const row = (label, value, cls = '') => (value ? el('div', {}, el('h4', { textContent: label }), el('p', { className: cls, textContent: value })) : null);
      body.replaceChildren(...[
        row('Summary', r.summary), row('Authorisation', r.authorisation ?? 'Not given'), row('Scope', r.scope), row('Method', r.method),
        ...r.findings.map((f) => el('section', { className: 'handover-finding' },
          el('h3', { textContent: `${f.ref} ${f.title}` }),
          el('p', { className: 'report-target', textContent: [f.severity, f.status, f.affected, f.cvss].filter(Boolean).join(' · ') }),
          row('Evidence', f.evidence, 'verbatim'), row('Steps to reproduce', f.reproduce, 'verbatim'), row('Impact', f.impact), row('Fix', f.fix))),
        row('Not tested', r.not_tested)].filter(Boolean));
    };
    const box = el('details', { open: expanded.has(item.id) }, el('summary', { textContent: `Read ${item.from}'s hand-over` }), body);
    box.addEventListener('toggle', () => {
      if (box.open) { expanded.add(item.id); if (!body.hasChildNodes()) fill(); } else expanded.delete(item.id);
    });
    if (box.open) fill();
    return box;
  }

  function questions(item) {
    if (item.status !== 'returned') return null;
    return el('div', { className: 'handover' },
      el('h4', { textContent: item.askedAt ? `Laboon's questions (${item.from} was asked ${relativeTime(item.askedAt)})` : "Laboon's questions" }),
      ...item.questions.map((q) => el('p', { textContent: `${q.ref ? `${q.ref}: ` : ''}${q.question}` })));
  }

  function card(item) {
    const flags = el('div', { className: 'cve-flags' },
      ...severityCounts(item.findings).map(([s, n]) => el('span', { className: `flag sev sev-${s}`, textContent: `${n} ${s}` })));
    if (!item.findings.length) flags.append(el('span', { className: 'flag', textContent: 'No findings' }));
    const url = `/api/reports/${encodeURIComponent(item.id)}`;
    const links = item.hasReport ? el('div', { className: 'cve-links' },
      el('a', { href: url, target: '_blank', rel: 'noopener', className: 'primary', textContent: 'Open report ↗', ariaLabel: `Open report ${item.id}` }),
      el('a', { href: `${url}?download`, download: '', textContent: 'Download', ariaLabel: `Download report ${item.id}` })) : null;
    const buttons = (ACTIONS[item.status] ?? []).map(([label, action, cls]) =>
      el('button', { type: 'button', className: cls, textContent: label, ariaLabel: `${label}: ${item.id}`, disabled: !online, onclick: () => act(item, action) }));
    return el('li', { className: `cve-card report-card st-${item.status}` },
      el('div', { className: 'report-status', textContent: STATUS[item.status] }),
      el('div', { className: 'cve-body' },
        el('p', { className: 'cve-id' }, el('strong', { textContent: item.id }),
          el('span', { textContent: item.writtenAt ? `written ${relativeTime(item.writtenAt)}` : `from ${item.from}, ${relativeTime(item.createdAt)}` })),
        el('h3', { textContent: item.title }),
        el('p', { className: 'report-target', textContent: item.target }),
        flags,
        questions(item),
        handover(item),
        item.error ? el('p', { className: 'report-error', textContent: item.error }) : null,
        links,
        el('div', { className: 'cve-actions' }, ...buttons)));
  }

  function renderList() {
    const todo = inTab('review').length + items().filter((i) => i.status === 'failed').length; // needs the person
    count.textContent = todo > 99 ? '99+' : todo;
    count.hidden = !todo;
    toggle.classList.toggle('alert', items().some((i) => i.status === 'failed'));
    if (!isOpen) return;
    tabs.replaceChildren(...TABS.map(([id, label]) => {
      const b = el('button', { type: 'button', className: id === tab ? 'active' : '', textContent: `${label} (${inTab(id).length})`,
        onclick: () => { tab = id; list.scrollTop = 0; renderList(); tabs.querySelector('.active')?.focus(); } });
      b.setAttribute('aria-pressed', String(id === tab));
      return b;
    }));
    const shown = inTab(tab);
    const top = list.scrollTop;
    list.replaceChildren(...(shown.length ? shown.map(card) : [el('li', { className: 'cve-empty', textContent: EMPTY[tab] })]));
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

  async function act(item, action) {
    const reply = await client.reportAct(item.id, action);
    message = reply.ok ? null : `Couldn't update ${item.id}: ${reply.error}`;
    // Follow what she is about to write, unless there is more to approve.
    if (reply.ok && (action === 'write' || (action === 'approve' && !inTab('review').length))) tab = 'queue';
    render();
  }

  toggle.addEventListener('click', () => (isOpen ? close() : open()));
  closeBtn.addEventListener('click', () => { close(); toggle.focus(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); toggle.focus(); } });
  holdKeyboard(box, bus);

  bus.on('server:status', (s) => { online = s.online; message = null; render(); });
  bus.on('reports:updated', (next) => {
    // Follow a report that has just been finished from the queue to the finished list.
    const wasWriting = items().find((i) => i.status === 'writing')?.id;
    data = next;
    if (isOpen && tab === 'queue' && !inTab('queue').length && inTab('done').some((i) => i.id === wasWriting)) tab = 'done';
    render();
  });
  setInterval(() => { if (isOpen) renderStatus(); }, 30000);
  render();
  return { open, close };
}
