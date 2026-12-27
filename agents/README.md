# Agents

Every character in the office is an AI agent defined here, one folder per agent.
Claude agents run on the Claude Agent SDK, DeepSeek agents on DeepSeek Harness (`dsh`).

```
agents/
  _office/                 shared by every agent
    AGENTS.md              office rules, put in front of every agent's instructions
    skills/<skill>/        skills any agent can opt into as "office:<skill>"
  <agent-id>/
    agent.json             manifest: who it is, where it sits, which runtime/model/skills/tools
    AGENTS.md              its persona and role: the instructions it follows
    skills/<skill>/        skills only this agent has (folder with SKILL.md)
```

## agent.json

| Field | Meaning |
|---|---|
| `id` | lowercase id, must equal the folder name |
| `name`, `role` | shown in the office |
| `character` | sprite set in `public/assets/characters/<character>/`; without art the agent runs but isn't on the map |
| `room`, `workstation` | home room id and desk (a place id from the map's Interactables) |
| `runtime` | `claude` (Agent SDK), `dsh` (DeepSeek Harness) or `mock` (scripted, no model) |
| `model` | model id for the runtime; omit for dsh to use its profile's model |
| `skills` | `"office:<name>"` from `_office/skills`, or `"<name>"` from the agent's own `skills/` |
| `tools` | `allow` / `ask` / `deny` lists of the runtime's tool names |
| `permissionMode` | `ask` (default), `read-only` or `workspace-write` |
| `enabled` | `false` hides the agent everywhere |
| `order` | roster order (default 100); the first agent starts selected |

## Skills

A skill is a folder with a `SKILL.md` (frontmatter `name` and `description`,
then the steps). Both harnesses read this format.

A skill is only instructions: it never gives an agent a tool. If its steps need one
(say, Bash), the agent's `tools` must permit it too.

Claude agents don't see your personal `~/.claude/skills`. Loading that folder would also load
your own Claude settings, hooks and global `CLAUDE.md`. To give an agent one of those skills
today, copy its folder into `_office/skills/` or the agent's `skills/` and list it.

## Restricting tools (Claude agents)

| List | Effect |
|---|---|
| `allow` | runs without asking |
| `ask` | you allow or deny each use in the dialog (`Agent` = starting a subagent, which has the same limits; `PowerShell` is only offered when listed) |
| `deny` | removed: the agent doesn't have the tool |

**`allow` is not a complete whitelist.** With `permissionMode: "ask"`, a tool that is in no list
can still be requested, and Claude Code runs simple read-only shell commands (`whoami`, `ls`) without
asking. If an agent must never use a tool, put it in `deny`.

Give an agent that reads text from strangers as little as possible. Bulma reads public CVE
descriptions, which could contain malicious instructions, so she has no shell and can't write files:

```json
"tools": {
  "allow": ["Skill", "mcp__office__check_cves", "mcp__office__read_cve_board"],
  "ask": ["WebFetch"],
  "deny": ["Bash", "Write", "Edit", "NotebookEdit", "Agent", "WebSearch"]
}
```

## Office tools (MCP)

Names without a prefix (`Skill`, `Read`, `Bash`) are built into Claude Code. Names like
`mcp__office__check_cves` are our own functions, offered over MCP (Model Context Protocol):
`mcp__` + server name (`office`) + `__` + tool name. Write the full name in `agent.json`;
the office dialog shows only the last part.

| Tool | What it does |
|---|---|
| `mcp__office__check_cves` | runs the CVE scanner, for everything or one topic, and updates the board |
| `mcp__office__read_cve_board` | reads the board without checking the sources |
| `mcp__office__queue_report` | hands finished work to the report queue (Elliot) |
| `mcp__office__read_returned_request` | reads a request that came back with questions (Elliot) |
| `mcp__office__read_report_request` | reads one request from the queue (Laboon) |
| `mcp__office__return_report_request` | returns a request with questions instead of guessing (Laboon) |
| `mcp__office__save_report` | renders and stores the finished report (Laboon) |

The `office` MCP server is part of the agent server: nothing to install or start, and no port of
its own. An agent gets only the tools its `allow` or `ask` list names. Other apps (Claude Desktop,
your own Claude Code sessions) can't connect to it.

**Give a tool to another Claude agent:** add its full name to `allow` or `ask`, then restart the
agent server. With only `mcp__office__read_cve_board`, an agent can read the board but not start checks.

**Add a tool:** write `{ name, description, schema, run }` (see `server/cve/cveTools.js`; `schema` is a
set of zod fields, `run` returns plain data) and add it to `officeTools` in `server/index.js`.

## Where agents actually run

`npm run agents:prepare` checks every manifest and builds each agent's
**workspace** outside the repo (default `%LOCALAPPDATA%\cyber-samurai-hq\workspaces\<id>`,
override with `HQ_WORKSPACES`):

| Runtime | Instructions | Skills |
|---|---|---|
| claude | `CLAUDE.md` | `.claude/skills/` |
| dsh, mock | `AGENTS.md` | `.agents/skills/` |

The instruction file is `_office/AGENTS.md` followed by the agent's `AGENTS.md`.
Generated files are rebuilt every time, so edit them here, never in the workspace.
The agent's own output goes in the workspace's `work/` folder, which is never touched.

Workspaces live outside the repo because both harnesses also read instruction
files from parent folders: inside the repo, an agent would inherit the app's
own CLAUDE.md, and its file and shell tools would run in the app's code.

## Add an agent

1. Copy `goku/` to `agents/<id>/`; edit `agent.json` (`id` = folder name) and `AGENTS.md`.
2. Add skills under `skills/<name>/SKILL.md`, list them in `agent.json`.
3. `npm run agents:prepare`: fix anything it reports.
4. For the map: extract the character's sprites (see the root README) and add an
   `AgentSpawns` point named after the id, or rely on its `workstation`.

The office (`npm run dev`) picks up `agent.json` changes and reloads. The agent server
(`npm run server`) rebuilds the workspaces when it starts, so restart it after changing an agent.

## Runtimes on the agent server

| Runtime | Status | Permission modes |
|---|---|---|
| `claude` | runs on the Claude Agent SDK (`ANTHROPIC_API_KEY`, else your local Claude Code login) | `ask` → tools outside `allow` ask in the dialog; `read-only` → no Write/Edit/Bash, never asks; `workspace-write` → file edits in the workspace auto-approved |
| `mock` | scripted events, no model | — |
| `dsh` | not built yet: the agent shows as unavailable | — |
