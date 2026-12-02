# Agent Village (`agents-virtual-world`)

A local developer tool that watches any project's AI builders as an original isometric village and fleet view. Each building represents an area of your repository, its level comes from finished tasks in your tracker, checks light up at the Proving Ground, and builders walk between buildings as they work.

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

Open `http://127.0.0.1:4319` in your browser. A scripted work session loops through buildings, runs checks (showing pass/fail states), and sends sample fleet messages while reading real task counts and git commits from the watched folder.

Watch any real project on your machine:

```bash
node bin/avw.mjs serve --project ../my-project
```

Pass `--port <number>` (or set `AVW_PORT`) to use a different port.

---

## Config file (`agents-village.config.json`)

Place an optional `agents-village.config.json` in the root of your watched project. If the file is missing, Agent Village falls back to sensible generic defaults. If the file is invalid, Agent Village reports the exact problem in plain words and stops safely.

See [examples/agents-village.config.json](examples/agents-village.config.json) for a full sample. Supported options:

| Option | Purpose | Default |
| :--- | :--- | :--- |
| `projectName` | Title shown in the header and browser tab | Folder name |
| `port` | Local HTTP port (`1`–`65535`) | `4319` |
| `tasksFile` | Relative path to your Markdown tasks table | `plan/TASKS.md` (falls back to `TASKS.md`) |
| `statusColumn` | Header name of the status column in your tasks table | `Status` |
| `buildings` | Array of `{ id, name, about, paths, taskPrefixes, shape? }` | Generic software layout (`workshop`, `engine_house`, `vault`, `archive`, `proving_ground`, `gatehouse`, `town_square`) |
| `gates` | Array of `{ id, name, commandPatterns }` matched against shell commands | `typecheck`, `lint`, `tests`, `build` |
| `commitSignatures` | Tags in git commit subjects marking tools without hooks, e.g. `["[antigravity]"]` or `{ id, name, pattern }` | `["[claude-code]", "[antigravity]"]` |
| `squads` | Optional array of `{ id, name, focus, homes?, shape?, tone? }` for the Fleet view | `[]` |
| `coverageDir` | Optional folder containing `<squad-id>.json` coverage arrays | `fleet/coverage` |
| `messageLog` | Relative path to the JSON Lines message log | `fleet/messages.jsonl` |

Notes:
- `commandPatterns` accepts plain command words (e.g. `"pytest"`, `"npm test"`) or regex strings wrapped in slashes (e.g. `"/\\bprettier\\b.*--check/"`).
- `proving_ground`, `gatehouse`, and `town_square` are added automatically if your custom `buildings` list omits them so test runs, git commits, and unmatched files always have a home.

---

## Hooks on and off

Hooks let live Claude Code sessions (and subagents) show up in the village as they read, edit, run checks, and commit.

```bash
# Turn hooks ON for a project
node bin/avw.mjs hooks install --project ../my-project

# Turn hooks OFF for a project
node bin/avw.mjs hooks remove --project ../my-project
```

Restart Claude Code after installing or removing hooks.

What `hooks install` does:
- Edits **only** `<project>/.claude/settings.local.json` (your per-PC ignored settings file) and never touches `.claude/settings.json`.
- Keeps your existing permissions and other hooks intact.
- Points at this tool's absolute hook path (`src/hook.mjs`).
- Runs asynchronously with a short timeout: if the village server is not running, the hook exits `0` immediately and never slows down or blocks Claude Code.

---

## Privacy and safety

Only minimal metadata ever leaves Claude Code to your own computer (`127.0.0.1`):
- Event name (`SessionStart`, `PreToolUse`, `PostToolUse`, `SubagentStart`, etc.)
- A 12-character SHA-256 hash of the session ID
- Agent ID / type and tool name
- **Project-relative** file path for file tools (files outside the repo become `"(outside repo)"`; the UI displays only the file base name)
- For shell commands: only the program name and a matched category (`typecheck`, `lint`, `tests`, `git_commit`, etc.)

Never sent or stored: file contents, prompts, full shell commands, tool output, transcript paths, or secrets.

Server guards:
- Binds `127.0.0.1` only.
- Rejects requests with non-local `Host` headers (`421`).
- Enforces `application/json` content types (`415`), `8 KB` body caps (`413`), schema validation (`400`), no CORS headers, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and strict `Content-Security-Policy` (`default-src 'self'`).
- All DOM updates use `createElement` and `textContent` only (never `innerHTML`).

---

## Fleet message board (`avw msg`)

Agents and coordinators can post plain-text handoffs, questions, answers, blockers, done notes, and status notes to each other, to a squad, to `coordinator`, `founder`, or `all`.

Works with the server running (posts to `POST /fleet/messages`) or stopped (validates and appends directly to your configured `messageLog`):

```bash
# Send a message (prints the new message id)
node bin/avw.mjs msg send --project ../my-project \
  --from fleet-qa-lead --to fleet-ui-lead --kind question \
  --subject "Which test fixtures cover auth?" --body "Need cases for token expiry." \
  --ref QA-01 --ref docs/GUIDE.md

# Read an inbox (use --members to include messages to individuals in a squad)
node bin/avw.mjs msg inbox --project ../my-project --to fleet-ui-lead --limit 20
node bin/avw.mjs msg inbox --project ../my-project --to ui --members --json

# Read a conversation thread
node bin/avw.mjs msg thread m-1764700000000-ab12 --project ../my-project
```

Kinds: `handoff`, `question`, `answer`, `blocker`, `done`, `note`. Reply with `--reply <message-id>`.

Never put secrets, API keys, tokens, passwords, or private customer data in a message — use `--ref path/in/repo` instead. The board rejects credential-like patterns and never echoes them back.

---

## Fleet view

Click the **Fleet** tab at the top of the village page (or open `http://127.0.0.1:4319/#fleet`) to inspect:
- **Squad districts** arranged around the central Town Hall (`Coordinator · Founder`).
- **Member counts** (counted from `.claude/agents/fleet-<squad>-*.md` in the watched project) and **active builders**.
- **Coverage bars** (`Built`, `Partial`, `Gap`, `Not needed`) read from `<coverageDir>/<squad>.json`.
- **Animated message runners** carrying shape-coded packets across the map as new messages arrive on the board (message bodies stay in the log/CLI and are not streamed to `/state`).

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

Licensed under the [MIT License](LICENSE).
