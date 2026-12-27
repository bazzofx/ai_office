// npm run agents:prepare
// Validates agents/*/agent.json and (re)builds every enabled agent's workspace.
// Makes no model calls. Exit code 1 if any agent definition is invalid.
import { fileURLToPath } from 'node:url';
import { loadAgents } from '../agents/registry.js';
import { defaultWorkspaceRoot, prepareWorkspace } from '../agents/workspace.js';

const repoDir = fileURLToPath(new URL('../../', import.meta.url));
const root = defaultWorkspaceRoot();
const { agents, office, errors } = loadAgents();

for (const err of errors) console.error(`✗ ${err}`);
console.log(`Workspaces: ${root}`);
for (const agent of agents) {
  const ws = prepareWorkspace(agent, office, { root, repoDir });
  console.log(`✓ ${agent.id.padEnd(10)} ${agent.runtime.padEnd(6)} ${ws.instructionsFile}  skills: ${ws.skills.join(', ') || '-'}`);
}
if (!agents.length) console.log('No enabled agents.');
process.exitCode = errors.length ? 1 : 0;
