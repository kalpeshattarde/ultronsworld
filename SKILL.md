---
name: ultronsworld-operator
description: Operate, integrate, customize, and verify ultronsworld (Agent Village) 3D/2D AI workspace visualizations for single or multi-project repositories.
---

# `ultronsworld` Agent Skill (`SKILL.md`)

Use this skill when launching, wiring up, customizing, or modifying `ultronsworld` (`avw`).

---

## When to Activate
- Starting a local 3D visualizer (`avw serve` / `avw ensure`) for one project or combined neighbour villages.
- Wiring Claude Code hooks (`avw hooks install`) or sending live telemetry (`avw emit` / `avw msg`).
- Adding domain themes, robot tools, 3D geometries, UI views, or updating `examples/village-preview.html`.
- Sending a run or a note to an agent from the village's Command Composer (`POST /control/prompt`).

---

## Standard Operating Workflow

### 1. Start or Reuse Local Server
- **License:** every command except `help`, `list`, `activate`, `deactivate`, `status` and `hooks remove` needs one. Run `node bin/avw.mjs activate <key>` once per machine (`AVW_PRO=1` when developing this repository).
- **Single project:**
  `node bin/avw.mjs ensure --project <dir> --port auto`
- **Combined neighbour world:**
  `node bin/avw.mjs ensure --project <dirA> --project <dirB> --port 4319`
- **Check active instances:**
  `node bin/avw.mjs list`

### 2. Stream Agent Progress
- **Edit activity:**
  `node bin/avw.mjs emit --project <dir> --provider <antigravity|chatgpt|gemini|local> --event PreToolUse --tool Edit --path <rel-path>`
- **Subagent completion / idle:**
  `node bin/avw.mjs emit --project <dir> --provider <provider> --event Stop`
- **Inside a run the village started:** `AVW_SESSION` is set, so `emit` without `--session` reports as that run's robot.
- **Fleet board coordination:**
  `node bin/avw.mjs msg send --project <dir> --from <sender> --to <target> --kind <handoff|question|answer|blocker|done|note> --subject "<summary>" --body "<details>"`

### 3. Code Modification Checklist
1. Keep pure domain/layout/projection/model logic decoupled from DOM & Three.js so existing Vitest suites continue running in Node.
2. Never use `innerHTML`; build DOM nodes exclusively via `createElement` + `textContent`.
3. Keep `examples/village-preview.html` free of `<script type="module">` and external `<script src=...>`.
4. After edits, run:
   ```powershell
   npm run format:check; if ($LASTEXITCODE -eq 0) { npm test }
   ```
   All `30` test files (`428` tests) and Prettier checks must pass cleanly before committing.
5. Keep `POST /control/prompt` safe: `spawn` with an argument array and `shell: false`, the prompt on stdin, a registered village root only, and never log or store the command (see `AGENTS.md`).
