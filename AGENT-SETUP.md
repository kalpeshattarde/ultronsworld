# Agent Setup Guide (UltronView)

UltronView watches **all** AI coding assistants simultaneously—via native Claude Code hooks, universal CLI telemetry (`ultronview emit` / `POST /events`), git commit signatures, and live file modification scans.

---

## 1. CLI & Runner Options

| Install Method | Command Prefix | Notes |
| :--- | :--- | :--- |
| **Global install** (recommended for hooks) | `npm install -g ultronview` → `ultronview` | Persistent `ultronview` and short `avw` commands on `PATH`; hooks keep a stable path |
| **npx** (no install) | `npx ultronview` | Fine for `demo`, `serve`, `ensure`, `emit` and `export`. Hooks installed this way point into npx's cache, which npm may clear, so the CLI warns |
| **Local clone** (developing UltronView) | `node /path/to/ultronview/bin/avw.mjs` | Uses vendored `three` (`node_modules/three`) directly |

---

## 2. Claude Code Integration (Automatic Hooks)

Install the native `.claude/settings.local.json` hook for any target repository without modifying `.claude/settings.json`:

```bash
# Install event streaming hooks only
ultronview hooks install --project /path/to/your-repo

# Install hooks + automatic background server startup on SessionStart (--autostart)
ultronview hooks install --project /path/to/your-repo --autostart

# Remove UltronView hooks cleanly
ultronview hooks remove --project /path/to/your-repo
```

### How Hook Detection Works (`src/hook.mjs` & `src/install-hooks.mjs`)
- Hook events subscribed: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Stop`, `PreCompact`, `SessionEnd`.
- Existing settings in `.claude/settings.local.json` are preserved; `LEGACY_MARKERS` upgrades older paths (`agent-village/hook.mjs`, `agents-virtual-world/src/hook.mjs`, `ultronsworld/src/hook.mjs`, `ultronview/src/hook.mjs`).
- `--autostart` spawns `ultronview ensure` detached at most once per `10,000 ms` cooldown per project key and **always exits `0`** so Claude Code is never blocked when the visualizer is stopped.
- A file outside the project but inside a **neighbour village** the same server shows is sent as that village's hashed key and the path inside it (`target`), so the robot flies over to work there. Folder names and absolute paths are never sent.
- **Command Composer notes:** at a lead agent's `PostToolUse` and `Stop`, the hook asks the village for a waiting note, sending a fresh random nonce. The note comes back signed with the key in `~/.ultronview/steer.key` (a key an older install left in `~/.agent-village` is still read); the hook checks the signature and prints `{"decision":"block","reason":"<note>"}`, which Claude Code hands to the agent. A note with a bad signature is ignored. Helpers never take their lead's notes.
- **`AVW_SESSION`:** a run the village starts from the Command Composer carries `AVW_SESSION` (and `AVW_PORT`). The hook reports under that session, so the run's events land on the robot the village already shows for it.

---

## 3. Antigravity, Codex/ChatGPT, Gemini, Cursor & Local LLMs

Non-Claude coding agents report live activity with two complementary mechanisms:

### A. Live `ultronview emit` Pings
```bash
# 1. Start (or reuse existing) server for your project
npx ultronview ensure --project /path/to/your-repo --port auto

# 2. Emit session start and tool events (auto-discovers port from avw-instances.json)
npx ultronview emit --project /path/to/your-repo --provider antigravity --event SessionStart --name "Prime-Antigravity"
npx ultronview emit --project /path/to/your-repo --provider chatgpt --event PreToolUse --tool Edit --path src/api/auth.ts
npx ultronview emit --project /path/to/your-repo --provider gemini --event PostToolUse --tool Bash
npx ultronview emit --project /path/to/your-repo --provider local --name "Local LLM" --event Stop
```

- Without `--session`, `ultronview emit` uses one session per provider and project, so agents in two villages never look like one session. Inside a run the village started (Command Composer), it uses `AVW_SESSION` instead, so a Codex run's pings land on the robot the village made for it. `--session` always wins.
- `--path` may point into a neighbour village the same server shows (for example `../api/src/auth.ts`): the robot flies over to work there.

### B. Commit Signature Detection (`src/repo-scan.mjs`, `src/config.mjs`)
Commits whose subject includes configured tags automatically animate the matching builder walking to the **Gatehouse** on each repository scan:
- Default signatures: `claude-code`, `antigravity`, `chatgpt`, `codex`, `gemini`, `cursor`, `copilot`, `aider`, `local`, `ollama` (e.g., `[antigravity]`, `[claude-code]`).

### C. Working-Tree Edit Pulse
Any file modified within the last `20` seconds (`ACTIVE_EDIT_WINDOW_MS = 20_000`) lights up its mapped building even if hooks or `emit` pings are not firing.

---

## 4. Multi-Project Orchestration Modes

1. **Separate Per-Project Localhost Servers:**
   ```bash
   npx ultronview ensure --project /path/to/api --port auto
   npx ultronview ensure --project /path/to/web --port auto
   npx ultronview list
   ```
   Each project gets its own isolated port (`4319`, `4320`, ...). `ultronview emit --project <dir>` and `ultronview msg --project <dir>` look up the owning port automatically via `os.tmpdir()/avw-instances.json`.

2. **Combined Neighbour Villages on One 3D Map:**
   ```bash
   npx ultronview serve --project /path/to/frontend --project /path/to/backend --project /path/to/worker --port 4319
   # or comma-separated:
   npx ultronview serve --projects /path/to/frontend,/path/to/backend --port 4319
   ```
   When an agent works on a file in another village on the map, its robot flies there, works at the building that owns the file, and flies home when it is done (on work at home, at the end of its turn, or after 45 s with no work over there).

   Or declare `"neighbors"` permanently inside your primary project's `agents-village.config.json`:
   ```json
   {
     "projectName": "Primary App",
     "port": 4319,
     "neighbors": [
       { "id": "api", "name": "API Service", "path": "../api-service" }
     ]
   }
   ```

---

## 5. Fleet Agent Messaging (`ultronview msg`)

Agents can exchange structured handoffs, questions, answers, blockers, and completion notes even when offline:

```bash
npx ultronview msg send --project . --from ui-lead --to api-lead --kind handoff \
  --subject "Auth endpoints ready" --body "Connected login form to /api/auth." --ref src/auth.ts
npx ultronview msg inbox --project . --to api-lead --limit 20
npx ultronview msg thread <message-id> --project .
```
Messages with credential-looking patterns (`sk-ant-`, `AKIA...`, `ghp_`, `xoxb-`, JWTs, PEM keys, inline `password=`) are rejected before writing.

---

## 6. Agents Started from the Village (Command Composer)

The **Command** box in the village side panel can start a new Claude Code or Codex run in a village's folder, or leave a note for a running Claude Code lead agent. For those runs:

- The village finds the CLI on `PATH`, or at the absolute path in `AVW_CLAUDE_BIN` / `AVW_CODEX_BIN`. It runs it with an argument list and no shell: `claude -p` or `codex exec -`, with the prompt on stdin. **Let it edit files** adds `--permission-mode acceptEdits` (Claude Code) or `--sandbox workspace-write` (Codex).
- The run gets `AVW_SESSION`, `AVW_PORT` and `ULTRONVIEW_PORT`, so the project's Claude Code hooks, or `ultronview emit` calls in a Codex run, report as its robot. Without hooks or pings the robot still shows while the process runs.
- Codex needs the folder to be a git repository (`codex exec` refuses others unless told to skip that check, which the village never does).
- Notes need the project's Claude Code hooks (`ultronview hooks install`; no `--guard` needed).
- The village keeps no output from a run. Read the session in Claude Code or Codex.
