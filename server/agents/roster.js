// The office roster: which agents appear on the map, built from agents/*/agent.json.
// Served to the frontend at /config/agents.json (Vite plugin below; later the server).
// Only visual fields leave the server: no prompts, models, tools or skills.
import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_AGENTS_DIR, loadAgents } from './registry.js';
import { toRosterEntry } from '../../shared/agentManifest.js';

export const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));
export const ROSTER_PATH = 'config/agents.json';

/**
 * @returns {{ roster: object[], warnings: string[] }}
 *   Agents without character art (public/assets/characters/<character>/character.json)
 *   still exist for the runtime but stay off the map, with a warning.
 */
export function buildRoster(agentsDir = DEFAULT_AGENTS_DIR, publicDir = DEFAULT_PUBLIC_DIR) {
  const { agents, errors } = loadAgents(agentsDir);
  const warnings = [...errors];
  const roster = [];
  for (const a of agents) {
    if (existsSync(join(publicDir, 'assets', 'characters', a.character, 'character.json'))) {
      roster.push(toRosterEntry(a));
    } else {
      warnings.push(`agents/${a.id}: no art for character "${a.character}" yet; not shown in the office`);
    }
  }
  roster.sort((a, b) => a.order - b.order);
  return { roster, warnings };
}

/** Vite plugin: serves the roster in dev (live, reloads on agent.json changes) and emits it on build. */
export function agentRosterPlugin({ agentsDir = DEFAULT_AGENTS_DIR, publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  const root = resolve(agentsDir);
  let logger = console;
  let lastWarnings = '';
  const build = () => {
    const result = buildRoster(root, publicDir);
    const text = result.warnings.join('\n');
    if (text && text !== lastWarnings) result.warnings.forEach((w) => logger.warn(`[agent-roster] ${w}`));
    lastWarnings = text;
    return result.roster;
  };

  return {
    name: 'agent-roster',
    configResolved(config) { logger = config.logger; },
    configureServer(server) {
      server.middlewares.use(`/${ROSTER_PATH}`, (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(build(), null, 2));
      });
      server.watcher.add(root);
      const onChange = (file) => {
        const rel = relative(root, file);
        if (!rel.startsWith('..') && rel.endsWith('agent.json')) server.ws.send({ type: 'full-reload' });
      };
      for (const ev of ['add', 'change', 'unlink']) server.watcher.on(ev, onChange);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: ROSTER_PATH, source: JSON.stringify(build(), null, 2) });
    },
  };
}
