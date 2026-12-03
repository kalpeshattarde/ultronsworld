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

---

## Standard Operating Workflow

### 1. Start or Reuse Local Server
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
   All `18` test files (`152` tests) and Prettier checks must pass cleanly before committing.
