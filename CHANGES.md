# Changelog (`CHANGES.md`)

Chronological record of work across both **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.

---

## Start Help: "127.0.0.1 refused to connect" (`[claude-code]`, 2026-12-05)
- **Cause:** the browser shows this when nothing serves the village's address: UltronView is not running on that computer, it stopped when its window closed, or `npx ultronview` could not fetch the package. Before `ultronview` is on npm, `npx ultronview` answers E404 on every computer, except inside a clone of this repository, where npx runs the clone's own copy.
- **CLI:** `serve`, `demo` and the bare command print "Keep this window open: the village runs only while this command does." under the address, in the same write.
- **Docs:** USER-GUIDE.md has a Troubleshooting section (8), which the README's documentation table already named. The README's Quick start links to it and gives `npx github:kalpeshattarde/ultronview demo`, which runs the latest version from GitHub without the npm registry (it needs Git).
- **Tests:** `test/cli-serve.test.ts` waits for the reminder. 30 files, 443 tests.

---

## UltronView: Open Source on npm, with a Static 3D Showcase (`[claude-code]`, 2026-12-05)
- **Package:** `ultronview@0.1.0`, MIT (`LICENSE` is back), no `"private"`, for npm. The `ultronview` and `avw` commands run the same CLI. `files` ships `bin/`, `src/`, `public/`, the example config and tasks, `LICENSE`, `README.md` and `PROMPTS.md`.
- **No license gate:** `src/license.mjs`, `test/license.test.ts` and `AVW_PRO` are gone. `activate`, `deactivate` and `status` print a note that no key is needed.
- **CLI:** bare `ultronview` watches the current folder and opens the browser; `--version`; hints say `npx ultronview` when run through npx, and `hooks install` warns when its hook would live in npx's cache.
- **Settings folder and env:** `~/.ultronview` (`ULTRONVIEW_DIR`, or the older `AVW_LICENSE_DIR`) holds `steer.key`; an old `~/.agent-village/steer.key` is still read. `ULTRONVIEW_PORT` comes before `AVW_PORT`.
- **`ultronview export` (`src/export.mjs`):** a static, read-only 3D showcase for GitHub Pages, Vercel or Cloudflare Pages: the page, only the three.js modules it imports, `contract.mjs` with `STATIC_SNAPSHOT = true`, and a sanitised `state.json`. Project keys are replaced; secrets and local paths become `"[hidden]"`; it refuses unsafe `--out` folders.
- **Page:** every URL is relative, so an export works under a sub-path. In showcase mode the page reads `./state.json` once, shows a "Snapshot" pill and a read-only note, and hides the Command Composer and agent controls. The page and the offline preview say UltronView.
- **Tasks:** with no task table, Markdown checklists (`- [x]`, `- [ ]`, `[/]`, `[~]`) in the tasks file, `TASKS.md`, `TODO.md` or `README.md` count (`taskSource`).
- **three.js:** bare `"three"` imports in the vendored add-ons are rewritten to relative URLs, for the live server and exports alike.
- **Docs:** README rewritten (three npx commands, a GitHub Pages workflow); AGENTS, CONTEXT, PROJECT-STRUCTURE, CONTINUATION and the guides updated.
- **Pages workflow:** the README's workflow uses the current major versions: `actions/checkout@v7`, `actions/setup-node@v7` (with `package-manager-cache: false`), `actions/upload-pages-artifact@v5` and `actions/deploy-pages@v5`.
- **Tests:** 30 files, 443 tests (442 pass, 1 skipped on Windows). New `test/export.test.ts` loads the whole exported page under `/demo-repo/`.

---

## `avw` Starts Through npm's Links (`[claude-code]`)
- **Bug:** started through the link npm makes for a global install on macOS and Linux, or through a linked package folder (`npm install -g .`), `avw` exited at once and printed nothing. Its entry check compared `process.argv[1]`, which keeps links, with `import.meta.url`, which Node resolves to the real file.
- **Fix:** `isEntryPoint` (`src/entry.mjs`) resolves both paths before comparing. `bin/avw.mjs`, `src/hook.mjs` and `src/msg.mjs` use it.
- **Tests:** two in `test/cli-serve.test.ts`: the helper, and `avw help` through a linked folder and an `avw` link, run on a throwaway copy so no link points into the repo. 30 files, 430 tests.

---

## License: MIT Removed (`[claude-code]`)
- **`LICENSE`:** deleted. `package.json` and `package-lock.json` now say `"license": "UNLICENSED"` (no rights granted), and the `files` list no longer ships it.
- **Docs:** README's licence line reads "All rights reserved". `AGENTS.md` rule 7 says not to add an open-source license back. `CONTINUATION.md` no longer calls the repository private (it was public on 2026-12-04) and lists making it private, and choosing how buyers get the code, as owner decisions.
- **Tests:** 30 files, 428 tests.

---

## Merge: Milestones 1 and 2 into `main` (`[claude-code]`)
- **What came together:** `main` was fast-forwarded from `c6123c6` to the tip of `claude/gallant-bohr-kysqvk` (`3e81abc`, `2b70bb7`, `bdea5d9`, `92fa2c1`, `b82b69d` and this status update), with no merge commit.
- **Docs:** `CONTINUATION.md` records the merge and drops it from the "Before selling" list.
- **Tests:** 30 files, 428 tests.

---

## `b82b69d` — Docs for Milestones 1 and 2, and `avw emit` Under `AVW_SESSION` (`[claude-code]`)
- **Docs:** `AGENTS.md` gains the paid-product rules, the `/control/prompt` and steering-note boundaries, the full list of pure modules and the current commands. `CONTEXT.md` gains the license, growing villages, neighbour visits and the Command Composer endpoint. `README.md`, `USER-GUIDE.md`, `AGENT-SETUP.md`, `PROJECT-STRUCTURE.md`, `VALIDATION-REPORT.md` and `CONTINUATION.md` are brought up to date. Leftover comic-book wording is gone from the docs; code identifiers stay.
- **`avw emit`:** without `--session`, a run the village started reports under its `AVW_SESSION`, so a Codex run's pings land on its own robot instead of a second one.
- **Command Composer message:** a missing CLI now says to install it or set `AVW_CLAUDE_BIN` / `AVW_CODEX_BIN`.
- **Tests:** 30 files, 428 tests.

---

## `92fa2c1` — Milestone 2C: Command Composer and `POST /control/prompt` (`[claude-code]`)
- **Command Composer (`public/composer.mjs`, `public/composer-model.mjs`, `public/index.html`):** A **Command** box at the top of the side panel. It talks to the active village's lead agent until you click a robot (3D, 2D or roster); the inspector's **Command** button focuses it. **New run** starts Claude Code or Codex in the village's folder, scoped to the clicked robot's role, area and active file. **Note** queues a steering note for a running Claude Code lead. A picked robot that leaves stays the target, marked gone, until you pick again.
- **Endpoint (`src/server.mjs`, `src/prompt-dispatch.mjs`):** `127.0.0.1` only, Origin `403`, 8 KB JSON, strict fields, and a folder that must be the real path of a village root. `child_process.spawn` with an argument array and `shell: false`; the prompt goes on stdin; `AVW_SESSION` and `AVW_PORT` are set; output is discarded. At most 4 runs (also for simultaneous commands), 60-minute timeout. The command is never logged, stored in the state or sent to viewers.
- **Steering notes (`src/steer.mjs`, `src/hook.mjs`):** Memory only (5 per session, 15 minutes), delivered at the lead's next `PostToolUse` or `Stop`, signed with HMAC-SHA256 under `~/.agent-village/steer.key`; the hook checks the signature before printing `{"decision":"block"}`.
- **Tests:** `test/control-prompt.test.ts` (66 tests).

---

## `bdea5d9` — Milestone 2B: Robots Fly to Neighbour Villages (`[claude-code]`)
- When an agent reads or edits a file in a neighbour village on the same map, its robot lifts off, flies along a curved arc to the building that owns the file, works there and flies home (on work at home, `Stop` / `SubagentStop`, or 45 s of quiet).
- The hook and `avw emit` send only the neighbour's hashed key and a relative path (`target`). The same session reporting from a neighbour village is the same robot visiting.
- 3D and 2D flight arcs (`public/flight-model.mjs`, `public/motion.mjs`), "visiting <village> / <building>" on cards and rows, and a visiting helper in the demo. `avw emit` defaults to one session per provider and project.
- **Tests:** `test/cross-village.test.ts` (22 tests).

---

## `2b70bb7` — Milestone 2A: Villages Grow from 9x9 to 13, 17 and 21 (`[claude-code]`)
- Compact projects start on a 9x9 clearing; the island grows by a 2-cell ring (13x13, 17x17, 21x21) at 150 / 600 / 2,000 tracked files, 3 / 5 / 7 feature folders, or a full clearing. Existing building tiles never move.
- New rings bring avenues, lanes, farmland and landmarks (wind turbine, water tower, observatory, relay mast, monument, solar farm) in 3D, 2D and the 360° view. An open page never shrinks a village; `?grid=13|17|21` previews a larger board.
- Fixes a blank 3D view at high quality: a zero-length pipe put NaN pixels into the bloom pass.
- **Tests:** `test/village-growth.test.ts` (16 tests).

---

## `3e81abc` — Milestone 1: Paid License Gate, Quickstart, 20-Second Demo, Conflict Beams and Heat Rings (`[claude-code]`)
- **Phase 1 UI wired in:** combined panel state, Pause / Resume / Approve / Block / budget cap from rows and the card, the burn pill and alert banner, 3D heat rings and a pooled crimson conflict beam, 2D heat ellipses and dashed beams, and the Agents conflict kind.
- **License (`src/license.mjs`):** Polar.sh activation saved in `~/.agent-village/license.json` for offline use, masked keys only, `avw activate | deactivate [--local] | status [--check]`. Every other command except `help`, `list` and `hooks remove` needs a license.
- **Launch:** `avw quickstart` (config, guard + usage hooks, village, usage proxy, browser, base URL exports), the 20-second `avw demo` loop, `serve --open`, and a private package installed from the private repository.
- **Tests:** `test/license.test.ts`, `test/demo.test.ts` and more guardrail and render-model checks.

---

## Prime Unit Parts 2-4, and Prime Units as the 3D Village's Robots (`[claude-code]`)
- **Model (`tools/blender/`):** Parts 2-4 finish the original Prime unit: torso and shoulders, arms and hands, pelvis, legs and feet, in the head's design language (louvers, slatted vents, radiator rings, keels, crimson seams). Body plates are panels on superellipse lofts (`geometry.Loft`) with the same Mirror / Subdivision / Solidify / Bevel stack. Every part hangs from a joint empty (`J_<joint>`) placed like the village robot's rig (`layout.py`), so the model drops onto the existing animations. The unit stands 2.31 m with its feet on Z = 0. The arms are modelled hanging and raised 45° into the A-pose last.
- **Web export (`--web-glb`):** `webexport.py` bakes the unit for the browser: subdivision 0, no bevels, and the dense parts decimated to a 56k-triangle budget. Each joint gets one mesh per surface kind (`M_<joint>_<steel|iron|seam|eye|core>`), in village units. `glb.py` writes the file with quantized positions and normals (`KHR_mesh_quantization`). The result, `public/models/prime_unit.glb`, is about 1 MB with no textures.
- **Village (`public/scene3d.mjs`, `public/prime-model.mjs`):** The robots are now Prime units (`buildPrime`). Each robot has its own materials, so its eyes and seams pulse and its chest core takes the provider's accent colour. Poses, tools, jet flames, the beam-in clip and the provider crests work unchanged. New robots wait up to 2.5 s for the model. `buildUltron` stays as the fallback when the model is missing, broken or slow, and `?bot=classic` forces it. `src/server.mjs` serves `.glb` as `model/gltf-binary`.
- **Docs:** The root README and `examples/README.md` show the Prime unit (`examples/prime-unit.jpg`, `examples/prime-village.jpg`) and explain `?bot=classic` and how to rebuild the model. `examples/village-preview.html` notes that it draws the robots in 2D.
- **Tests:** `test/prime-model.test.ts` checks the helpers and the committed model: rig offsets, mesh names, triangle budget, height and materials, with no textures. `test/server.test.ts` checks `.glb` serving. That makes 25 files and 292 tests. On the Python side, `tools/blender/tests/test_web.py` covers `Loft`, `layout`, `budget` and `glb`, for 41 tests in all.

---

## Prime Unit Blender Model, Part 1: Head & Faceplate (`[claude-code]`)
- **What (`tools/blender/`):** A modular Blender Python package that builds the village's Prime unit, an original heavy-android design rather than a copy of any film or comic character. Part 1 is the head and neck, plus the three PBR materials: `Ultron_Primary_Steel` (metallic 0.95, roughness 0.28, edge wear), `Ultron_Underframe_Iron` (metallic 0.8, roughness 0.5) and `Ultron_Active_Crimson` (hue 0.0, emission 12).
- **How:** Nothing starts from a stock primitive. Each part is a bmesh cage, built on a shared skull frame for the right half only, then finished by Mirror X, Subdivision, Solidify and Bevel. The rig has `jaw_open`, `head_nod` and `head_turn` controls, and cheek pistons that slide as the chin guard opens.
- **Output:** `.blend`, a flattened-material `.glb` (about 153k triangles) and Cycles preview renders, all into the git-ignored `tools/blender/out/`. The 2.31 m height is checked in the build report.
- **Tests:** `python3 -m unittest discover -s tools/blender/tests -v` (22 geometry tests, no Blender needed). The Vitest suite is unchanged (24 files, 280 tests).
- **Next:** Parts 2-4 (torso, arms, legs), then load the full unit into `public/scene3d.mjs`, keeping the procedural robot as the fallback (see `tools/blender/README.md`).

---

## Offline Preview Catches Up: 360° View, Robot Animations and Simulated Agent Control (`[claude-code]`)
- **360° View (`examples/village-preview.html`):** The preview now has a street-level perspective view, drawn with its own 2D canvas. Robots are billboards of `drawUltronRobot`.
  - You can drag to look, walk, use the compass and jump from the minimap. **360° from here** stands you beside a robot or building, with a clear line of sight past trees and lamps.
  - The first view looks up the main street at Town Square. It spins slowly until you take over.
- **Robot animations:** beam in and out, stroll, run, and jet hop with take-off smoke and landing dust. Robots also power up, celebrate, scan, wave and send message arcs. Reduced motion snaps everything to its final pose.
- **Inspector card:** Clicking a robot or building opens a card, which replaces the old tooltip. Follow Bot and **Zoom to** keep the target beside the card instead of under it.
- **Simulated control plane:**
  - A burn pill, heat rings, an alert banner with **Show**, and spend lines on builder rows.
  - Pause / Resume / Approve / Block on rows and cards, and budget caps on the card.
  - A scripted edit conflict, runaway loop and budget hold. The numbers are demo values, priced like `src/pricing.mjs`.
- **Other:**
  - New URL options: `?theme=night`, `?villages=3`, `?cam=…` and `?view=agents`. Esc closes one layer at a time.
  - Card buttons stay in place while the figures beside them update, so a click is never lost.
- **Docs:** `examples/README.md` is rewritten. `README.md`, `USER-GUIDE.md` and `APP-FLOWS.md` describe the new preview.
- **Tests:** `test/preview.test.ts` also checks the new labels and element ids, and that the page never uses `innerHTML` (24 files, 280 tests).

---

## Map Overlays Fit Laptop Widths (`[claude-code]`)
- **Map toolbar (`public/village.css`):** With neighbour villages, the camera bar and the village switcher overlapped from about 960 to 1180px wide, where the side panel leaves the map narrow. Up to 1179px the switcher and the 360° card now sit under the camera bar, and zoom and compass move to the bottom right, as on phones.
- **Inspector (`public/village.mjs`):** Opening a robot's card fades the how-to hint, which used to sit on top of the card for a few seconds.
- **Tests:** unchanged (24 files, 280 tests).

---

## Merge: 360° View & UI Branch into `main` with Phase 1 (`[claude-code]`)
- **What came together:** `claude/gallant-bohr-kysqvk` (360° view, robot animations, app shell UI/UX, Follow Bot fixes) and the Phase 1 control plane (`0d0f02c`).
- **Header (`public/index.html`, `public/village.css`):** The Phase 1 burn pill sits in the new `.top-status` group, before the connection pill. The status group no longer wraps on desktop: while the burn pill shows, Night mode and Full screen drop their labels on laptop widths. The map help lives only in the help popover.
- **Builder rows (`public/panel.mjs`):** Phase 1's alert chip, usage line, alert reason, waiting calls and Pause / Resume / Approve / Block / budget controls render inside the keyed rows. Their fields are part of each row's signature, so any change redraws the row. Progress rows also redraw when spend changes.
- **Help (`public/village.mjs`):** Phase 1's heat-ring sentence moved into `RING_HELP`, appended to the map help. The rings themselves are still to be drawn (see `CONTINUATION.md`).
- **Tests:** 24 files, 280 tests.

---

## Follow Camera Keeps Its Robot in Sight (`[claude-code]`)
- **Follow Bot (`public/scene3d.mjs`):** A few times a second the follow camera checks its sight line to the robot. When a tree or building stays in the way, it swings round to a clear side, or rises to look down over the obstacle. It never does this while you drag, or for a moment after.
- **Sight lines (`public/pano-model.mjs`):** New `sightClear` tests trees by footprint and height, so a raised camera can look over them. The 360° view uses it too.
- **Readouts:** In Follow mode the zoom readout counts from the follow distance (100%) instead of the overview (it showed 1346%). The inspector and hover tooltip name the building (for example "Database") instead of its id ("vault").
- **Tests:** `test/pano-model.test.ts` covers `sightClear` (19 files, 181 tests).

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

## `248c8af` — Sculpted 3D Robot Units, Scrollable Agents View & Preview Update (`[antigravity]` + `[claude-code]`)
- **Classic Robot 3D Mesh (`public/scene3d.mjs`):** Built sculpted chrome/gunmetal robot androids (`buildUltron`) with overhanging brow plates, deep orbital sockets, inward-slanted crimson eyes, ear rotor pods, swept upper crests, downward-curving jaw blade mandibles, 4-vent glowing mouth grille, layered V-pectoral chest armor, hexagonal reactor core + glowing rib vents, rear scapular armor & segmented spine vertebrae, multi-tiered pauldrons, beveled gauntlets, hip rotors, thigh/calf plates, knee guards, and split metallic boots.
- **Follow Bot & 3D Camera Polish (`public/scene3d.mjs`):** Added 3/4 portrait preference (`heroThetaForBot`), zoom/rotate target lock on `selectedBot`, initial `followPending` lock once live bots arrive, elevated comm-link apexes (`linkEnd`) clearing heads, unobstructed angle selection (`clearThetaForBot` from Claude Code), and immediate Night-mode startup initialization without fade-in delay.
- **Scrollable Company Org Chart (`[claude-code]` preserved in `public/agents-view.mjs`, `public/index.html`, `public/village.css`):** Added `.agents-scroll` native-scale wrapper, horizontal scroll-centering on `Founder & CEO` once visible, and readable role titles.
- **Examples Updated:** Upgraded `examples/village-preview.html` (`drawUltronRobot` robot silhouette + `.agents-scroll` Founder-centered graph), added `"growth": "auto"` to `examples/agents-village.config.json`, and updated `examples/README.md`.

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
