// Renders a finished report as one self-contained HTML file in the Cyber Samurai format:
// public/reference/global_report.css and cyber_samurai_banner.jpg are built in, so the file
// can be sent to someone as it is. Both are read on every render: edit the CSS there.
// All text is escaped: evidence contains whatever a tested site returned.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const REFERENCE = new URL('../../public/reference/', import.meta.url);
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
export const FINDING_STATUSES = ['confirmed', 'unconfirmed'];
export const REPORT_KINDS = {
  pentest: 'Penetration test', scan: 'Vulnerability scan', review: 'Code and configuration review', recon: 'Reconnaissance', other: 'Report',
};
const LOOK = { // severity -> badge class, card class, colour variable
  critical: ['badge-red', 'card-red', '--color-critical'],
  high: ['badge-red', 'card-red', '--color-critical'],
  medium: ['badge-yellow', 'card-orange', '--color-warning'],
  low: ['badge-blue', 'card-blue', '--color-info'],
  info: ['badge-blue', 'card-blue', '--color-info'],
  none: ['badge-green', 'card-green', '--color-pass'],
};

const PRINT_JS = "document.getElementById('print').addEventListener('click',function(){window.print()});";
/** Nothing loads from elsewhere and only the print button's script runs. */
export const REPORT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; "
  + `script-src 'sha256-${createHash('sha256').update(PRINT_JS).digest('base64')}'; base-uri 'none'; form-action 'none'`;

// What the shared stylesheet doesn't cover: finding details and printing.
const EXTRA_CSS = `
.header-bar { flex-wrap: wrap; gap: 12px; }
.score-num { color: var(--risk); } .score-label { color: var(--risk); }
.progress-ring__circle { stroke: var(--risk); }
.summary-text p, .summary-text ul, .summary-text ol { margin-bottom: 12px; }
.summary-text ul, .summary-text ol { padding-left: 20px; }
.summary-text code { font-family: ui-monospace, Consolas, monospace; font-size: 13px; color: var(--text-primary); }
.finding-head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px; }
.finding-head h3 { font-size: 18px; line-height: 1.3; flex: 1 1 300px; overflow-wrap: anywhere; }
.finding-ref { font-family: ui-monospace, Consolas, monospace; color: var(--accent-red); font-weight: 700; }
.sub-title { font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: var(--text-primary); margin: 18px 0 6px; }
.section-title { font-family: 'Outfit', sans-serif; font-size: 24px; margin: 36px 0 16px; }
.evidence { background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 8px; padding: 14px; color: var(--text-secondary);
  font: 12.5px/1.55 ui-monospace, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.cert-table td:last-child { word-break: normal; overflow-wrap: anywhere; white-space: pre-line; }
.btn-print:focus-visible { outline: 2px solid var(--accent-red); outline-offset: 2px; }
@media (max-width: 600px) { .hero-section { padding: 36px 22px; } .hero-title { font-size: 28px; } }
@media print {
  * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  @page { margin: 0; }
  .btn-print { display: none; }
  .glass-card, .header-bar { backdrop-filter: none; box-shadow: none; }
  .finding-head, .sub-title, .card-title, .section-title { break-after: avoid; }
  .stat-card, .hero-section, .cert-table tr { break-inside: avoid; }
}`;

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Plain text to HTML: blank line = paragraph, "- " or "1. " lines = list, `x` = code. */
export function prose(textIn) {
  const inline = (s) => escapeHtml(s).replace(/`([^`\n]+)`/g, '<code>$1</code>');
  const out = [];
  let open = null; // { tag, lines }
  const flush = () => {
    if (open) out.push(open.tag === 'p' ? `<p>${open.lines.join('<br>')}</p>` : `<${open.tag}>${open.lines.map((l) => `<li>${l}</li>`).join('')}</${open.tag}>`);
    open = null;
  };
  for (const raw of String(textIn ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const item = /^(?:([-*•])|\d+[.)])\s+(.*)$/.exec(line);
    const tag = item ? (item[1] ? 'ul' : 'ol') : 'p';
    if (open?.tag !== tag) { flush(); open = { tag, lines: [] }; }
    open.lines.push(inline(item ? item[2] : line));
  }
  flush();
  return out.join('\n');
}

const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const card = (title, body, cls = '') => `<section class="glass-card ${cls}"><h2 class="card-title">${escapeHtml(title)}</h2><div class="summary-text">${body}</div></section>`;
const table = (rows) => `<table class="cert-table">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>`;

function finding(fact, words) {
  const [badge, cardClass] = LOOK[fact.severity];
  const part = (title, html) => (html ? `<h4 class="sub-title">${title}</h4>${html}` : '');
  const verbatim = (t) => (t ? `<pre class="evidence">${escapeHtml(t)}</pre>` : '');
  return `<article class="glass-card vuln-item-card ${cardClass}">
<div class="finding-head"><span class="finding-ref">${fact.ref}</span><h3>${escapeHtml(words.title)}</h3>
<span class="badge ${badge}">${fact.severity}</span><span class="badge ${fact.status === 'confirmed' ? 'badge-green' : 'badge-yellow'}">${fact.status}</span></div>
${table([['Affected', fact.affected], ['CVSS', fact.cvss]])}
<div class="summary-text">${part('Description', prose(words.description))}${part('Impact', prose(words.impact))}
${part('Evidence', verbatim(fact.evidence))}${part('Steps to reproduce', verbatim(fact.reproduce))}
${part('Recommendation', prose(words.recommendation))}</div></article>`;
}

/**
 * @param {object} request what the tester handed in (facts)
 * @param {object} draft what the writer wrote (words)
 * @param {{id, from: {name, role}, writer: {name, role}, writtenAt: string}} meta
 * @returns {string} a complete HTML document
 */
export function renderReport(request, draft, { id, from, writer, writtenAt }, { css, banner } = {}) {
  const sheet = css ?? readFileSync(new URL('global_report.css', REFERENCE), 'utf8');
  const image = (banner ?? readFileSync(new URL('cyber_samurai_banner.jpg', REFERENCE))).toString('base64');
  const facts = request.findings;
  const count = (...s) => facts.filter((f) => s.includes(f.severity)).length;
  const top = SEVERITIES.find((s) => count(s)) ?? 'none';
  const kind = REPORT_KINDS[request.kind] ?? REPORT_KINDS.other;
  const isList = facts.length > 0 || request.kind !== 'other'; // other work may have no findings at all
  const words = new Map(draft.findings.map((f) => [f.ref, f]));
  const stat = (n, label, cls) => `<div class="stat-card"><span class="stat-val ${cls}">${n}</span><span class="stat-lbl">${label}</span></div>`;
  const summary = card('Executive summary', prose(draft.executive_summary), 'card-red');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${REPORT_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(draft.title)} | Cyber Samurai</title>
<style>${sheet}</style>
<style>:root { --risk: var(${LOOK[top][2]}); }
.hero-section { background-image: url("data:image/jpeg;base64,${image}"); }${EXTRA_CSS}</style>
</head>
<body>
<div class="container">
<header class="header-bar"><div class="brand"><span class="brand-logo">Cyber <span>Samurai</span></span><span class="brand-japanese" lang="ja">侍</span></div>
<button type="button" class="btn-print" id="print">Print / save as PDF</button></header>
<section class="hero-section"><div class="hero-overlay"></div><div class="hero-content">
<p class="hero-tagline">${escapeHtml(kind)}</p>
<h1 class="hero-title">${escapeHtml(draft.title)}</h1>
<div class="hero-meta">${[['Target', request.target], ['Report', id], ['Date', day(writtenAt)], [request.kind === 'pentest' || request.kind === 'scan' ? 'Tested by' : 'Work by', `${from.name}, ${from.role}`]]
    .map(([k, v]) => `<div class="meta-item"><span class="meta-label">${k}</span><span class="meta-val">${escapeHtml(v)}</span></div>`).join('')}</div>
</div></section>
${isList ? `<div class="dashboard-grid"><section class="glass-card"><div class="health-score-container">
<svg class="progress-ring" width="150" height="150" aria-hidden="true"><circle class="progress-ring__circle" cx="75" cy="75" r="66" fill="none" stroke-width="8"/></svg>
<div class="health-score-text"><span class="score-num">${facts.length}</span><span class="score-label">finding${facts.length === 1 ? '' : 's'}</span></div></div>
<div class="stat-grid">${stat(count('critical'), 'Critical', 'stat-critical')}${stat(count('high'), 'High', 'stat-critical')}${stat(count('medium'), 'Medium', 'stat-warning')}${stat(count('low', 'info'), 'Low and info', 'stat-info')}</div></section>
${summary}</div>` : summary}
<div class="config-grid">${card('Engagement', table([['Target', request.target], ['Authorisation', request.authorisation], ['Performed', request.tested], ['Written by', `${writer.name}, ${writer.role}`]]))}
${card('Scope', prose(draft.scope ?? request.scope ?? 'Not recorded.'))}</div>
${draft.method ?? request.method ? card('Method', prose(draft.method ?? request.method)) : ''}
${isList ? `<h2 class="section-title">Findings</h2>${facts.length ? facts.map((f) => finding(f, words.get(f.ref))).join('\n') : card('No findings', '<p>The work described above did not turn up any weakness.</p>', 'card-green')}` : ''}
${(draft.sections ?? []).map((s) => card(s.heading, prose(s.body))).join('\n')}
${request.not_tested || draft.limitations ? card('Limitations', [request.not_tested, draft.limitations].filter(Boolean).map(prose).join('\n'), 'card-orange') : ''}
${draft.next_steps.length ? card('Next steps', `<ol>${draft.next_steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`) : ''}
<footer class="footer">Cyber Samurai · ${escapeHtml(id)} · ${day(writtenAt)} · Confidential</footer>
</div>
<script>${PRINT_JS}</script>
</body>
</html>
`;
}
