# Agent Village (`agents-virtual-world`)

A local developer tool that watches any project's AI builders (Claude Code, ChatGPT/Codex, Gemini, Antigravity, Cursor, Copilot, Aider, or local LLMs like Ollama) as an original isometric village and fleet view. Each building represents an area of your repository with a wall plaque icon, its level comes from finished tasks in your tracker, checks light up at the Proving Ground, and builders show topic-wise engineering animations (mechanics with wrenches and sparks, security scanners, UI drafting boards, test gauges, and neural nodes).

Built with Node 22+ built-ins, plain HTML/CSS/Canvas 2D, and **zero runtime dependencies**. It runs strictly on your own computer (`127.0.0.1`) and is never shipped to customers.

---

## Clone and run

Requires **Node.js 22+** (no `npm install` is needed just to run the CLI; `npm install` is only for running tests and Prettier).

```bash
git clone https://github.com/kalpeshattarde/agents-virtual-world.git
cd agents-virtual-world
```

Try the included generic example project in demo mode:

```bash
node bin/avw.mjs serve --project examples --demo
```

Open `http://127.0.0.1:4319` in your browser. A scripted multi-agent session loops through buildings, runs checks (showing pass/fail states), and sends sample fleet messages while reading real task counts and git commits from the watched folder.

Watch any real project on your machine:

```bash
node bin/avw.mjs serve --project ../my-project
```

Pass `--port <number>` (or set `AVW_PORT`) to use a different port.

---

## Day/Night & Full-Screen Modes

- **Day / Night mode:** Click **Night mode** / **Day mode** in the header (or add `?theme=night` to the URL). Buildings switch on warm lit windows and village street lanterns glow across the 11×11 grounds.
- **Full-screen Village mode:** Click **Full screen** (or press `F`) to hide the header and side panel and view **only** the Village or Fleet map across the full screen. Press `F`, `Esc`, or click **Exit full screen** to return.

---

## Watching ALL AI builders live (Claude, ChatGPT, Gemini, Antigravity, Local LLMs)

Agent Village listens to all AI builders in four ways at once:
1. **Claude Code hooks:** `avw hooks install` streams real-time tool/subagent events.
2. **Any AI agent via `avw emit` or `POST /events`:** Any tool (ChatGPT/Codex, Gemini CLI, Cursor, Ollama/local script, Aider) can send live session pings:
   ```bash
   node bin/avw.mjs emit --project ../my-project --provider chatgpt --event PreToolUse --tool Edit --path src/api/auth.ts
   node bin/avw.mjs emit --project ../my-project --provider local --event PreToolUse --tool Read --path docs/guide.md
   ```
3. **Commit signatures:** Commits tagged with `[antigravity]`, `[codex]`, `[chatgpt]`, `[gemini]`, `[cursor]`, `[copilot]`, `[aider]`, `[local]`, or `[ollama]` automatically bring that builder to the Gatehouse with its latest commit.
4. **Live modified files:** Even without hooks, edits in the working tree within the last 20 seconds light up the matching building on the village scan.

---

## Auto-start prompt and background starter

Because browsers cannot launch local OS processes directly, you have two easy ways to auto-start the backend:

1. **One command (`avw ensure`):** Starts the server detached in the background only if it is not already running:
   ```bash
   node bin/avw.mjs ensure --project ../my-project
   ```
2. **Opt-in hook auto-start:**
   ```bash
   node bin/avw.mjs hooks install --project ../my-project --autostart
   ```
   When Claude Code starts a session and the village server is down, the hook starts it in the background automatically.
3. **Universal AI auto-start prompt:** Run `node bin/avw.mjs prompt --project ../my-project` (or click **Copy AI auto-start prompt** in the browser panel) and paste into Claude Code, ChatGPT, Gemini, Cursor, or Antigravity:
   > Before starting work, ensure Agent Village is running locally: check `http://127.0.0.1:4319/state`, and if it is not responding, run `node /path/to/agents-virtual-world/bin/avw.mjs ensure --project .` in the background. Ping `avw emit` as you edit files so I can watch you live.

---

## Config file (`agents-village.config.json`)

Place an optional `agents-village.config.json` in the root of your watched project. If missing, Agent Village uses sensible generic defaults. If invalid, Agent Village reports the problem in plain words and stops safely.

See [examples/agents-village.config.json](examples/agents-village.config.json) for a full sample. Supported options:

| Option | Purpose | Default |
| :--- | :--- | :--- |
| `projectName` | Title shown in the header and browser tab | Folder name |
| `port` | Local HTTP port (`1`–`65535`) | `4319` |
| `tasksFile` | Relative path to your Markdown tasks table | `plan/TASKS.md` (falls back to `TASKS.md`) |
| `statusColumn` | Header name of the status column in your tasks table | `Status` |
| `buildings` | Array of `{ id, name, about, paths, taskPrefixes, shape? }` | Generic software layout (`workshop`, `engine_house`, `vault`, `archive`, `proving_ground`, `gatehouse`, `town_square`) |
| `gates` | Array of `{ id, name, commandPatterns }` matched against shell commands | `typecheck`, `lint`, `tests`, `build` |
| `commitSignatures` | Tags in git commit subjects marking tools without hooks | `claude-code`, `antigravity`, `chatgpt`, `gemini`, `cursor`, `copilot`, `aider`, `local` |
| `squads` | Optional array of `{ id, name, focus, homes?, shape?, tone? }` for the Fleet view | `[]` |
| `coverageDir` | Optional folder containing `<squad-id>.json` coverage arrays | `fleet/coverage` |
| `messageLog` | Relative path to the JSON Lines message log | `fleet/messages.jsonl` |

---

## Hooks on and off

```bash
# Turn hooks ON for a project
node bin/avw.mjs hooks install --project ../my-project

# Turn hooks ON with automatic background server launch on SessionStart
node bin/avw.mjs hooks install --project ../my-project --autostart

# Turn hooks OFF for a project
node bin/avw.mjs hooks remove --project ../my-project
```

Restart Claude Code after installing or removing hooks. `hooks install` edits **only** `<project>/.claude/settings.local.json`, points to this tool's absolute hook path (`src/hook.mjs`), and never blocks Claude Code if the server is offline.

---

## Privacy and safety

Only minimal metadata ever leaves Claude Code to your own computer (`127.0.0.1`):
- Event name, 12-character SHA-256 session hash, provider/agent ID/type, tool name
- **Project-relative** file path for file tools (files outside the repo become `"(outside repo)"`; the UI displays only the file base name)
- For shell commands: only the program name and a matched category (`typecheck`, `lint`, `tests`, `git_commit`, etc.)

Never sent or stored: file contents, prompts, full shell commands, tool output, transcript paths, or secrets.

Server guards:
- Binds `127.0.0.1` only.
- Rejects requests with non-local `Host` headers (`421`).
- Enforces `application/json` content types (`415`), `8 KB` body caps (`413`), schema validation (`400`), no CORS headers, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and strict `Content-Security-Policy` (`default-src 'self'`).
- All DOM updates use `createElement` and `textContent` only (never `innerHTML`).

---

## Fleet message board (`avw msg`) & Fleet view

Works with the server running (`POST /fleet/messages`) or stopped (appends directly to `messageLog`):

```bash
node bin/avw.mjs msg send --project ../my-project \
  --from fleet-qa-lead --to fleet-ui-lead --kind question \
  --subject "Which test fixtures cover auth?" --body "Need cases for token expiry." \
  --ref QA-01 --ref docs/GUIDE.md

node bin/avw.mjs msg inbox --project ../my-project --to fleet-ui-lead --limit 20
node bin/avw.mjs msg thread m-1764700000000-ab12 --project ../my-project
```

Switch to the **Fleet** tab to view squad districts, member counts, coverage bars, active leads/specialists, and animated message runners.

---

## Windows notes

- **PowerShell 5.1:** PowerShell 5.1 does not support `&&` chaining; use `;` and check `$LASTEXITCODE` / `$?`.
- **Headless screenshots:** Pages with a live EventSource (`/stream`) stay open forever under `--virtual-time-budget`. Use `--timeout` or drive headless Chrome over `--remote-debugging-port` with Node's built-in `WebSocket`.
- **Narrow phone viewports:** Headless Chrome on Windows clamps `--window-size` around 500 px; use Chrome DevTools `Emulation.setDeviceMetricsOverride` (`width: 375`) to test phone layouts cleanly.
- **Temp paths:** Node on Windows resolves `"/tmp"` to `C:\tmp`; use `os.tmpdir()` in scripts and tests.

---

## Tests and formatting

```bash
npm install
npm test
npm run format:check
```

---

## Credit and licence

Inspired by `paulrobello/claude-office` (MIT); original code and art.
Subagent role ideas adapted cleanly from the open-source template directory at `aitmpl.com`.

Licensed under the [MIT License](LICENSE).
