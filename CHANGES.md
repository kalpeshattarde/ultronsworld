# Changelog (`CHANGES.md`)

Chronological record of work across both **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.

---

## Follow Camera Keeps Its Robot in Sight (`[claude-code]`)
- **Follow Bot (`public/scene3d.mjs`):** A few times a second the follow camera checks its sight line to the robot. When a tree or building stays in the way, it swings round to a clear side, or rises to look down over the obstacle. It never does this while you drag, or for a moment after.
- **Sight lines (`public/pano-model.mjs`):** New `sightClear` tests trees by footprint and height, so a raised camera can look over them. The 360° view uses it too.
- **Readouts:** In Follow mode the zoom readout counts from the follow distance (100%) instead of the overview (it showed 1346%). The inspector and hover tooltip name the building (for example "Database") instead of its id ("vault").
- **Tests:** `test/pano-model.test.ts` covers `sightClear` (19 files, 181 tests).

---

## App Shell UI/UX Overhaul, 360° HUD & Inspector (`[claude-code]`)
- **Full-window map (`public/index.html`, `public/village.css`):** The header holds the brand, the Village/Agents/Fleet tabs, a live status pill, Night mode and Full screen. The map fills the rest next to a scrolling side panel. On narrow screens the panel moves under the map, and phones get an icon-only header.
- **On-map controls:** Camera buttons (now including **360° View**) at top left, the village picker at top right, a zoom stack and Rotate on the right, and **View options** (3D/2D, quality, agent links) and **Controls** (keys for the current view) popovers at bottom left. A short hint per camera mode fades after a few seconds.
- **Inspector card (`renderInspector` in `public/village.mjs`):** Clicking a robot shows what it is doing, where and with which tool, with **360° from here**, **Follow**, **Zoom to** and emote buttons (Wave, Celebrate, Scan, Power up, Jet hop). Buildings show level, tasks and activity. It becomes a bottom sheet on phones.
- **360° HUD (`public/pano-hud.mjs`):** Compass dial (click to face north), a card naming where you stand, a clickable minimap with the view wedge and robots coloured by status, plus Spin and Exit buttons. Keyboard: `W`/`S` walk, `A`/`D` turn, `Page Up`/`Page Down` tilt, `Home`/`N` north. `Esc` closes one layer at a time.
- **Agents chart (`public/agents-view.mjs`):** Fit now stacks teams into rows when that shows them larger (`splitRows`, `layoutOrg` with a box, left-spine `orgEdgePath`), with `-`/Fit/`+` zoom. Links stop at card edges and packets travel under the cards.
- **Polish:** Builder rows in the side panel are kept by key, so clicks are not lost when updates stream in, and their count shows in the section header. Night lighting is brighter with softer bloom, the founder beam fades near the camera, and the founder label slides clear of village labels. The 2D and Fleet canvases repaint after a GPU reset (`contextrestored`).
- **Tests:** `test/agents.test.ts` covers row wrapping, spine routing, card-edge clipping and fit scale (19 files, 179 tests).

---

## `be7cc35` — 360° Street-Level View & Robot Animation Set (`[claude-code]`)
- **360° view (`pano` camera mode):** Eye-level view you drag to look around, with momentum, pinch/wheel zoom and an optional slow spin. Street chevrons and click-to-walk follow the street graph around buildings and over bridges, never into the sea or the stream. Long trips jump between spots, with animated drop-in and rise-out between the overview and street level. **360° from here** picks a viewpoint nothing blocks.
- **Pure helpers (`public/pano-model.mjs`, `test/pano-model.test.ts`):** Look maths, compass, view cone, minimap projection, walkable ground, street network and routing.
- **Robot animations (`public/scene3d-model.mjs`, `public/scene3d.mjs`):** All original, generic android motion:
  - Units beam in behind a scan ring that builds the body from the feet up, and beam out when removed.
  - Short trips are strolls or runs along the streets; long trips are jet hops over the roofs with foot-thruster flames, take-off smoke and landing dust.
  - One-shot actions: celebrate, power up, transmit/receive, wave and scan.
  - Idle units turn their heads toward a nearby camera.
  - Reduced motion snaps everything to its final state.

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
