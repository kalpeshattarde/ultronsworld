# Application Architecture & Runtime Flows — `ultronsworld`

This document describes the end-to-end data and rendering pipelines across the CLI, Node backend, WebGL/2D visualizers, and standalone preview.

---

## 1. CLI & Server Boot Flow

```
avw serve / avw ensure (bin/avw.mjs)
  ├── licensed(cmd)                           [bin/avw.mjs + src/license.mjs]
  │     └── reads ~/.agent-village/license.json (offline); without a license, says how to buy and exits
  ├── loadConfigOrThrow(projectRoot)          [src/config.mjs]
  │     └── reads optional agents-village.config.json; applies defaults & expands `neighbors`
  ├── findInstanceForProjects / findFreePort  [src/instances.mjs]
  │     └── probes existing `127.0.0.1:<port>/state` via os.tmpdir()/avw-instances.json
  └── createVillageServer(...)                [src/server.mjs]
        ├── binds `127.0.0.1:<port>` (rejects non-local Host headers with HTTP 421)
        ├── registers live project keys in `avw-instances.json`
        ├── runs initial `scanRepo` [src/repo-scan.mjs] + `profileProject` [src/project-profile.mjs]
        ├── starts demo loop [src/demo.mjs] when `--demo` is set
        └── streams SSE deltas on `GET /stream` & serves static assets + `/vendor/three/`
```

### HTTP Endpoints (`src/server.mjs`)

| Method & Path | Purpose |
| :--- | :--- |
| `GET /state` | Full JSON snapshot (`STATE_VERSION`, buildings, gates, villagers, links, fleet, `villages[]`) |
| `GET /projects` | Summary of hosted projects (`id`, `key`, `name`, `branch`, active builder count) |
| `GET /stream` | Server-Sent Events (`state`, `update`, `: ping` heartbeats every interval; max 10 viewers) |
| `POST /events` | Accepts sanitised hook/CLI events (`application/json`, max 8 KB), routes by project key/slug. A guarded `PreToolUse` gets `allow` / `hold`; a lead's `PostToolUse` / `Stop` with an `x-avw-steer` nonce may get a signed note |
| `GET /control/session`, `POST /control/session` | One session's spend, budget and held calls; `pause`, `resume`, `approve`, `block`, `budget` (Origin-checked) |
| `GET /control/decision` | Polled by guard hooks for Approve / Block |
| `POST /control/prompt` | Command Composer: start a run in a village's folder, or queue a note for a running lead (Origin-checked; section 6) |
| `GET /fleet/messages` | Filters fleet messages by `to`, `since`, `limit`, `thread`, `members` |
| `POST /fleet/messages` | Validates & appends messages to `fleet/messages.jsonl` (`src/board.mjs`), broadcasts updates |
| `GET /contract.mjs` | Dynamically generated project contract descriptor |
| `GET /vendor/three/*` | Serves allowlisted vendored Three.js files with rewritten bare `from "three"` imports |

---

## 2. Telemetry Ingestion & Privacy Pipeline

```
Claude Code Hook / `avw emit` / `POST /events`
  ├── `src/hook.mjs` parses stdin JSON (max 1 MB), extracts only:
  │     ├── event name (`HOOK_EVENTS`), hashed 12-char `session`
  │     ├── `provider`, `agentId`, `agentType`
  │     ├── project-relative `path` (paths outside repo become `"(outside repo)"`)
  │     ├── `target {project, path}` when the file is in a neighbour village the server shows (hashed key + relative path)
  │     └── shell command `program` + matched `category` via `classifyBash`
  └── `src/event-model.mjs` maps event + relative path → target building (`classifyPath`) + robot pose/topic
```

- When multiple projects share one server (`villages[]`), `src/server.mjs` matches incoming events by `projectKey`, `project` slug, or relative path prefix so each robot walks inside the right neighbour village island.
- An event with a `target` in another village makes its robot **visit** there (`beginVisit` in `src/event-model.mjs`): it keeps its place at home, flies to the building that owns the file, and flies home on work at home, at `Stop` / `SubagentStop`, or after 45 s of quiet. The visited village lights the building and logs the visitor.
- `AVW_SESSION` (set on runs the Command Composer starts) overrides the session id in the hook and in `avw emit`, so a run's events land on the robot the village made for it.

---

## 3. Codebase Profiling, Tasks & Living Village Growth

On startup and scan ticks (`src/repo-scan.mjs`, `src/project-profile.mjs`, `public/project-theme.mjs`):
1. **Tasks Table (`parseTasks`):** Parses configured `tasksFile` (default `plan/TASKS.md`, fallback `TASKS.md`), bucketing rows into `done`, `review`, `inProgress`, `todo` per building via `taskPrefixes`.
2. **Git & Active Edits (`scanRepo`):** Reads current branch, recent commit subjects for `[provider]` signatures, and mtime of recent files (`20s` active pulse).
3. **Domain Theme Scoring (`profileProject` -> `detectTheme`):** Scores package names, README keywords, and file extensions across 10 domains (`video`, `audio`, `game`, `ai`, `email`, `commerce`, `data`, `mobile`, `web`, `software`), choosing domain landmarks and robot tool rigs.
4. **Adaptive Growth (`"growth": "auto"`):** Discovers cohesive feature folders (at least `3` files, up to `MAX_FEATURES = 8`) and promotes small areas into auxiliary `machine` pods or larger areas into multi-storey `feat_<name>` buildings (`extraFloors`).
5. **Board size (`villageGridSize` in `public/layout.mjs`):** `state.growth` (tracked files and feature folders) and the building tiles pick a 9x9, 13x13, 17x17 or 21x21 board. Every board shares the town square's centre, so tiles never move; new rings bring slots, avenues, lanes, terrain and two landmarks each. The browser never shrinks a board it has shown.

---

## 4. Browser Frontend & Dual-Renderer Flow

`public/index.html` + `public/boot.js` loads `public/village.mjs`:
- Connects to `GET /stream` (`EventSource`) or renders offline sample (`?sample=1`).
- Maintains state across three top-level views:
  1. **Village Tab (`?view=village`):**
     - **Realistic 3D (`public/scene3d.mjs` + `scene3d-model.mjs`):** WebGL Three.js scene with sky/stars, Day/Night lighting, waterfalls, multi-storey buildings, domain landmarks, Prime unit robots (`buildPrime`, with the classic `buildUltron` robot as the fallback), glowing arc comms (`linkEnd`), and 6 camera presets (`orbit`, `top`, `street`, `pano`, `follow`, `cinematic`).
     - **360° view (`pano`, `?cam=pano`):** `public/pano-model.mjs` holds the pure maths (look/zoom limits, compass heading, view cone, minimap projection, walkable ground, street graph, `routePath`, `segmentClear`). `scene3d.mjs` drops the camera to eye level, turns drags into yaw/pitch with momentum, walks along routes (long trips jump between spots), and picks a clear viewpoint for **360° from here** with a sight-line raycast. It reports `panoInfo()` through `onPano`, which `public/pano-hud.mjs` turns into the compass, the place card and the clickable minimap.
     - **Robot motion (`scene3d-model.mjs`):** `planTrip`/`tripPoint` choose a walk, run or jet hop for each move (the destination comes from `motion.mjs` `cellOf().to`). `robotPose` blends travel, a one-shot action (`spawn`, `beamOut`, `celebrate`, `powerup`, `transmit`, `wave`, `scan`) and a head look. Status changes and fresh comm links start actions; `emote(key, name)` lets the inspector start one. A move to another village is a flight (`public/flight-model.mjs`: crouch, lift-off, a bowed cruise above everything under the arc, soft landing). Reduced motion skips straight to the end pose.
     - **Classic 2D (`public/scene.mjs` + `render-model.mjs` + `motion.mjs`):** Isometric/Top-Down Canvas 2D fallback (`?render=2d`), animated gears/sparks, Day/Night `hsl()` palette swap, and smooth zoom/pan.
  2. **Agents Tab (`?view=agents`):**
     - `public/agents-model.mjs` builds hierarchy `founder` (`You · Founder & CEO`) → `team:<villageId>` → Lead Agents → Subagents.
     - `public/agents-view.mjs` renders the interactive SVG graph inside `.agents-scroll`. `layoutOrg(org, externals, {box})` stacks team subtrees into rows (`splitRows`) when that fits the visible box better, with `orgEdgePath` routing later rows along a left spine. `sizeAgentsGraph` applies Fit or a fixed zoom and opens wide charts centred on `founder`. Links stop at card edges (`clipToCard`) and packets travel under the cards. Clicking a robot switches to the Village view and opens it in the inspector.
  - **App shell (`public/index.html`, `village.css`, `village.mjs`):** The map fills the window next to a scrolling side panel. Camera buttons, village picker, zoom, **View options** and **Controls** popovers float on the map. Clicking a robot or building opens the inspector card (`renderInspector`) instead of a floating tooltip, and points the side panel's Command Composer at that robot (section 6). `Esc` closes one layer at a time.
  3. **Fleet Tab (`?view=fleet`):**
     - `public/fleet-model.mjs`, `fleet-squads.mjs`, and `fleet-scene.mjs` render squad districts, coverage bars, and message runners.

---

## 5. Standalone Zero-Server Preview Flow

`examples/village-preview.html` bundles layout math, project themes, SVG tool icons, 2D isometric/top-down projection, classic robot 2D canvas sculpt (`drawUltronRobot`), 3-neighbour toggle, `+ Grow Feature`, and the scrollable `Agents` hierarchy chart into a single HTML file that runs directly over `file://`.

It also carries its own copies of the newer app features:
- **Motion:** `createMotion` handles strolls, runs and jet hops, beam-in and beam-out, and one-shot emotes.
- **360° View:** `renderPano` is a perspective street-level renderer, with near-plane clipping, a far-to-near painter's sort, and robots drawn as billboards of the same `drawUltronRobot` sculpt.
- **Inspector card:** opens when you click a robot or building.
- **Simulated Phase 1 control plane:** every 2.6 s tick, `stepDummySimulation` moves robots, then `spendTick` adds token spend priced like `src/pricing.mjs`. After that, `runScenarios` stages an edit conflict, a runaway loop and a budget hold. `refreshUi` then redraws the keyed builder rows, the card, the alert banner and the burn pill. Pause, Resume, Approve, Block and budget caps act on the in-page state only.

---

## 6. Command Composer Flow

```
Side panel Command box (public/composer.mjs)
  ├── composerView(villages, {selectedBotKey})    [public/composer-model.mjs, pure]
  │     └── lead agent by default; the clicked robot (3D, 2D or roster) otherwise;
  │         a picked robot that leaves stays the target, marked gone (nextComposerPick)
  └── POST /control/prompt {project, target, mode, provider, edits, prompt}
        ├── Origin check (403), 8 KB JSON (413/415), sanitizePromptRequest   [src/prompt-dispatch.mjs]
        ├── villageForCommand: realpath of a registered village root, never a fallback
        ├── mode "run"
        │     ├── resolveCli: AVW_CLAUDE_BIN / AVW_CODEX_BIN or PATH (no shell; .cmd shims run via node)
        │     ├── scopedPrompt for a helper or another agent (role, label, area, active file)
        │     ├── startRun: spawn(cli, ["-p"] | ["exec", "-"], {cwd, shell: false}), prompt on stdin,
        │     │     env AVW_SESSION + AVW_PORT, output discarded; at most 4 runs, 60-minute timeout
        │     └── a SessionStart for the run's robot, a "You sent ..." log line, SessionEnd on exit
        └── mode "steer"
              ├── queue a note for the running lead (memory only, 5 per session, 15 minutes)
              └── the lead's next PostToolUse / Stop hook posts /events with an x-avw-steer nonce,
                    gets the note signed (HMAC-SHA256, ~/.agent-village/steer.key), verifies it,
                    and prints {"decision":"block","reason": note} for Claude Code
```

The command text never enters the village state, the log or the stream; the public state carries only how many notes wait for each session.
