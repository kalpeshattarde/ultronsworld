# Application Architecture & Runtime Flows — `ultronsworld`

This document describes the end-to-end data and rendering pipelines across the CLI, Node backend, WebGL/2D visualizers, and standalone preview.

---

## 1. CLI & Server Boot Flow

```
avw serve / avw ensure (bin/avw.mjs)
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
| `POST /events` | Accepts sanitised hook/CLI events (`application/json`, max 8 KB), routes by project key/slug |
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
  │     └── shell command `program` + matched `category` via `classifyBash`
  └── `src/event-model.mjs` maps event + relative path → target building (`classifyPath`) + robot pose/topic
```

- When multiple projects share one server (`villages[]`), `src/server.mjs` matches incoming events by `projectKey`, `project` slug, or relative path prefix so each robot walks inside the right neighbour village island.

---

## 3. Codebase Profiling, Tasks & Living Village Growth

On startup and scan ticks (`src/repo-scan.mjs`, `src/project-profile.mjs`, `public/project-theme.mjs`):
1. **Tasks Table (`parseTasks`):** Parses configured `tasksFile` (default `plan/TASKS.md`, fallback `TASKS.md`), bucketing rows into `done`, `review`, `inProgress`, `todo` per building via `taskPrefixes`.
2. **Git & Active Edits (`scanRepo`):** Reads current branch, recent commit subjects for `[provider]` signatures, and mtime of recent files (`20s` active pulse).
3. **Domain Theme Scoring (`profileProject` -> `detectTheme`):** Scores package names, README keywords, and file extensions across 10 domains (`video`, `audio`, `game`, `ai`, `email`, `commerce`, `data`, `mobile`, `web`, `software`), choosing domain landmarks and robot tool rigs.
4. **Adaptive Growth (`"growth": "auto"`):** Discovers cohesive feature folders (at least `3` files, up to `MAX_FEATURES = 8`) and promotes small areas into auxiliary `machine` pods or larger areas into multi-storey `feat_<name>` buildings (`extraFloors`).

---

## 4. Browser Frontend & Dual-Renderer Flow

`public/index.html` + `public/boot.js` loads `public/village.mjs`:
- Connects to `GET /stream` (`EventSource`) or renders offline sample (`?sample=1`).
- Maintains state across three top-level views:
  1. **Village Tab (`?view=village`):**
     - **Realistic 3D (`public/scene3d.mjs` + `scene3d-model.mjs`):** WebGL Three.js scene with sky/stars, Day/Night lighting, waterfalls, multi-storey buildings, domain landmarks, **Ultron Prime** articulated chrome/crimson robots (`buildUltron`), glowing arc comms (`linkEnd`), and 6 camera presets (`orbit`, `top`, `street`, `pano`, `follow`, `cinematic`).
     - **360° view (`pano`, `?cam=pano`):** `public/pano-model.mjs` holds the pure maths (look/zoom limits, compass heading, view cone, minimap projection, walkable ground, street graph, `routePath`, `segmentClear`). `scene3d.mjs` drops the camera to eye level, turns drags into yaw/pitch with momentum, walks along routes (long trips jump between spots), and picks a clear viewpoint for **360° from here** with a sight-line raycast. It reports `panoInfo()` through `onPano`, which `public/pano-hud.mjs` turns into the compass, the place card and the clickable minimap.
     - **Robot motion (`scene3d-model.mjs`):** `planTrip`/`tripPoint` choose a walk, run or jet hop for each move (the destination comes from `motion.mjs` `cellOf().to`). `robotPose` blends travel, a one-shot action (`spawn`, `beamOut`, `celebrate`, `powerup`, `transmit`, `wave`, `scan`) and a head look. Status changes and fresh comm links start actions; `emote(key, name)` lets the inspector start one. Reduced motion skips straight to the end pose.
     - **Classic 2D (`public/scene.mjs` + `render-model.mjs` + `motion.mjs`):** Isometric/Top-Down Canvas 2D fallback (`?render=2d`), animated gears/sparks, Day/Night `hsl()` palette swap, and smooth zoom/pan.
  2. **Agents Tab (`?view=agents`):**
     - `public/agents-model.mjs` builds hierarchy `founder` (`You · Founder & CEO`) → `team:<villageId>` → Lead Agents → Subagents.
     - `public/agents-view.mjs` renders the interactive SVG graph inside `.agents-scroll`. `layoutOrg(org, externals, {box})` stacks team subtrees into rows (`splitRows`) when that fits the visible box better, with `orgEdgePath` routing later rows along a left spine. `sizeAgentsGraph` applies Fit or a fixed zoom and opens wide charts centred on `founder`. Links stop at card edges (`clipToCard`) and packets travel under the cards. Clicking a robot switches to the Village view and opens it in the inspector.
  - **App shell (`public/index.html`, `village.css`, `village.mjs`):** The map fills the window next to a scrolling side panel. Camera buttons, village picker, zoom, **View options** and **Controls** popovers float on the map. Clicking a robot or building opens the inspector card (`renderInspector`) instead of a floating tooltip. `Esc` closes one layer at a time.
  3. **Fleet Tab (`?view=fleet`):**
     - `public/fleet-model.mjs`, `fleet-squads.mjs`, and `fleet-scene.mjs` render squad districts, coverage bars, and message runners.

---

## 5. Standalone Zero-Server Preview Flow

`examples/village-preview.html` bundles layout math, project themes, SVG tool icons, 2D isometric/top-down projection, **Ultron Prime** 2D canvas sculpt (`drawUltronRobot`), 3-neighbour toggle, `+ Grow Feature`, and the scrollable `Agents` hierarchy chart into a single HTML file that runs directly over `file://`.

It also carries its own copies of the newer app features:
- **Motion:** `createMotion` handles strolls, runs and jet hops, beam-in and beam-out, and one-shot emotes.
- **360° View:** `renderPano` is a perspective street-level renderer, with near-plane clipping, a far-to-near painter's sort, and robots drawn as billboards of the same `drawUltronRobot` sculpt.
- **Inspector card:** opens when you click a robot or building.
- **Simulated Phase 1 control plane:** every 2.6 s tick, `stepDummySimulation` moves robots, then `spendTick` adds token spend priced like `src/pricing.mjs`. After that, `runScenarios` stages an edit conflict, a runaway loop and a budget hold. `refreshUi` then redraws the keyed builder rows, the card, the alert banner and the burn pill. Pause, Resume, Approve, Block and budget caps act on the in-page state only.
