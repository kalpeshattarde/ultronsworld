# Agent Setup Guide (`ultronsworld`)

`ultronsworld` watches **all** AI coding assistants simultaneously—via native Claude Code hooks, universal CLI telemetry (`avw emit` / `POST /events`), git commit signatures, and live file modification scans.

---

## 1. CLI & Runner Options

| Install Method | Command Prefix | Notes |
| :--- | :--- | :--- |
| **npx** (once published on npm) | `npx -y ultronsworld` | Zero clone required; good for ad-hoc starts and prompts |
| **Global install** (recommended for hooks) | `npm install -g ultronsworld` → `avw` | Persistent `avw` & `ultronsworld` commands on `PATH` |
| **Local clone** | `node /path/to/ultronsworld/bin/avw.mjs` | Uses vendored `three` (`node_modules/three`) directly |

---

## 2. Claude Code Integration (Automatic Hooks)

Install the native `.claude/settings.local.json` hook for any target repository without modifying `.claude/settings.json`:

```bash
# Install event streaming hooks only
node bin/avw.mjs hooks install --project /path/to/your-repo

# Install hooks + automatic background server startup on SessionStart (--autostart)
node bin/avw.mjs hooks install --project /path/to/your-repo --autostart

# Remove ultronsworld hooks cleanly
node bin/avw.mjs hooks remove --project /path/to/your-repo
```

### How Hook Detection Works (`src/hook.mjs` & `src/install-hooks.mjs`)
- Hook events subscribed: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Stop`, `PreCompact`, `SessionEnd`.
- Existing settings in `.claude/settings.local.json` are preserved; `LEGACY_MARKERS` upgrades older paths (`agent-village/hook.mjs`, `agents-virtual-world/src/hook.mjs`, `ultronsworld/src/hook.mjs`).
- `--autostart` spawns `avw ensure` detached at most once per `10,000 ms` cooldown per project key and **always exits `0`** so Claude Code is never blocked when the visualizer is stopped.

---

## 3. Antigravity, Codex/ChatGPT, Gemini, Cursor & Local LLMs

Non-Claude coding agents report live activity with two complementary mechanisms:

### A. Live `avw emit` Pings
```bash
# 1. Start (or reuse existing) server for your project
avw ensure --project /path/to/your-repo --port auto

# 2. Emit session start and tool events (auto-discovers port from avw-instances.json)
avw emit --project /path/to/your-repo --provider antigravity --event SessionStart --name "Ultron-Antigravity"
avw emit --project /path/to/your-repo --provider chatgpt --event PreToolUse --tool Edit --path src/api/auth.ts
avw emit --project /path/to/your-repo --provider gemini --event PostToolUse --tool Bash
avw emit --project /path/to/your-repo --provider local --name "Local LLM" --event Stop
```

### B. Commit Signature Detection (`src/repo-scan.mjs`, `src/config.mjs`)
Commits whose subject includes configured tags automatically animate the matching builder walking to the **Gatehouse** on each repository scan:
- Default signatures: `claude-code`, `antigravity`, `chatgpt`, `codex`, `gemini`, `cursor`, `copilot`, `aider`, `local`, `ollama` (e.g., `[antigravity]`, `[claude-code]`).

### C. Working-Tree Edit Pulse
Any file modified within the last `20` seconds (`ACTIVE_EDIT_WINDOW_MS = 20_000`) lights up its mapped building even if hooks or `emit` pings are not firing.

---

## 4. Multi-Project Orchestration Modes

1. **Separate Per-Project Localhost Servers:**
   ```bash
   avw ensure --project /path/to/api --port auto
   avw ensure --project /path/to/web --port auto
   avw list
   ```
   Each project gets its own isolated port (`4319`, `4320`, ...). `avw emit --project <dir>` and `avw msg --project <dir>` look up the owning port automatically via `os.tmpdir()/avw-instances.json`.

2. **Combined Neighbour Villages on One 3D Map:**
   ```bash
   avw serve --project /path/to/frontend --project /path/to/backend --project /path/to/worker --port 4319
   # or comma-separated:
   avw serve --projects /path/to/frontend,/path/to/backend --port 4319
   ```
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

## 5. Fleet Agent Messaging (`avw msg`)

Agents can exchange structured handoffs, questions, answers, blockers, and completion notes even when offline:

```bash
avw msg send --project . --from ui-lead --to api-lead --kind handoff \
  --subject "Auth endpoints ready" --body "Connected login form to /api/auth." --ref src/auth.ts
avw msg inbox --project . --to api-lead --limit 20
avw msg thread <message-id> --project .
```
Messages with credential-looking patterns (`sk-ant-`, `AKIA...`, `ghp_`, `xoxb-`, JWTs, PEM keys, inline `password=`) are rejected before writing.
