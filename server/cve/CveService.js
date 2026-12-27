// The CVE board: runs the Python scanner (on a schedule or on request), keeps what it
// found and what the person decided about it, and stores Bulma's query settings.
// Scans never call a model. State lives outside the repo, as two JSON files.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultCveSettings, validateCveSettings } from '../../shared/cveSettings.js';

const SCANNER = fileURLToPath(new URL('./scanner.py', import.meta.url));
const SCAN_TIMEOUT_MS = 3 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;       // after a failed scheduled check
const MAX_OUTPUT = 20 * 1024 * 1024;
const MAX_ITEMS = 500;
const KEEP_UNSEEN_MS = 30 * 86400000;  // "new" items the sources stopped listing
export const CVE_STATUSES = ['new', 'triage', 'dismissed'];

export function defaultDataDir(env = process.env) {
  if (env.HQ_DATA) return resolve(env.HQ_DATA);
  return join(env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'cyber-samurai-hq', 'data');
}

/** Run scanner.py once: request on stdin, JSON result on stdout. */
export function runScanner(request, { python = process.env.HQ_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), signal } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(python, ['-B', SCANNER], {
      signal, windowsHide: true, timeout: SCAN_TIMEOUT_MS,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    const out = [];
    let size = 0;
    let err = '';
    child.stdout.on('data', (d) => { size += d.length; if (size > MAX_OUTPUT) child.kill(); else out.push(d); });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => fail(e.code === 'ENOENT' ? new Error(`Python not found ("${python}"): install Python 3.10+ or set HQ_PYTHON in .env`) : e));
    child.on('close', (code) => {
      if (code !== 0) return fail(new Error(`CVE scanner failed: ${err.trim().split('\n').pop() || (code === null ? 'timed out' : `exit code ${code}`)}`));
      try { done(JSON.parse(Buffer.concat(out).toString('utf8'))); } catch { fail(new Error('CVE scanner returned unreadable output')); }
    });
    child.stdin.on('error', () => {}); // the process died early: 'close' reports why
    child.stdin.end(JSON.stringify(request));
  });
}

const isCve = (id) => typeof id === 'string' && /^CVE-\d{4}-\d{4,7}$/.test(id);

export class CveService {
  /**
   * @param {object} o
   * @param {string} o.dir where cve-board.json, cve-settings.json and the download cache live
   * @param {() => void} o.onChange board, settings or scan state changed
   * @param {(event: string, data: object) => void} o.onScan agent.* event for a scan she runs on her own
   * @param {(request) => Promise<object>} o.scanner replaced in tests
   */
  constructor({ dir, onChange = () => {}, onScan = () => {}, scanner = runScanner, now = () => Date.now(), log = console }) {
    Object.assign(this, { dir, onChange, onScan, scanner, now, log });
    mkdirSync(dir, { recursive: true });
    const saved = this.read('cve-settings.json');
    const checked = saved ? validateCveSettings(saved) : null;
    if (checked?.errors.length) log.warn(`[cve] saved settings ignored: ${checked.errors.join('; ')}`);
    this.settings = checked?.settings ?? defaultCveSettings();
    const board = this.read('cve-board.json') ?? {};
    this.items = new Map((board.items ?? []).filter((i) => isCve(i?.id)).map((i) => [i.id, i]));
    this.last = board.last ?? null; // last full (scheduled or "check now") scan
    this.running = null;            // { query, promise }
    this.queue = Promise.resolve();
    this.timer = null;
    this.nextAt = null;
    this.started = false;
    this.abort = new AbortController();
  }

  // ---- files ----
  read(name) {
    const path = join(this.dir, name);
    if (!existsSync(path)) return null;
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch (err) {
      // Keep the damaged file for inspection instead of overwriting the person's decisions.
      renameSync(path, `${path}.damaged-${this.now()}`);
      this.log.warn(`[cve] ${name} was unreadable and set aside: ${err.message}`);
      return null;
    }
  }

  write(name, value) {
    const path = join(this.dir, name);
    writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2));
    renameSync(`${path}.tmp`, path); // never leaves a half-written file
  }

  saveBoard() { this.write('cve-board.json', { last: this.last, items: [...this.items.values()] }); }

  // ---- what the office sees ----
  board() { return [...this.items.values()].sort((a, b) => b.rank - a.rank || (a.id < b.id ? 1 : -1)); }

  snapshot() {
    return {
      board: this.board(),
      settings: this.settings,
      scan: { running: Boolean(this.running), query: this.running?.query ?? null, last: this.last, nextAt: this.nextAt },
    };
  }

  // ---- decisions and settings ----
  mark(id, status) {
    const item = this.items.get(id);
    if (!item) return { ok: false, error: `${id} is not on the board` };
    if (!CVE_STATUSES.includes(status)) return { ok: false, error: `unknown status "${status}"` };
    item.status = status;
    item.statusAt = new Date(this.now()).toISOString();
    this.saveBoard();
    this.onChange();
    return { ok: true };
  }

  saveSettings(raw) {
    const { settings, errors } = validateCveSettings(raw);
    if (!settings) return { ok: false, error: errors.join('; ') };
    this.settings = settings;
    this.write('cve-settings.json', settings);
    this.schedule();
    this.onChange();
    return { ok: true };
  }

  // ---- scanning ----
  /** From the office: start a check and answer at once; the result arrives as a board update. */
  request(query) {
    const q = this.cleanQuery(query);
    if (this.running) return { ok: false, error: 'a check is already running' };
    this.check(q).catch(() => {}); // reported through scan.last / onScan
    return { ok: true };
  }

  cleanQuery(query) { return typeof query === 'string' ? query.replace(/\s+/g, ' ').trim().slice(0, 80) || null : null; }

  /** A check she shows on her character (scheduled, or the board's button). */
  async check(query = null) {
    this.onScan('agent.working', { tool: 'cve-scanner', note: query ? `is checking for CVEs: ${query}` : 'is checking the CVE sources' });
    try {
      const r = await this.scan(query);
      const failed = r.sources.filter((s) => !s.ok).length;
      this.onScan('agent.idle', {
        note: `found ${r.added.length} new CVE${r.added.length === 1 ? '' : 's'} for the board${failed ? ` (${failed} source${failed === 1 ? '' : 's'} failed)` : ''}`,
        level: failed ? 'warn' : 'info',
      });
      return r;
    } catch (err) {
      if (!this.abort.signal.aborted) {
        this.log.error('[cve]', err.message);
        this.onScan('agent.idle', { note: err.message, level: 'error' });
      }
      throw err;
    }
  }

  /** One scan at a time; a second caller waits its turn. Resolves with the scan result + `added` ids. */
  scan(query = null) {
    const job = this.queue.then(() => this.scanNow(this.cleanQuery(query)));
    this.queue = job.catch(() => {});
    return job;
  }

  async scanNow(query) {
    this.running = { query };
    this.onChange();
    const at = new Date(this.now()).toISOString();
    try {
      const result = await this.scanner({ settings: this.settings, query, cacheDir: join(this.dir, 'cache') }, { signal: this.abort.signal });
      if (result.sources.length && result.sources.every((s) => !s.ok)) throw new Error('no CVE source could be reached');
      const added = this.merge(result.findings, at);
      if (!query) this.prune();
      this.last = { ...(query ? this.last : { at }), checkedAt: at, query, added: added.length, found: result.findings.length, error: null, sources: result.sources };
      this.saveBoard();
      return { ...result, added };
    } catch (err) {
      this.last = { ...(this.last ?? {}), checkedAt: at, query, added: 0, found: 0, error: err.message };
      if (!this.abort.signal.aborted) this.saveBoard();
      throw err;
    } finally {
      this.running = null;
      if (!query) this.schedule();
      this.onChange();
    }
  }

  /** Add or refresh findings; the person's status always survives. Returns ids that are new. */
  merge(findings, at) {
    const added = [];
    for (const f of findings) {
      if (!isCve(f.id)) continue;
      const old = this.items.get(f.id);
      const fresh = {
        ...f,
        sources: f.sources.filter((s) => /^https:\/\//.test(s.url)),
        status: old?.status ?? 'new', statusAt: old?.statusAt ?? null,
        firstSeen: old?.firstSeen ?? at, lastSeen: at,
      };
      this.items.set(f.id, fresh);
      if (!old) added.push(f.id);
    }
    return added;
  }

  /** Forget undecided items the sources no longer list; never drops triaged ones. */
  prune() {
    const old = this.now() - KEEP_UNSEEN_MS;
    for (const [id, i] of this.items) if (i.status === 'new' && Date.parse(i.lastSeen) < old) this.items.delete(id);
    const spare = this.board().filter((i) => i.status !== 'triage').reverse()
      .sort((a, b) => (a.status === 'dismissed' ? 1 : 0) - (b.status === 'dismissed' ? 1 : 0)); // dismissed last, so they don't come back as new
    while (this.items.size > MAX_ITEMS && spare.length) this.items.delete(spare.shift().id);
  }

  // ---- schedule ----
  start() { this.started = true; this.schedule(); }

  schedule() {
    clearTimeout(this.timer);
    this.timer = null;
    this.nextAt = null;
    if (!this.started || !this.settings.enabled) return;
    const every = this.settings.intervalMinutes * 60000;
    const lastOk = Date.parse(this.last?.at ?? '') || 0;
    const lastTry = this.last?.error ? Date.parse(this.last.checkedAt) || 0 : 0;
    const due = Math.max(lastOk + every, lastTry + Math.min(RETRY_MS, every), this.now() + 2000);
    this.nextAt = new Date(due).toISOString();
    this.timer = setTimeout(() => this.check().catch(() => {}), due - this.now());
    this.timer.unref?.();
  }

  stop() { this.started = false; clearTimeout(this.timer); this.abort.abort(); }
}
