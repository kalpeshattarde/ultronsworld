# Changelog (`CHANGES.md`)

Chronological record of work across both **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.

---

## Phase 1 (part 1): Agent Control Plane Backend, Usage Proxy & Panel Controls (`[claude-code]`)
- **Token & cost burn (`src/pricing.mjs`, `src/event-model.mjs`):**
  - New `Usage` event and optional `usage` / `owner` / `control` event fields.
  - Per-session, per-building and per-robot tokens and cost, with a rolling 5-minute `costPerMin`.
  - Cost is estimated from a model price table when not reported.
- **Guardrails (`src/event-model.mjs`):**
  - Loop detector: 3 failures in a row, or the same tool and target 5 times in 60s.
  - Conflict detector: two sessions writing one path within 120s, shown with a red `conflict` link.
  - Budget alerts, and session Pause / Resume / Approve / Block / budget cap with pending-call expiry.
- **Control endpoints (`src/server.mjs`):** `GET/POST /control/session`, `GET /control/decision`, and guarded `PreToolUse` replies (`allow` / `hold`).
- **Opt-in hooks (`src/hook.mjs`, `src/install-hooks.mjs`):**
  - `avw hooks install --guard [--guard-timeout]`: a synchronous PreToolUse that exits `2` with a plain reason on Block.
  - `--read-usage`: transcript token tally, numbers and model only.
  - `AVW_OWNER` labels.
- **Usage proxy (`src/proxy.mjs`, `avw proxy`):**
  - `127.0.0.1:4320` passthrough for Anthropic and OpenAI (JSON and SSE) that reads only usage and model.
  - Session and daily budgets plus an rpm kill switch, answered with provider-shaped `429`s.
- **Panel UI (`public/render-model.mjs`, `public/panel.mjs`, `public/index.html`):**
  - Header burn pill and alert banner.
  - Per-builder spend, alert reason and waiting calls.
  - Pause / Resume / Approve / Block / budget-cap controls.
  - Wiring these into `public/village.mjs`, plus the 3D/2D heat rings and conflict beams, is next (see `CONTINUATION.md`).
- **Tests:** 5 new suites (`pricing`, `guardrails`, `control`, `proxy`, `hook-guard`) plus additions to `install-hooks` and `render-model`. `23/23` suites and `251/251` tests pass.

---

## `ea0cf40` — Rename Package, Docs, and Repo References to `ultronsworld` (`[antigravity]`)
- Renamed npm package name and CLI bin alias from `agents-virtual-world` to `ultronsworld` across `package.json` and `package-lock.json` (while retaining short alias `avw`).
- Updated all repository URLs, clone commands, `npx` / `npm install -g` snippets, CLI prompt strings, browser copy buttons, `LEGACY_MARKERS` in `src/install-hooks.mjs`, and traversal assertion in `test/server.test.ts`.
- Verified GitHub rename (`https://github.com/kalpeshattarde/ultronsworld.git`), updated local `origin`, and set up clean sibling clone `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld` (`18/18` suites, `152/152` tests passing).

---

## `248c8af` — Sculpted 3D Ultron Prime Units, Scrollable Agents View & Preview Update (`[antigravity]` + `[claude-code]`)
- **Ultron Prime 3D Mesh (`public/scene3d.mjs`):** Built sculpted chrome/gunmetal Ultron Prime androids (`buildUltron`) with overhanging brow plates, deep orbital sockets, inward-slanted crimson eyes, ear rotor pods, swept upper crests, downward-curving jaw blade mandibles, 4-vent glowing mouth grille, layered V-pectoral chest armor, hexagonal reactor core + glowing rib vents, rear scapular armor & segmented spine vertebrae, multi-tiered pauldrons, beveled gauntlets, hip rotors, thigh/calf plates, knee guards, and split metallic boots.
- **Follow Bot & 3D Camera Polish (`public/scene3d.mjs`):** Added 3/4 portrait preference (`heroThetaForBot`), zoom/rotate target lock on `selectedBot`, initial `followPending` lock once live bots arrive, elevated comm-link apexes (`linkEnd`) clearing heads, unobstructed angle selection (`clearThetaForBot` from Claude Code), and immediate Night-mode startup initialization without fade-in delay.
- **Scrollable Company Org Chart (`[claude-code]` preserved in `public/agents-view.mjs`, `public/index.html`, `public/village.css`):** Added `.agents-scroll` native-scale wrapper, horizontal scroll-centering on `Founder & CEO` once visible, and readable role titles.
- **Examples Updated:** Upgraded `examples/village-preview.html` (`drawUltronRobot` Ultron Prime silhouette + `.agents-scroll` Founder-centered graph), added `"growth": "auto"` to `examples/agents-village.config.json`, and updated `examples/README.md`.

---

## `ff36a35` — Three.js 3D Scene, Multi-Project Neighbours, Adaptive Growth & Standalone Preview (`[antigravity]`)
- **Realistic 3D Three.js World (`public/scene3d.mjs`, `public/scene3d-model.mjs`):** Added offline vendored Three.js (`/vendor/three/`), multi-storey dynamic buildings, waterfall & river strip, lanterns/stars night bloom, 5 camera modes (`orbit`, `top`, `street`, `follow`, `cinematic`), and interactive 3D communication arcs.
- **Adaptive Project Profiling & Living Growth (`src/project-profile.mjs`, `public/project-theme.mjs`):** Auto-detects 10 domain themes (`video`, `audio`, `game`, `ai`, `email`, `commerce`, `data`, `mobile`, `web`, `software`), adapts robot tools and signature landmarks, and promotes growing feature folders (`"growth": "auto"`) into machinery and multi-storey buildings.
- **Multi-Project Neighbour Villages & Port Auto-Discovery (`src/instances.mjs`, `bin/avw.mjs`, `src/server.mjs`):** Added `--project` repeatable flag, `--projects` CSV flag, config `neighbors`, `--port auto`, `avw list`, `os.tmpdir()/avw-instances.json` registry, and `/projects` endpoint.
- **Company Hierarchy & Live Comms Tab (`public/agents-model.mjs`, `public/agents-view.mjs`):** Built Founder → Teams → Agents → Subagents org chart with animated message packets and click-to-follow navigation.
- **Documentation, Prompts & Standalone Previews:** Created `PROMPTS.md`, expanded `README.md` with npm publishing guide, added self-contained `examples/village-preview.html`, `examples/village-preview.svg`, and `examples/village-neighbors-night.svg`, plus 7 new Vitest suites.

---

## `3f82f1a` — Day/Night Mode, Fullscreen, Wall Icons, Multi-Agent Animations & Auto-Start (`[claude-code]`)
- Added Day/Night `hsl()` theme toggle (`?theme=night`) and distraction-free Fullscreen Village mode (`F` key / `?fullscreen=1`).
- Added topic-specific wall SVG badges, multiple concurrent provider animations (Claude, ChatGPT/Codex, Antigravity, Gemini, Cursor, Copilot, Aider, Local LLMs), `avw ensure`, `avw prompt`, and `--autostart` hook support.

---

## `ce82a71` — Initial Agent Village Import (`[claude-code]`)
- Imported core Agent Village foundation (`bin/avw.mjs`, `src/server.mjs`, `src/config.mjs`, `src/hook.mjs`, `src/install-hooks.mjs`, `src/repo-scan.mjs`, `src/board.mjs`, `src/msg.mjs`, `src/contract.mjs`, `src/demo.mjs`), Canvas 2D renderer (`public/scene.mjs`, `public/layout.mjs`, `public/motion.mjs`, `public/panel.mjs`), Fleet tab (`public/fleet-model.mjs`, `public/fleet-scene.mjs`, `public/fleet-squads.mjs`), and initial Vitest test suite (`test/`).
