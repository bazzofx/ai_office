# Cyber Samurai HQ

A top-down office where AI agents appear as animated characters. Click one to give it
a task and watch it work. Agents are defined in `agents/`, each with its own instructions,
skills and tool limits:

| Agent | Role | Status |
|---|---|---|
| Goku | Security Engineer | runs on Claude |
| Bulma | CVE Analyst, keeps the CVE board | runs on Claude |
| Elliot | Pen Tester, only for targets we own or may test in writing | runs on Claude |
| Laboon | Report Writer, works through the report queue | runs on Claude |

## Run

```powershell
npm install
npm run dev      # http://127.0.0.1:5173  (add ?debug to start with the map overlay)
npm test         # unit tests (vitest)
npm run build    # static build in dist/
npm run agents:prepare   # check agents/ and build each agent's workspace (no model calls)
npm run server   # agent server on 127.0.0.1:8787: runs agents' tasks (your Claude Code login, or ANTHROPIC_API_KEY)
npm run server:mock      # same, but every agent runs the scripted mock (no model calls, no cost)
```

Run the office (`npm run dev`) and the agent server side by side; Vite proxies `/ws`
and `/api` to it. Claude agents use, in order: `ANTHROPIC_API_KEY` from `.env` (copy
`.env.example`), else the signed-in local Claude Code (`claude auth status`). On the Claude
Code login, tasks count against your Claude plan, and the dialog's cost is only the
API-price estimate. That login is for your own use on this machine: if you offer the office
to other people, give it an API key (`HQ_CLAUDE_AUTH=api-key` disables the login fallback).

## Giving an agent a task

Click a character (or **Give a task…** in the sidebar) to open its dialog: its portrait
(`character.json` → `portrait.image`, e.g. Goku's `portrait.png` card, or a crop of the sprite sheet), the conversation, and a task box (Enter sends, Shift+Enter is a new line).
The task goes to the agent server, which runs it on the agent's runtime in its workspace
(Goku: Claude Agent SDK with his CLAUDE.md and skills). While it runs:

| Agent is… | Office shows |
|---|---|
| reasoning (thinking, writing) | **Thinking** sprite |
| running a tool (reading, searching, a skill, a subagent) | **Working**: Goku's power-up |
| done | idle, outcome in the dialog (with time and cost) |

Each step appears in the dialog: ▸ tools, ✦ skills, ☐ planned tasks (TaskCreate),
⇢ work delegated to a subagent. Tools listed under `tools.ask` in `agent.json` (Goku: Bash)
wait for **Allow once / Deny** in the dialog, which shows the whole command (denied after 5 minutes). Read-only shell
commands (`whoami`, `ls`, `git status`…) are approved by Claude Code itself without asking. **Stop** cancels the task;
the next task continues the same conversation until **New chat**.

## Agent instructions, skills and tools

- **Instructions:** every agent has its own. Edit `agents/<id>/AGENTS.md`; the server adds the
  shared office rules and generates the agent's `CLAUDE.md` from it.
- **Skills** are instructions for a kind of task. An agent only gets the ones listed in its
  `agent.json`. Your personal `~/.claude/skills` are not loaded.
- **Tools** are what it can do, set by `allow` / `ask` / `deny` in `agent.json`. A skill never
  grants a tool. Put anything an agent must never use in `deny`.
- **Office tools** (`mcp__office__…`) are functions of this app, such as Bulma's CVE check,
  offered to agents by a small MCP server inside the agent server.

Restart the agent server after changing an agent. Details: [agents/README.md](agents/README.md).

### Switching an agent's model (Elliot)

**Admin → Elliot's model** runs Elliot on a different provider without changing anything
else — his tools, skills, approvals and the office MCP all keep working, because every
provider is reached through its Anthropic-compatible endpoint:

| Provider | Needs | Models |
|---|---|---|
| Claude (default) | `ANTHROPIC_API_KEY` or your Claude Code login | the agent's own model |
| DeepSeek | `DEEPSEEK_API_KEY` in `.env` | `deepseek-v4-pro`, `deepseek-flash` |
| OpenRouter | `OPENROUTER_API_KEY` in `.env` | any OpenRouter model id |
| Ollama (local) | Ollama 0.14+ running | your local models (the panel lists them) |

Keys live in `.env` (see `.env.example`); the office never sends them to the browser.
Add a key, restart the agent server, then pick the provider and model in the panel. The
choice is saved per agent and used for the next task; a running conversation keeps its
model until **New chat**. The plumbing is generic — other agents can be added the same way.

## Bulma and the CVE board

Bulma (CVE Analyst) looks for new vulnerabilities and posts the important ones to the
**CVE board** (top bar; slides in from the right). Each entry shows its CVSS score, whether it is
exploited, its EPSS chance of being exploited, and links to the sources. Mark it **to triage**,
**dismiss** it, or restore it later; a dismissed CVE stays dismissed when it is found again.

- **Automatic checks** run while the agent server runs (hourly by default). They use
  `server/cve/scanner.py` (Python 3.10+, standard library only) on free public feeds and pages:
  no API keys, no model calls.
- **Check now** on the board does the same on demand, for everything or one topic ("Node.js").
- **Ask Bulma** in her dialog ("what is the latest CVE on Node.js?"): she runs the same scanner
  through the `check_cves` tool, updates the board and explains the result. This uses Claude.

**Admin → Bulma** sets the sources (plus your own RSS/Atom feeds), the frequency, the lowest CVSS
score, the look-back period and the topics with their keywords. The NVD feed covers the last
8 days; for older CVEs a check relies on the other sources.

Board and settings are stored in `%LOCALAPPDATA%\cyber-samurai-hq\data` (`HQ_DATA` to change it).
The Admin panel has no login: the agent server only accepts the office page on this machine.

## Laboon and the report queue

When Elliot finishes a scan, test or review he hands the result to the **Report queue** (top bar,
opens beside the CVE board) with his `queue_report` tool. It waits there under **Needs you**:
read the hand-over, evidence included, then press **Approve** (or **Archive** to drop it). Laboon
picks up approved requests as soon as she is free, one at a time. Nothing is written, and no Claude
usage is spent on it, before you approve.

- **Reports** lists the finished ones: open them in the browser, download them, or print to PDF.
  Each is one HTML file with everything built in, so it can be sent as it is.
- **Layout**: `public/reference/global_report.css` and `cyber_samurai_banner.jpg`, applied by
  `server/reports/renderReport.js`. A CSS change shows in reports written after it (**Write again**
  redoes an old one).
- Laboon only writes the wording. Severity, status, evidence and the list of findings are printed
  from Elliot's request; a report that drops, adds or repeats a finding is refused.
- If the hand-over contradicts itself or has a gap she would have to guess at, Laboon returns it with
  questions, under **Needs you**. **Ask the tester** lets Elliot answer in the conversation where he
  did the work; his new version needs your approval again. **Write as it is** has her write it
  with the gaps named under limitations.
- A failed report stays in the queue with its reason until you press **Try again**. Click Laboon to
  ask for a change to a finished one ("shorten the summary of R-0003").

Requests and reports are stored in `%LOCALAPPDATA%\cyber-samurai-hq\data\reports` and can hold
confidential findings. The mock server keeps its samples in `reports-mock`.

## Controls

| Key | Action |
|---|---|
| W A S D / arrows | move (diagonals same speed) |
| Shift | run |
| Click a character | open its dialog: give it a task |
| Click the floor | walk there (A* path) |
| T | think (toggle) |
| C | character's special action (Goku: power up) |
| G, F2 or ` | debug overlay: floor, collision, rooms, occluders, places, path, cursor x/y |

The sidebar shows the agent's name, role, state, room and place, buttons for
the same actions, "Go to" for every place, Auto roam, and an activity log.

## Project layout

```
agents/                      agent definitions: <id>/agent.json, AGENTS.md, skills/ (see agents/README.md)
server/cve/                  CVE board: scanner.py (sources, ranking), CveService (schedule, storage), cveTools
server/reports/              report queue: ReportQueue (order, storage), reportTools, renderReport (HTML)
server/officeTools.js        gives an agent the office's own tools (mcp__office__*)
server/                      agent server (Node): index.js (HTTP + WebSocket), AgentHub (task runs,
                             approvals), runtimes/ (ClaudeRuntime, MockRuntime), agents/ (registry,
                             workspaces, roster plugin)
shared/                      used by server and app: agent manifest + event schema
public/                      static data, served as-is
  maps/office.tmj            Tiled map (source of truth for the floor plan)
  assets/backgrounds/        office.png (art), office_foreground.png (generated overlay)
  assets/characters/<id>/    <id>_atlas.png/.json (from extract_sprites.py), character.json
src/
  main.js                    wires bus + agent model + Phaser game + DOM UI
  core/EventBus.js           the only link between game and UI
  agents/                    AgentConfig (validation), AgentManager (models, activity log),
                             AgentStateManager (agent events -> character states)
  net/AgentServerClient.js   WebSocket link to the agent server
  game/scenes/               BootScene (staged loading), OfficeScene (composition)
  game/map/                  TiledMap parser, geometry, ForegroundLayer
  game/navigation/           Walkability (collision rule), NavGrid (A*)
  game/agents/               AgentController (movement/activity logic, no Phaser)
  game/animation/            AnimationRegistry, resolveAnimation
  game/entities/Character.js sprite + shadow + name tag
  game/input/, game/debug/   keyboard, debug overlay
  ui/                        AgentPanel, ActivityLog, AgentDialog (portrait, tasks, approvals), CveBoard,
                             AdminPanel + admin/ (one file per section), styles.css, panels.css
tools/                       map conversion and foreground generation
office/                      legacy canvas POC (still runs at /office/index.html)
sprites/<id>/                extracted frames, GIFs, preview.html (dev only)
reference/                   original art and character sheets
```

## Editing the map

Open `public/maps/office.tmj` in [Tiled](https://www.mapeditor.org/). All
coordinates are background pixels (origin top-left). Collision is tested at the
character's **feet**:

> a position is allowed when it is inside some **Walkable** shape and outside
> every **Collision** shape.

| Layer | Contents |
|---|---|
| Background | image layer, the office art |
| Walkable | floor rectangles / polygons / ellipses |
| Collision | furniture, plants, anything blocking inside the floor |
| Interactables | point per place: `id`, `room`, `face`, `action` (on arrival) |
| AgentSpawns | point named after the agent id, `face` |
| Foreground | rectangle around a tall prop (plant); `sortY` = depth line. Layer property `image` = overlay |
| Triggers | room rectangles, `id` property, display name = object name |

After changing Foreground rectangles, rebuild the overlay (keeps only foliage pixels):

```powershell
python tools/make_foreground.py
```

`tools/mapjs-to-tmj.mjs` generated the map from the legacy `office/map.js`.
Re-running it **overwrites** office.tmj, so only use it if you go back to
editing map.js.

## Adding a character / agent

1. Cut its sheet into an atlas (`python extract_sprites.py <id>`; a new sheet needs its layout added there) into
   `public/assets/characters/<id>/`: 128 px high frames (Elliot's are 192 wide for the
   things beside him), feet on the same baseline,
   one row per animation (`walk_*`, `idle_*`, `thinking`, specials).
2. Add `character.json` next to it (copy Goku's): `scale`, `speed`, `special`,
   `holds`, `fallbacks` for states without art (`working`, `error`), `tints`.
3. Define the agent in `agents/<id>/` (see [agents/README.md](agents/README.md))
   and add a spawn point in the map. The office roster (`/config/agents.json`)
   is built from those manifests.

No engine code changes are needed. Missing `*_left` animations are flipped from `*_right`.
# ai_office
