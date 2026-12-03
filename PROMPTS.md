# Agent Village Auto-Start Prompts (`PROMPTS.md`)

- **GitHub Repository:** https://github.com/kalpeshattarde/agents-virtual-world
- **npm Package:** `agents-virtual-world` (`avw` CLI) — once published to npm, run from any folder without cloning:
  ```bash
  npx -y agents-virtual-world serve --project . --demo
  # or install globally:
  npm install -g agents-virtual-world
  avw serve --project . --demo
  ```

Ready-to-paste prompts that tell any AI coding assistant (Antigravity, Claude Code, ChatGPT/Codex, Gemini CLI, Cursor, Copilot, Aider, or local LLMs/Ollama) to automatically start Agent Village on `127.0.0.1` and stream live work updates.

Once started for any repository, Agent Village automatically:
- Profiles the codebase context (`video`, `audio`, `game`, `ai`, `email`, `commerce`, `data`, `mobile`, `web`, or `software`) to adapt agent tool rigs, UI screens, and domain landmarks.
- Grows new feature folders (`src/features/...`, etc.) into machinery and multi-storey buildings as the project expands (`"growth": "auto"`).
- Tracks company hierarchy (`Founder & CEO` -> Teams -> Agents -> Subagents) and live agent-to-agent communication in both **3D Orbit** and the **Agents** tab (`?view=agents`).

> **Command prefix:** If you installed globally via `npm install -g agents-virtual-world`, replace `npx -y agents-virtual-world` with `avw` (or if running from a local git clone, use `node /path/to/agents-virtual-world/bin/avw.mjs`). Run `avw prompt --project <your-project> --npx` to print a pre-filled prompt automatically.

---

## Quick Picker

| Scenario | Best Prompt | Localhost URL(s) |
| :--- | :--- | :--- |
| One repository | [1A. Universal Single-Project Prompt](#1a-universal-single-project-prompt) | `http://127.0.0.1:4319` |
| Always-on `AGENTS.md` / `GEMINI.md` rule | [1B. Persistent Workspace Rule](#1b-persistent-workspace-rule-agentsmd--geminimd) | `http://127.0.0.1:4319` |
| Multiple repos, **separate** windows/ports | [2A. Separate Project-Wise Auto-Port Prompt](#2a-separate-project-wise-auto-port-prompt) | `:4319`, `:4320`, `:4321` |
| Multiple repos, **separate** fixed ports | [2B. Separate Fixed-Port Prompt](#2b-separate-fixed-port-prompt) | Chosen ports |
| Multiple repos, **combined neighbour villages** | [3A. Combined Neighbour Villages Hub Prompt](#3a-combined-neighbour-villages-hub-prompt) | Single `http://127.0.0.1:4319` world |
| Multiple repos configured in `agents-village.config.json` | [3B. Config-Driven Neighborhood Prompt](#3b-config-driven-neighborhood-prompt) | Single `http://127.0.0.1:4319` world |
| Multiple AI builders working together | [3C. Multi-Agent Squad & Neighbour Prompt](#3c-multi-agent-squad--neighbour-prompt) | Shared hub + live Ultron units |

---

## 1. Single Project Auto-Start Prompts

### 1A. Universal Single-Project Prompt

Paste this at the start of any chat or task in **Antigravity, Claude Code, ChatGPT/Codex, Gemini CLI, Cursor, Copilot, or Aider**:

```text
Before starting work on this project, ensure the Agent Village 3D visualizer is running locally:
1. Run `npx -y agents-virtual-world ensure --project . --port auto` in the background (or `node /path/to/agents-virtual-world/bin/avw.mjs ensure --project . --port auto`) and note the `http://127.0.0.1:<port>` URL it prints.
2. Emit a SessionStart ping once:
   `npx -y agents-virtual-world emit --project . --provider <your-tool-name> --event SessionStart --name "<your-name>"`
3. As you read/edit files or run checks/tests, send lightweight `emit` pings:
   `npx -y agents-virtual-world emit --project . --provider <your-tool-name> --event PreToolUse --tool Edit --path <relative-file>`
4. When you finish or run tests, emit `PostToolUse` (or `Stop`) so my 3D village updates live.
```

---

### 1B. Persistent Workspace Rule (`AGENTS.md` / `GEMINI.md`)

Add this section to a project's `AGENTS.md`, `GEMINI.md`, or `CLAUDE.md` so AI agents start the village automatically on every new session:

```markdown
## Agent Village Live Visualizer
- Repo: https://github.com/kalpeshattarde/agents-virtual-world
- At the beginning of every coding session, ensure Agent Village is running for this repo:
  `npx -y agents-virtual-world ensure --project . --port auto`
- Send live progress events during major edits, test runs, and commits:
  - File edit: `npx -y agents-virtual-world emit --project . --provider antigravity --event PreToolUse --tool Edit --path <rel-path>`
  - Check / test pass or fail: `npx -y agents-virtual-world emit --project . --provider antigravity --event PostToolUse --tool Bash`
  - End of turn: `npx -y agents-virtual-world emit --project . --provider antigravity --event Stop`
```

---

### 1C. Claude Code + Auto-Start Hooks Prompt

For Claude Code projects, install the native auto-start hook once (use a permanent global install `npm install -g agents-virtual-world` or cloned repo path so `src/hook.mjs` stays at a stable path):

```text
Set up Agent Village live tracking for this project:
1. Run `avw hooks install --project . --autostart` (or `node /path/to/agents-virtual-world/bin/avw.mjs hooks install --project . --autostart`; do not touch `.claude/settings.json`).
2. Run `avw ensure --project . --port auto` and tell me the localhost URL so I can watch the 3D village while you work.
```

---

### 1D. Local LLM / Ollama / Scripted Agent Prompt

```text
Before modifying files, start the local Agent Village monitor:
1. Run: `npx -y agents-virtual-world ensure --project . --port auto`
2. Before editing any file `<rel_path>`, run:
   `npx -y agents-virtual-world emit --project . --provider local --name "Local LLM" --event PreToolUse --tool Edit --path "<rel_path>"`
3. When done, run:
   `npx -y agents-virtual-world emit --project . --provider local --event Stop`
```

---

## 2. Multiple Projects — Separate Project-Wise Localhost Servers

Use these prompts when you want **each project on its own separate localhost URL and browser tab**.

### 2A. Separate Project-Wise Auto-Port Prompt

`avw ensure --port auto` automatically avoids port collisions across projects (assigning `4319`, `4320`, `4321`, ...) and `avw emit --project <dir>` automatically discovers which port belongs to each project.

```text
I am working across multiple independent projects and want a separate Agent Village localhost server for each project:
1. Start an isolated village server for each project folder using `--port auto`:
   - `npx -y agents-virtual-world ensure --project /path/to/project-a --port auto`
   - `npx -y agents-virtual-world ensure --project /path/to/project-b --port auto`
   - `npx -y agents-virtual-world ensure --project /path/to/project-c --port auto`
2. Run `npx -y agents-virtual-world list` and show me the localhost URL for every running project.
3. Whenever you edit files in one of those folders, emit events with `--project <that-folder>` (port auto-discovers automatically):
   `npx -y agents-virtual-world emit --project <that-folder> --provider <your-tool-name> --event PreToolUse --tool Edit --path <relative-file>`
```

---

### 2B. Separate Fixed-Port Prompt

Use this when you want predictable URLs per project (e.g. API always on `:4319`, Web always on `:4320`):

```text
Ensure separate Agent Village servers are running on dedicated ports:
- Project A (API) on `http://127.0.0.1:4319`:
  `npx -y agents-virtual-world ensure --project /path/to/api-repo --port 4319`
- Project B (Web) on `http://127.0.0.1:4320`:
  `npx -y agents-virtual-world ensure --project /path/to/web-repo --port 4320`

When working in `/path/to/api-repo`, emit to `--port 4319`. When working in `/path/to/web-repo`, emit to `--port 4320`.
```

---

## 3. Multiple Projects — Combined Neighbour Villages (One Shared 3D World)

Use these prompts when you want **multiple projects rendered side-by-side as connected neighbour villages** on a single `127.0.0.1` map!

### 3A. Combined Neighbour Villages Hub Prompt

```text
Start Agent Village in combined neighbour-villages mode so I can watch all projects together on one 3D map:
1. Ensure the combined localhost world is running on port 4319:
   `npx -y agents-virtual-world ensure --project /path/to/frontend --project /path/to/backend --project /path/to/worker --port 4319`
   (Or pass `--projects /path/to/frontend,/path/to/backend,/path/to/worker`.)
2. Tell me to open `http://127.0.0.1:4319` where all projects appear as connected neighbour villages (I can zoom, rotate, switch between 3D Iso / Top-Down / Follow Bot, or click any village pill).
3. Whenever you read or edit files in ANY of the projects, pass that project's folder to `--project` in `emit` so your Ultron robot moves inside the matching neighbour village:
   `npx -y agents-virtual-world emit --project <edited-project-folder> --provider <your-tool-name> --event PreToolUse --tool Edit --path <relative-file>`
```

---

### 3B. Config-Driven Neighborhood Prompt

First add `"neighbors"` to your primary project's `agents-village.config.json`:

```json
{
  "projectName": "Web App",
  "port": 4319,
  "neighbors": [
    { "id": "api", "name": "API Service", "path": "../api-service" },
    { "id": "ml", "name": "ML Worker", "path": "../ml-worker" }
  ]
}
```

Then paste this prompt:

```text
This workspace defines its neighbour projects in `agents-village.config.json` (`neighbors`).
1. Ensure the combined Agent Village neighborhood is running:
   `npx -y agents-virtual-world ensure --project .`
2. As you or subagents work across the main repo or any neighbour directory, emit live events with `--project <directory-path>` so every robot appears on the right neighbour island at `http://127.0.0.1:4319`.
```

---

### 3C. Multi-Agent Squad & Neighbour Prompt

Use this when coordinating multiple AI tools (or subagents) across several repositories at once:

```text
We have multiple AI builders working across our repos (`frontend`, `backend`, `docs`).
1. Boot the combined neighbour-villages world in demo/live mode:
   `npx -y agents-virtual-world ensure --project ./frontend --project ./backend --project ./docs --port 4319`
2. Have each agent/subagent identify itself with `--provider` and `--agent-type` so each shows up with its matching Ultron unit, realistic tool icon, and engineering animation:
   - UI Designer (`frontend`): `--provider antigravity --agent-type ui-designer --tool Edit --path src/App.tsx`
   - Backend Mechanic (`backend`): `--provider chatgpt --agent-type backend-mechanic --tool Edit --path src/server.ts`
   - Security Auditor (`backend`): `--provider claude --agent-type security-auditor --tool Read --path src/auth.ts`
   - QA Tester (`frontend`): `--provider local --agent-type qa-tester --tool Edit --path tests/app.test.ts`
3. Confirm `http://127.0.0.1:4319` is live and tell me once the neighborhood is active.
```

---

## 4. Demo & CLI Prompt Generator Commands

You can also generate customized prompts directly from the terminal:

```bash
# Generate npx-based prompt (after publishing to npm)
node bin/avw.mjs prompt --project ../my-app --npx

# Single-project prompt (local clone path)
node bin/avw.mjs prompt --project ../my-app

# Combined neighbour-villages prompt
node bin/avw.mjs prompt --project ../frontend --project ../backend --project ../worker

# Multiple separate project-wise prompts
node bin/avw.mjs prompt --project ../frontend --project ../backend --separate

# Try the 3D demo right now (single or combined)
node bin/avw.mjs serve --project examples --demo
node bin/avw.mjs serve --project examples --project . --demo
```

Useful URL query parameters when opening `http://127.0.0.1:4319`:
- `?cam=orbit|top|street|follow|cinematic` — start in a specific 3D camera mode
- `?view=agents` or `?view=fleet` — open directly on the Agents Org Chart or Fleet view
- `?render=2d` — switch to Classic 2D isometric canvas mode
- `?theme=night` — enable Night mode with lit windows, lanterns, bloom, and stars
- `?quality=low` / `?links=0` — reduce GPU post-processing or hide 3D agent communication arcs

---

## 5. Publishing to npm (So Any User Can Run `npx agents-virtual-world` or `avw`)

1. Check package contents locally:
   ```bash
   npm pack --dry-run
   ```
2. Sign in to npm and publish publicly:
   ```bash
   npm login
   npm publish --access public
   ```
3. Users worldwide can then launch Agent Village directly via npm:
   ```bash
   npx -y agents-virtual-world serve --project . --demo
   # or install globally:
   npm install -g agents-virtual-world
   avw serve --project .
   ```
