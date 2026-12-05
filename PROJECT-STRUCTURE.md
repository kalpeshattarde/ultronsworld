# Project Structure (`PROJECT-STRUCTURE.md`)

Complete directory and file map of **ultronview** (UltronView).

```text
ultronview/
├── .gitattributes
├── .gitignore
├── .prettierignore
├── .prettierrc                  # Prettier formatting rules (double quotes, 2-space indent, width 100)
├── AGENT-SETUP.md               # Hook, CLI emit, commit signature & multi-project integration setup
├── AGENTS.md                    # Primary engineering rules for all AI coding assistants
├── APP-FLOWS.md                 # End-to-end boot, telemetry, profiling, 3D/2D & Agents tab flows
├── CHANGES.md                   # Cross-session changelog ([claude-code] & [antigravity])
├── CONTEXT.md                   # Architecture, stack, schema & security snapshot
├── CONTINUATION.md              # Session handoff status & workspace notes
├── GEMINI.md                    # Antigravity & Gemini CLI rules extending AGENTS.md
├── LICENSE                      # MIT license
├── MEMORY.md                    # Solved Windows, Three.js, headless Chrome & multi-agent gotchas
├── PROJECT-STRUCTURE.md         # This repository file guide
├── PROMPT-GUIDE.md              # Agent auto-start & orchestration prompt index (links PROMPTS.md)
├── PROMPTS.md                   # Ready-to-paste copy prompts for single & multi-project startups
├── README.md                    # Main overview: npx quick start, static showcase & GitHub Pages workflow, previews, CLI, MIT license
├── SKILL.md                     # Agent skill instructions for running and extending UltronView
├── USER-GUIDE.md                # End-user guide for UI views, controls, config & troubleshooting
├── VALIDATION-REPORT.md         # Verified test, formatting & headless browser checks
├── package.json                 # npm package "ultronview" (MIT), `ultronview`/`avw` bins, packed `files`, scripts
├── package-lock.json            # Exact npm lockfile (`three`, `vitest`, `prettier`)
├── vitest.config.mts            # Vitest config (includes test/**/*.test.ts, Node environment, 20s timeout)
│
├── bin/
│   └── avw.mjs                  # CLI `ultronview` / `avw` (bare = watch this folder; `demo`, `quickstart`, `serve`, `export`, `ensure`, `list`, `hooks`, `proxy`, `emit`, `msg`, `prompt`, `help`, `--version`)
│
├── src/                         # Node 22+ backend & CLI runtime (no external runtime deps except three)
│   ├── board.mjs                # Fleet message validation, secret filter, JSONL persistence, coverage reader
│   ├── config.mjs               # `agents-village.config.json` loader, defaults, plain-words validation
│   ├── contract.mjs             # Shared state contract, default squads, usage/control limits, sample state builder & the config module (`STATIC_SNAPSHOT`)
│   ├── demo.mjs                 # 20-second scripted demo loop: edit conflict, costly retry loop, circuit breaker, a helper visiting next door
│   ├── entry.mjs                # `isEntryPoint`: did Node start this file (also through npm's links) or import it?
│   ├── event-model.mjs          # Pure reducer: events -> buildings/topics/states, token burn, loop & conflict alerts, session control, neighbour-village visits, private active files, command log lines
│   ├── export.mjs               # `ultronview export`: static showcase folder, safe `--out` checks, three.js module walk, sanitised `state.json`
│   ├── hook.mjs                 # Privacy-preserving stdin hook runner, `classifyBash`, visit targets, signed steering notes, opt-in `--guard` & `--read-usage`
│   ├── install-hooks.mjs        # Safely installs/removes `.claude/settings.local.json` hooks (`--guard`, `--read-usage`), `LEGACY_MARKERS`, npx-cache warning
│   ├── instances.mjs            # `os.tmpdir()/avw-instances.json` registry, free port, port env (`ULTRONVIEW_PORT`, `AVW_PORT`), project key & neighbour-root lookup helpers
│   ├── msg.mjs                  # `ultronview msg send|inbox|thread` CLI client / offline JSONL writer
│   ├── pricing.mjs              # Pure model price table, model-name matching, cost estimate & price overrides
│   ├── project-profile.mjs      # Domain scorer + living growth feature folder scanner (MAX_FEATURES = 8)
│   ├── prompt-dispatch.mjs      # Command Composer: request checks, CLI lookup (no shell), argument arrays, scoped prompts, notes, `startRun`
│   ├── proxy.mjs                # Opt-in `ultronview proxy`: 127.0.0.1 Anthropic/OpenAI usage proxy, budgets & kill switch
│   ├── repo-scan.mjs            # Read-only task table & Markdown checklist parser (`taskSource`), git commit/branch reader, 20s active edits
│   ├── server.mjs               # `127.0.0.1` HTTP server, SSE `/stream`, `/events`, `/control/*` (incl. `/control/prompt`), `/fleet/messages`, `/vendor/three`, `snapshot()` for exports
│   └── steer.mjs                # Settings folder (`~/.ultronview`, `ULTRONVIEW_DIR`), steering-note key (`steer.key`; a legacy `~/.agent-village` key is read), HMAC sign/verify, note cleaning
│
├── public/                      # Frontend browser assets served from localhost and copied into exports (ESM, no CDN, relative URLs only)
│   ├── agents-model.mjs         # Pure org chart (Founder -> Teams -> Agents -> Subagents) & comm links
│   ├── agents-view.mjs          # SVG org chart (wraps teams into rows to fit), zoom & packet animation
│   ├── boot.js                  # Entry bootstrap loading `village.mjs` (explains when the page is opened from a file address)
│   ├── composer-model.mjs       # Pure Command Composer view: who a command goes to, request body, reply text, gone-robot picks
│   ├── composer.mjs             # Command Composer form in the side panel (textContent and attributes only)
│   ├── favicon.svg              # Vector icon
│   ├── fleet-model.mjs          # Pure squad district metrics, coverage bars & message runner state
│   ├── fleet-scene.mjs          # Fleet canvas district renderer
│   ├── fleet-squads.mjs         # Default squad layout helpers
│   ├── flight-model.mjs         # Pure flight arcs for robots visiting a neighbour village (lift-off, cruise, landing)
│   ├── index.html               # Accessible HTML shell (tabs, map overlay controls, inspector, Command Composer, 360° HUD, burn pill & alert banner)
│   ├── layout.mjs               # Isometric grid layout, growing boards (9x9 -> 13 -> 17 -> 21), ring landmarks, neighbourhood placement & path routing
│   ├── models/prime_unit.glb    # Prime unit robot for the 3D view (built by tools/blender, ~56k triangles, ~1 MB)
│   ├── motion.mjs               # Smooth villager walking, flights to neighbour villages & interpolated animations
│   ├── panel.mjs                # DOM side panel (`createElement`/`textContent` only): keyed builder rows, agent controls, notes waiting, burn pill, alert banner
│   ├── pano-hud.mjs             # 360° view HUD: compass dial, place card & clickable minimap
│   ├── pano-model.mjs           # Pure 360° maths: look/zoom, compass, minimap, walkable ground, routes
│   ├── prime-model.mjs          # Pure Prime unit model facts: URL, rig joints, mesh-name → material, `?bot=classic`
│   ├── project-theme.mjs        # 10 project domain definitions, keywords, tool skins & feature shapes
│   ├── render-model.mjs         # Pure topic/tool/status/level/sorting helpers + burn, heat, alert & control views, connection labels & the showcase note
│   ├── sample.mjs               # Offline `?sample=1` demo payload
│   ├── scene.mjs                # Classic 2D Canvas renderer (`?render=2d`), robots, Day/Night & zoom
│   ├── scene3d-model.mjs        # Pure 3D coordinates, camera presets, android poses, trips & action clips
│   ├── scene3d.mjs              # Three.js 3D world, Prime unit robots (procedural classic fallback), 360° view, animations & links
│   ├── village.css              # Complete `hsl()` Day/Night/Fullscreen/Org-Chart responsive styling
│   └── village.mjs              # Client state store, SSE listener (or a showcase's one `state.json`), camera/keyboard/UI controller
│
├── examples/                    # Zero-server preview & minimal sample config project
│   ├── README.md                # Guide for offline preview & `ultronview serve --project examples --demo`
│   ├── TASKS.md                 # Sample Markdown tasks table
│   ├── agents-village.config.json # Sample multi-building/squad config (`"growth": "auto"`)
│   ├── prime-unit.jpg           # Prime unit robot, Blender renders (front, three-quarter, back) for the READMEs
│   ├── prime-village.jpg        # Prime units at work in the 3D village (screenshot) for the READMEs
│   ├── village-neighbors-night.svg # Multi-project Night Mode SVG preview used in root README
│   ├── village-preview.html     # 100% self-contained single-file `file://` HTML preview
│   └── village-preview.svg      # Day Mode 3D/Iso SVG preview used in root README
│
├── tools/blender/               # Procedural Blender (bpy) model of the Prime unit, an original android design
│   ├── README.md                # Usage, options, rig, materials, budgets & the village web export
│   ├── build_prime_unit.py      # CLI entry: `blender -b --factory-startup -P tools/blender/build_prime_unit.py -- ...`
│   ├── prime_unit/
│   │   ├── geometry.py          # Pure Python (no bpy): vectors, skull frame, superellipsoid, curves & frames
│   │   ├── compat.py            # Blender 3.6-4.x API differences (Principled sockets, smoothing, view transform)
│   │   ├── meshkit.py           # bmesh builders (grid, lathe, tube, extrude) & Mirror/Subsurf/Solidify/Bevel stack
│   │   ├── materials.py         # Primary steel, underframe iron & active crimson materials
│   │   ├── rig.py               # Control properties, drivers, Damped Track pistons
│   │   ├── layout.py            # Pure: the village rig's joints in metres (neck at 1.885 m), A-pose angles
│   │   ├── skeleton.py          # J_<joint> empties; raises the arms into the A-pose after every part is placed
│   │   ├── body.py              # Shared body builders: loft plates, louvers, radiators, balls, pistons, conduits
│   │   ├── head.py              # Part 1: head & faceplate (skull plates, visor, muzzle, chin guard, neck)
│   │   ├── torso.py             # Part 2: chest shell, core window, ribs, back vents, yoke & collar, waist
│   │   ├── arms.py              # Part 3: pauldrons, upper arms, elbows, gauntlets, wrists, hands & fingers
│   │   ├── legs.py              # Part 4: pelvis, hips, thighs, knees, greaves, calf pistons, feet
│   │   ├── budget.py            # Pure: per-object decimation ratios to fit the web triangle budget
│   │   ├── glb.py               # Pure: small binary glTF writer/reader with KHR_mesh_quantization
│   │   ├── webexport.py         # Village .glb: joint nodes, per-joint/kind meshes, decimated to budget
│   │   ├── studio.py            # Cycles preview studio: lights, camera, glow, head & full-body views
│   │   └── build.py             # Assemble parts, report counts/height/pistons, save .blend, export .glb, render
│   └── tests/                   # `python3 -m unittest discover -s tools/blender/tests -v` (no Blender needed)
│       ├── test_geometry.py     # Vectors, skull frame, curves & frames
│       └── test_web.py          # Loft, layout, budget & glb writer
│
└── test/                        # Vitest suite (30 files, 443 tests)
    ├── agents.test.ts
    ├── board.test.ts
    ├── cli-serve.test.ts        # Full CLI end-to-end spawn & HTTP/hooks verification, and starting through npm-style links
    ├── config.test.ts
    ├── control-prompt.test.ts   # /control/prompt security & routing, spawn without a shell, scoped runs, signed steering notes, composer model
    ├── control.test.ts          # Usage events, guarded holds, /control/* endpoints & HTTP rejections
    ├── cross-village.test.ts    # Neighbour-village visits: hook & emit targets, reducer, server routing, flight arcs
    ├── demo.test.ts             # The 20-second demo loop's conflict, retry loop and circuit breaker
    ├── event-model.test.ts
    ├── export.test.ts           # Static export: files, privacy, `--out` refusals, the whole page under a sub-path, relative URLs only
    ├── fleet-model.test.ts
    ├── fleet.test.ts
    ├── guardrails.test.ts       # Token burn, loop & conflict detectors, pause/approve/block/budget reducer
    ├── hook-guard.test.ts       # `--guard` exit codes & stderr, `--read-usage` transcript privacy
    ├── hook.test.ts
    ├── install-hooks.test.ts
    ├── msg.test.ts
    ├── multi-project.test.ts    # Multi-project registry, combined server & port collision checks
    ├── pano-model.test.ts       # 360° look maths, compass, minimap, walkable ground & street routing
    ├── preview.test.ts          # Validates `examples/village-preview.html` (`new Function()`) & SVGs
    ├── prime-model.test.ts      # Prime unit helpers + the committed .glb: rig, names, budget, height, materials
    ├── pricing.test.ts          # Model matching, cost estimates & price overrides
    ├── project-profile.test.ts
    ├── proxy.test.ts            # Anthropic/OpenAI JSON & SSE passthrough, budgets, kill switch, privacy
    ├── render-model.test.ts
    ├── repo-scan.test.ts
    ├── scene.test.ts
    ├── scene3d-model.test.ts
    ├── server.test.ts
    └── village-growth.test.ts   # Board sizes, ring slots, landmarks, paths & neighbourhood layout as villages grow
```
