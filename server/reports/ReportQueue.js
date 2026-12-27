// The report queue: Elliot hands in the results of finished work, the person approves it, and
// Laboon writes it up as a Cyber Samurai report. One at a time, oldest approval first, as soon
// as she is free. She can't read or write up a request that hasn't been approved.
// Writing calls a model; the queue itself doesn't. State lives outside the repo.
//
// Item status: review -(approve)-> queued -> writing -> done | failed; the person can archive and restore.
// When the hand-over has a gap, Laboon returns it instead of guessing: writing -> returned. The person
// then has the tester answer (his new version goes back to review) or has it written as it is.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonFile, writeFileSafely, writeJsonFile } from '../jsonFiles.js';
import { SEVERITIES, renderReport } from './renderReport.js';

const FILE = 'report-queue.json';
const RETRY_MS = 60000;    // her runtime isn't ready (not signed in): look again
const MAX_WAITING = 50;    // not written yet: an agent stuck in a loop must not fill the queue
const askTask = (id) => `Laboon returned report request ${id} with questions. Read it with read_returned_request, `
  + 'answer from the work you already did, then call queue_report with the complete corrected request and '
  + `replaces: "${id}". If you never established something, say "Not determined": don't guess. `
  + 'This is not a new authorisation: only touch the target again if the original one still covers it.';
const isId = (id) => typeof id === 'string' && /^R-\d{4,8}$/.test(id);
const bySeverity = (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);

/** Findings worst first, each with its ref. */
const numbered = (request) => ({
  ...request, findings: [...(request.findings ?? [])].sort(bySeverity).map((f, n) => ({ ...f, ref: `F${n + 1}` })),
});

export class ReportQueue {
  /**
   * @param {object} o
   * @param {string} o.dir where report-queue.json and the finished <id>.html files live
   * @param {() => void} o.onChange
   * @param {(task: string) => {ok: boolean, error?: string}} o.startWriter gives the writer a task
   * @param {() => boolean} o.writerBusy
   * @param {(agentId: string, task: string) => {ok: boolean, error?: string}} o.askTester continues the tester's conversation
   * @param {(request, draft, meta) => string} o.render replaced in tests
   */
  constructor({ dir, onChange = () => {}, startWriter, writerBusy = () => false, askTester = () => ({ ok: false, error: 'nobody can answer' }), render = renderReport, now = () => Date.now(), log = console }) {
    Object.assign(this, { dir, onChange, startWriter, writerBusy, askTester, render, now, log });
    mkdirSync(dir, { recursive: true });
    const saved = readJsonFile(join(dir, FILE), { now, log, tag: 'reports' }) ?? {};
    this.items = new Map((saved.items ?? []).filter((i) => isId(i?.id)).map((i) => [i.id, i]));
    // The server stopped while she was writing: that one goes back in line.
    for (const i of this.items.values()) if (i.status === 'writing') i.status = 'queued';
    this.current = null;  // id she is writing for the queue
    this.blocked = null;  // why nothing can be written right now
    this.started = false;
    this.timer = null;
  }

  time() { return new Date(this.now()).toISOString(); }

  changed() {
    writeJsonFile(join(this.dir, FILE), { items: [...this.items.values()] });
    this.onChange();
  }

  // ---- what the office sees (no evidence, no steps to reproduce) ----
  snapshot() {
    return {
      blocked: this.blocked,
      items: [...this.items.values()].reverse().map((i) => ({
        id: i.id, status: i.status, error: i.error, createdAt: i.createdAt, writtenAt: i.writtenAt, from: i.from.name,
        title: i.request.title, kind: i.request.kind, target: i.request.target, summary: i.request.summary,
        findings: i.request.findings.map(({ ref, title, severity, status }) => ({ ref, title, severity, status })),
        hasReport: Boolean(i.writtenAt), revision: i.revision ?? 1, questions: i.questions ?? [], askedAt: i.askedAt ?? null,
      })),
    };
  }

  // ---- Elliot's side ----
  /** @param {{id: string, name: string, role: string}} from the agent that did the work */
  add({ replaces, ...request }, from) {
    if (replaces) return this.replace(replaces, request, from);
    const waiting = [...this.items.values()].filter((i) => ['review', 'queued', 'returned'].includes(i.status)).length;
    if (waiting >= MAX_WAITING) throw new Error(`the report queue is full (${MAX_WAITING} waiting)`);
    const last = Math.max(0, ...[...this.items.keys()].map((id) => Number(id.slice(2))));
    const id = `R-${String(last + 1).padStart(4, '0')}`;
    this.items.set(id, {
      id, status: 'review', error: null, createdAt: this.time(), approvedAt: null, writtenAt: null,
      from: { id: from.id, name: from.name, role: from.role },
      request: numbered(request), draft: null, revision: 1, questions: [], askedAt: null, asIs: false,
    });
    this.changed();
    return id;
  }

  /** The tester's own request, while it is back with questions. */
  returned(id, from) {
    const item = this.get(id);
    if (item.from.id !== from.id) throw new Error(`${id} is not your request`);
    if (item.status !== 'returned') throw new Error(`${id} has not been returned with questions`);
    return item;
  }

  /** His answers: a new version under the same id. It is new content, so it needs approval again. */
  replace(id, request, from) {
    const item = this.returned(id, from);
    // The refs can change, so an earlier draft or report no longer belongs to this request.
    Object.assign(item, {
      status: 'review', error: null, approvedAt: null, writtenAt: null, draft: null,
      request: numbered(request), revision: (item.revision ?? 1) + 1, questions: [], askedAt: null, asIs: false,
    });
    this.changed();
    return id;
  }

  // ---- Laboon's side ----
  get(id) {
    const item = this.items.get(id);
    if (!item) throw new Error(`there is no report request ${id}`);
    return item;
  }

  /** A request she may work on: approved by the person, and not archived. */
  approved(id) {
    const item = this.get(id);
    if (item.status === 'archived') throw new Error(`${id} is archived`);
    if (item.status === 'review') throw new Error(`${id} is waiting for the person's approval in the Report queue panel`);
    if (item.status === 'returned') throw new Error(`${id} is back with the tester's questions: finish without saving`);
    return item;
  }

  /** She can't write it without guessing: hand it back with questions. */
  returnWithQuestions(id, questions) {
    const item = this.approved(id);
    if (item.status !== 'writing') throw new Error(`${id} is not being written now`);
    if (item.asIs) throw new Error('The person wants this one written as it is: name the gaps under limitations');
    const refs = item.request.findings.map((f) => f.ref);
    const unknown = questions.filter((q) => q.ref && !refs.includes(q.ref)).map((q) => q.ref);
    if (unknown.length) throw new Error(`Not returned. Not in the request: ${unknown.join(', ')}`);
    Object.assign(item, { status: 'returned', questions, askedAt: null });
    this.changed();
  }

  /**
   * Render and store her report. She writes the prose; severity, status, evidence and the list
   * of findings always come from the request, so a report can't add, drop or re-rate one.
   */
  save(id, draft, writer) {
    const item = this.approved(id);
    const wanted = item.request.findings.map((f) => f.ref);
    const got = draft.findings.map((f) => f.ref);
    const problems = [
      ...wanted.filter((r) => !got.includes(r)).map((r) => `${r} is missing`),
      ...got.filter((r) => !wanted.includes(r)).map((r) => `${r} is not in the request`),
      ...got.filter((r, n) => got.indexOf(r) !== n).map((r) => `${r} appears twice`),
    ];
    if (problems.length) throw new Error(`Not saved. Findings must match the request exactly: ${problems.join('; ')}`);
    const writtenAt = this.time();
    writeFileSafely(join(this.dir, `${id}.html`), this.render(item.request, draft, { id, from: item.from, writer, writtenAt, createdAt: item.createdAt }));
    Object.assign(item, { status: 'done', error: null, writtenAt, draft });
    this.changed();
  }

  /** Finished report on disk: { path, name } or null. */
  file(id) {
    const item = isId(id) ? this.items.get(id) : null;
    const path = item && join(this.dir, `${id}.html`);
    if (!item?.writtenAt || !existsSync(path)) return null;
    const slug = item.request.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    return { path, name: `${id}${slug ? `-${slug}` : ''}.html` };
  }

  // ---- the person's side ----
  /** The whole hand-over, evidence included, to check before approving. */
  read(id) {
    const item = this.items.get(id);
    return item ? { ok: true, request: item.request } : { ok: false, error: `${id} is not in the queue` };
  }

  act(id, action) {
    const item = this.items.get(id);
    if (!item) return { ok: false, error: `${id} is not in the queue` };
    if (item.status === 'writing') return { ok: false, error: `${id} is being written: stop Laboon first` };
    switch (action) {
      case 'approve':
        if (item.status !== 'review') return { ok: false, error: `${id} is not waiting for approval` };
        Object.assign(item, { status: 'queued', approvedAt: this.time() });
        break;
      case 'write': // again, or after a failure
        if (!['failed', 'done', 'returned'].includes(item.status)) return { ok: false, error: `${id} can't be written again now` };
        if (item.status === 'returned') item.asIs = true; // she may not return it a second time
        Object.assign(item, { status: 'queued', error: null });
        break;
      case 'ask': { // the tester still has the context of the work: let him answer
        if (item.status !== 'returned') return { ok: false, error: `${id} has no open questions` };
        const reply = this.askTester(item.from.id, askTask(id));
        if (!reply.ok) return reply;
        item.askedAt = this.time();
        break;
      }
      case 'archive': item.status = 'archived'; break;
      case 'restore': // unwritten work needs approval again
        if (item.status !== 'archived') return { ok: false, error: `${id} is not archived` };
        Object.assign(item, item.writtenAt ? { status: 'done' } : { status: 'review', error: null, approvedAt: null, questions: [], askedAt: null });
        break;
      default: return { ok: false, error: `unknown action "${action}"` };
    }
    this.changed();
    this.pump();
    return { ok: true };
  }

  // ---- handing out work ----
  start() { this.started = true; this.pump(); }

  /** Give her the request that was approved first, if she is free. */
  pump() {
    clearTimeout(this.timer);
    if (!this.started || this.current || this.writerBusy()) return;
    const item = [...this.items.values()].filter((i) => i.status === 'queued')
      .sort((a, b) => (a.approvedAt ?? '').localeCompare(b.approvedAt ?? ''))[0];
    const before = this.blocked;
    this.blocked = null;
    if (item) {
      this.current = item.id;
      item.status = 'writing';
      const reply = this.startWriter(`Write the report for request ${item.id} from the report queue.`);
      if (!reply.ok) {
        this.current = null;
        item.status = 'queued';
        this.blocked = reply.error;
        this.timer = setTimeout(() => this.pump(), RETRY_MS);
        this.timer.unref?.();
      }
    }
    if (item || before) this.changed();
  }

  /** Her run ended (a queue job or a task of the person's). */
  writerFinished(error = null) {
    const item = this.items.get(this.current);
    this.current = null;
    if (item?.status === 'writing') {
      if (this.started) Object.assign(item, { status: 'failed', error: error ?? 'Laboon finished without saving a report.' });
      else item.status = 'queued'; // the server is stopping
      this.changed();
    }
    this.pump();
  }

  stop() { this.started = false; clearTimeout(this.timer); }
}
