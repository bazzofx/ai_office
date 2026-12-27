import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAgents, resolveSkill } from '../server/agents/registry.js';
import { prepareWorkspace } from '../server/agents/workspace.js';
import { buildRoster } from '../server/agents/roster.js';
import { parseSkillRef, validateAgentManifest } from '../shared/agentManifest.js';
import { root } from './helpers.js';

const REPO_AGENTS = join(root, 'agents');
let tmp;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'hq-agents-')); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** A throwaway agents/ folder: copy of the real one, edited per test. */
function agentsCopy() {
  const dir = join(tmp, 'agents');
  cpSync(REPO_AGENTS, dir, { recursive: true });
  return dir;
}
const writeManifest = (dir, id, manifest) => {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, 'agent.json'), JSON.stringify(manifest));
};
const base = { name: 'Test', role: 'Tester', character: 'goku', runtime: 'mock' };

describe('agent manifest', () => {
  it('applies defaults', () => {
    const { manifest } = validateAgentManifest({ id: 'x', ...base, runtime: undefined });
    expect(manifest).toMatchObject({ runtime: 'mock', model: null, skills: [], permissionMode: 'ask',
      tools: { allow: [], ask: [], deny: [] } });
  });

  it('rejects unknown runtimes, permission modes and tool lists', () => {
    const { errors } = validateAgentManifest({ id: 'x', ...base, runtime: 'gpt', permissionMode: 'yolo',
      tools: { allow: 'Bash', maybe: [] } });
    expect(errors.join('\n')).toMatch(/runtime/);
    expect(errors.join('\n')).toMatch(/permissionMode/);
    expect(errors.join('\n')).toMatch(/tools.allow/);
    expect(errors.join('\n')).toMatch(/tools.maybe/);
  });

  it('parses office and agent skill references', () => {
    expect(parseSkillRef('office:write-report')).toEqual({ scope: 'office', name: 'write-report' });
    expect(parseSkillRef('server-breach-triage')).toEqual({ scope: 'agent', name: 'server-breach-triage' });
  });
});

describe('registry', () => {
  it('loads the repo agents with their instructions and skills', () => {
    const { agents, office, errors } = loadAgents(REPO_AGENTS);
    expect(errors).toEqual([]);
    expect(agents.map((a) => [a.id, a.runtime])).toEqual([['bulma', 'claude'], ['elliot', 'claude'], ['goku', 'claude'], ['laboon', 'claude']]);
    expect(office.instructions).toMatch(/office rules/);
    const goku = agents.find((a) => a.id === 'goku');
    expect(goku.instructions).toMatch(/Security Engineer/);
    expect(goku.skillDirs.map((s) => [s.scope, s.name])).toEqual([['office', 'write-report'], ['agent', 'server-breach-triage']]);
  });

  it('resolves skills from the agent folder and _office, and rejects path tricks', () => {
    expect(resolveSkill(REPO_AGENTS, 'goku', 'office:write-report').dir).toMatch(/_office[\\/]skills[\\/]write-report$/);
    expect(resolveSkill(REPO_AGENTS, 'goku', 'deep-research')).toBeNull(); // laboon's, not goku's
    expect(resolveSkill(REPO_AGENTS, 'goku', '../laboon/skills/deep-research')).toBeNull();
  });

  it('rejects bad agents without failing the others', () => {
    const dir = agentsCopy();
    writeManifest(dir, 'bad-runtime', { id: 'bad-runtime', ...base, runtime: 'gpt' });
    writeManifest(dir, 'wrong-folder', { id: 'other', ...base });
    writeManifest(dir, 'no-skill', { id: 'no-skill', ...base, skills: ['missing'] });
    writeFileSync(join(dir, 'no-skill', 'AGENTS.md'), '# x');
    writeManifest(dir, 'no-instructions', { id: 'no-instructions', ...base });
    writeManifest(dir, 'off', { id: 'off', ...base, enabled: false });
    mkdirSync(join(dir, 'broken'));
    writeFileSync(join(dir, 'broken', 'agent.json'), '{ nope');

    const { agents, errors } = loadAgents(dir);
    expect(agents.map((a) => a.id)).toEqual(['bulma', 'elliot', 'goku', 'laboon']);
    const text = errors.join('\n');
    expect(text).toMatch(/bad-runtime: .*runtime/);
    expect(text).toMatch(/wrong-folder: .*must match the folder/);
    expect(text).toMatch(/no-skill: skill not found: missing/);
    expect(text).toMatch(/no-instructions: missing or empty AGENTS.md/);
    expect(text).toMatch(/broken: agent.json is not valid JSON/);
    expect(text).not.toMatch(/agents\/off/);
  });
});

describe('workspaces', () => {
  const { agents, office } = loadAgents(REPO_AGENTS);
  const goku = agents.find((a) => a.id === 'goku');
  const laboon = { ...agents.find((a) => a.id === 'laboon'), runtime: 'dsh' };

  it('lays out a Claude agent for the Agent SDK', () => {
    const ws = prepareWorkspace(goku, office, { root: tmp });
    expect(existsSync(join(ws.dir, 'CLAUDE.md'))).toBe(true);
    expect(existsSync(join(ws.dir, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(ws.dir, '.claude/skills/server-breach-triage/SKILL.md'))).toBe(true);
    expect(existsSync(join(ws.dir, '.claude/skills/write-report/SKILL.md'))).toBe(true);
    const text = readFileSync(join(ws.dir, 'CLAUDE.md'), 'utf8');
    expect(text.indexOf('office rules')).toBeLessThan(text.indexOf('Goku — Security Engineer'));
  });

  it('lays out a DeepSeek Harness agent with AGENTS.md and .agents/skills', () => {
    const ws = prepareWorkspace(laboon, office, { root: tmp });
    expect(existsSync(join(ws.dir, 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(ws.dir, '.agents/skills/security-report/SKILL.md'))).toBe(true);
    expect(existsSync(join(ws.dir, '.claude'))).toBe(false);
  });

  it('is idempotent, keeps work/, and drops the old layout when the runtime changes', () => {
    const ws = prepareWorkspace(goku, office, { root: tmp });
    writeFileSync(join(ws.dir, 'work', 'notes.md'), 'keep me');
    prepareWorkspace({ ...goku, runtime: 'dsh' }, office, { root: tmp });
    expect(readFileSync(join(ws.dir, 'work', 'notes.md'), 'utf8')).toBe('keep me');
    expect(existsSync(join(ws.dir, 'CLAUDE.md'))).toBe(false);
    expect(existsSync(join(ws.dir, '.claude'))).toBe(false);
    expect(existsSync(join(ws.dir, '.agents/skills/server-breach-triage/SKILL.md'))).toBe(true);
  });

  it('refuses to build a workspace inside the repo', () => {
    expect(() => prepareWorkspace(goku, office, { root: join(root, 'tmp-ws'), repoDir: root })).toThrow(/inside the repo/);
    expect(existsSync(join(root, 'tmp-ws'))).toBe(false);
  });
});

describe('roster', () => {
  it('lists only agents with character art, and only visual fields', () => {
    const dir = agentsCopy();
    writeManifest(dir, 'ghost', { id: 'ghost', ...base, character: 'ghost' });
    writeFileSync(join(dir, 'ghost', 'AGENTS.md'), '# x');
    const { roster, warnings } = buildRoster(dir);
    expect(roster.map((a) => a.id)).toEqual(['goku', 'bulma', 'elliot', 'laboon']);
    expect(roster[0]).toMatchObject({ name: 'Goku', role: 'Security Engineer', workstation: 'security-desk-01' });
    expect(roster[0]).not.toHaveProperty('model');
    expect(roster[0]).not.toHaveProperty('tools');
    expect(roster[0]).not.toHaveProperty('instructions');
    expect(warnings.join('\n')).toMatch(/ghost: no art/);
  });
});
