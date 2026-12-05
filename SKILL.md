---
name: ultronview-operator
description: Operate, integrate, customize, and verify UltronView (ultronview) 3D/2D AI workspace visualizations and static showcases for single or multi-project repositories.
---

# UltronView Agent Skill (`SKILL.md`)

Use this skill when launching, wiring up, customizing, or modifying UltronView (`ultronview`, or the short `avw`).

---

## When to Activate
- Starting a local 3D visualizer (`ultronview serve` / `ultronview ensure`) for one project or combined neighbour villages.
- Wiring Claude Code hooks (`ultronview hooks install`) or sending live telemetry (`ultronview emit` / `ultronview msg`).
- Exporting a read-only 3D showcase (`ultronview export`) for GitHub Pages, Vercel or Cloudflare Pages.
- Adding domain themes, robot tools, 3D geometries, UI views, or updating `examples/village-preview.html`.
- Sending a run or a note to an agent from the village's Command Composer (`POST /control/prompt`).

---

## Standard Operating Workflow

### 1. Start or Reuse Local Server
- **Command:** `npx ultronview` (or `ultronview` after `npm install -g ultronview`). Inside a clone of this repository, `node bin/avw.mjs` runs the working copy. There is no license key.
- **Single project:**
  `npx ultronview ensure --project <dir> --port auto`
- **Combined neighbour world:**
  `npx ultronview ensure --project <dirA> --project <dirB> --port 4319`
- **Check active instances:**
  `npx ultronview list`

### 2. Stream Agent Progress
- **Edit activity:**
  `npx ultronview emit --project <dir> --provider <antigravity|chatgpt|gemini|local> --event PreToolUse --tool Edit --path <rel-path>`
- **Subagent completion / idle:**
  `npx ultronview emit --project <dir> --provider <provider> --event Stop`
- **Inside a run the village started:** `AVW_SESSION` is set, so `emit` without `--session` reports as that run's robot.
- **Fleet board coordination:**
  `npx ultronview msg send --project <dir> --from <sender> --to <target> --kind <handoff|question|answer|blocker|done|note> --subject "<summary>" --body "<details>"`

### 3. Share a Showcase
- `npx ultronview export --out dist` (add `--demo` for robots at work). It writes the page, the three.js it needs, `contract.mjs` (`STATIC_SNAPSHOT`) and a sanitised `state.json`. Preview it with `npx serve dist`; the README has a GitHub Pages workflow.

### 4. Code Modification Checklist
1. Keep pure domain/layout/projection/model logic decoupled from DOM & Three.js so existing Vitest suites continue running in Node.
2. Never use `innerHTML`; build DOM nodes exclusively via `createElement` + `textContent`.
3. Keep `examples/village-preview.html` free of `<script type="module">` and external `<script src=...>`.
4. Keep every URL the page asks for relative (`./state`, `./vendor/three/...`), so exports work under a sub-path, and keep a showcase read-only.
5. After edits, run:
   ```powershell
   npm run format:check; if ($LASTEXITCODE -eq 0) { npm test }
   ```
   All `30` test files (`443` tests) and Prettier checks must pass cleanly before committing.
6. Keep `POST /control/prompt` safe: `spawn` with an argument array and `shell: false`, the prompt on stdin, a registered village root only, and never log or store the command (see `AGENTS.md`).
