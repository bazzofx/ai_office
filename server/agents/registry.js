// Loads agent definitions from agents/<id>/: agent.json (manifest), AGENTS.md
// (instructions) and skills. Folders starting with "_" (e.g. _office) are shared, not agents.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSkillRef, validateAgentManifest } from '../../shared/agentManifest.js';

export const DEFAULT_AGENTS_DIR = fileURLToPath(new URL('../../agents/', import.meta.url));
export const OFFICE_DIR_NAME = '_office';
export const INSTRUCTIONS_FILE = 'AGENTS.md';

const readText = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

/** Skill folder path for a reference, or null when it has no SKILL.md. */
export function resolveSkill(agentsDir, agentId, ref) {
  const { scope, name } = parseSkillRef(ref);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return null;
  const dir = scope === 'office'
    ? join(agentsDir, OFFICE_DIR_NAME, 'skills', name)
    : join(agentsDir, agentId, 'skills', name);
  return existsSync(join(dir, 'SKILL.md')) ? { ref, name, scope, dir } : null;
}

/**
 * @param {string} agentsDir
 * @returns {{ agents: object[], office: { instructions: string|null, dir: string }, errors: string[] }}
 *   agents: valid, enabled manifests with resolved `dir`, `instructions` and `skillDirs`.
 *   errors: one line per rejected or disabled-with-problems agent; loading never throws for one bad agent.
 */
export function loadAgents(agentsDir = DEFAULT_AGENTS_DIR) {
  const root = resolve(agentsDir);
  const errors = [];
  const agents = [];
  const officeDir = join(root, OFFICE_DIR_NAME);
  const office = { dir: officeDir, instructions: readText(join(officeDir, INSTRUCTIONS_FILE)) };

  const folders = existsSync(root)
    ? readdirSync(root).filter((f) => !f.startsWith('_') && !f.startsWith('.') && statSync(join(root, f)).isDirectory())
    : [];

  for (const folder of folders.sort()) {
    const dir = join(root, folder);
    const fail = (msg) => errors.push(`agents/${folder}: ${msg}`);
    const rawText = readText(join(dir, 'agent.json'));
    if (rawText === null) { fail('missing agent.json'); continue; }

    let raw;
    try { raw = JSON.parse(rawText); } catch (err) { fail(`agent.json is not valid JSON (${err.message})`); continue; }

    const { manifest, errors: problems } = validateAgentManifest(raw);
    if (!manifest) { fail(problems.join('; ')); continue; }
    if (manifest.id !== folder) { fail(`id "${manifest.id}" must match the folder name`); continue; }
    if (!manifest.enabled) continue;

    const instructions = readText(join(dir, INSTRUCTIONS_FILE));
    if (!instructions?.trim()) { fail(`missing or empty ${INSTRUCTIONS_FILE}`); continue; }

    const skillDirs = manifest.skills.map((ref) => resolveSkill(root, manifest.id, ref));
    const missing = manifest.skills.filter((_, i) => !skillDirs[i]);
    if (missing.length) { fail(`skill not found: ${missing.join(', ')} (needs <skill>/SKILL.md)`); continue; }
    const names = skillDirs.map((s) => s.name);
    const clash = names.find((n, i) => names.indexOf(n) !== i);
    if (clash) { fail(`two skills are both named "${clash}"`); continue; }

    agents.push({ ...manifest, dir, instructions, skillDirs });
  }
  return { agents, office, errors };
}
