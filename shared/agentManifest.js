// Validates an agent manifest (agents/<id>/agent.json): the office fields checked by
// src/agents/AgentConfig.js plus the runtime fields. Pure; used by the server and tests.
import { validateAgentConfig } from '../src/agents/AgentConfig.js';

export const RUNTIMES = ['claude', 'dsh', 'mock'];
export const PERMISSION_MODES = ['ask', 'read-only', 'workspace-write'];
export const OFFICE_SKILL_PREFIX = 'office:';

const isStringList = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim());

/**
 * @returns {{ manifest: object|null, errors: string[] }} manifest has defaults applied
 */
export function validateAgentManifest(raw) {
  const { agent, errors } = validateAgentConfig(raw);
  const errs = [...errors];
  if (!raw || typeof raw !== 'object') return { manifest: null, errors: errs };

  const runtime = raw.runtime ?? 'mock';
  if (!RUNTIMES.includes(runtime)) errs.push(`"runtime" must be one of ${RUNTIMES.join(', ')}`);
  if (raw.model !== undefined && (typeof raw.model !== 'string' || !raw.model.trim())) {
    errs.push('"model" must be a non-empty string when set');
  }
  const skills = raw.skills ?? [];
  if (!isStringList(skills)) errs.push('"skills" must be a list of skill names');
  else if (new Set(skills).size !== skills.length) errs.push('"skills" lists a skill twice');

  const tools = raw.tools ?? {};
  for (const key of Object.keys(tools)) {
    if (!['allow', 'ask', 'deny'].includes(key)) errs.push(`"tools.${key}" is not allow, ask or deny`);
    else if (!isStringList(tools[key])) errs.push(`"tools.${key}" must be a list of tool names`);
  }
  const permissionMode = raw.permissionMode ?? 'ask';
  if (!PERMISSION_MODES.includes(permissionMode)) {
    errs.push(`"permissionMode" must be one of ${PERMISSION_MODES.join(', ')}`);
  }

  if (errs.length) return { manifest: null, errors: errs };
  return {
    errors: [],
    manifest: {
      ...agent,
      runtime,
      model: raw.model ?? null, // null: the runtime's default (dsh: its profile's model)
      skills,
      tools: { allow: tools.allow ?? [], ask: tools.ask ?? [], deny: tools.deny ?? [] },
      permissionMode,
    },
  };
}

/** "office:write-report" -> { scope: 'office', name: 'write-report' }; "x" -> { scope: 'agent', name: 'x' } */
export function parseSkillRef(ref) {
  return ref.startsWith(OFFICE_SKILL_PREFIX)
    ? { scope: 'office', name: ref.slice(OFFICE_SKILL_PREFIX.length) }
    : { scope: 'agent', name: ref };
}

/** Fields the office (frontend) needs; nothing about models, tools or prompts. */
export function toRosterEntry(m) {
  const { id, name, role, character, room, workstation, spawn, position, state, task, enabled, runtime, order } = m;
  return { id, name, role, character, room, workstation, spawn, position, state, task, enabled, runtime, order };
}
