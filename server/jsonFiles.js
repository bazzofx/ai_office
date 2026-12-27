// Small JSON state files, kept outside the repo (CVE board, report queue).
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/** Parsed file, or null. A damaged file is set aside for inspection, never overwritten. */
export function readJsonFile(path, { now = () => Date.now(), log = console, tag = 'state' } = {}) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (err) {
    renameSync(path, `${path}.damaged-${now()}`);
    log.warn(`[${tag}] ${path} was unreadable and set aside: ${err.message}`);
    return null;
  }
}

/** Write text through a temporary file, so a crash never leaves a half-written one. */
export function writeFileSafely(path, text) {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

export const writeJsonFile = (path, value) => writeFileSafely(path, JSON.stringify(value, null, 2));
