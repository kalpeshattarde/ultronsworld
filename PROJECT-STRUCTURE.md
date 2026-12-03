# Project Structure (`PROJECT-STRUCTURE.md`)

Complete directory and file map of **ultronsworld** (Agent Village).

```text
ultronsworld/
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
├── LICENSE                      # MIT License (kalpeshattarde)
├── MEMORY.md                    # Solved Windows, Three.js, headless Chrome & multi-agent gotchas
├── PROJECT-STRUCTURE.md         # This repository file guide
├── PROMPT-GUIDE.md              # Agent auto-start & orchestration prompt index (links PROMPTS.md)
├── PROMPTS.md                   # Ready-to-paste copy prompts for single & multi-project startups
├── README.md                    # Main overview, previews, quickstart, CLI & npm publish guide
├── SKILL.md                     # Agent skill instructions for running and extending ultronsworld
├── USER-GUIDE.md                # End-user guide for UI views, controls, config & troubleshooting
├── VALIDATION-REPORT.md         # Verified test, formatting & headless browser checks
├── package.json                 # Package metadata ("ultronsworld"), `avw`/`ultronsworld` bins, scripts
├── package-lock.json            # Exact npm lockfile (`three`, `vitest`, `prettier`)
├── vitest.config.mts            # Vitest config (includes test/**/*.test.ts, 20s timeout)
│
├── bin/
│   └── avw.mjs                  # CLI (`serve`, `ensure`, `list`, `hooks`, `emit`, `msg`, `prompt`, `help`)
│
├── src/                         # Node 22+ backend & CLI runtime (no external runtime deps except three)
│   ├── board.mjs                # Fleet message validation, secret filter, JSONL persistence, coverage reader
│   ├── config.mjs               # `agents-village.config.json` loader, defaults, plain-words validation
│   ├── contract.mjs             # Shared state contract, default squads, limits & sample state builder
│   ├── demo.mjs                 # Dynamic scripted multi-provider demo step generator
│   ├── event-model.mjs          # Maps hook/emit events & relative paths to buildings, topics & states
│   ├── hook.mjs                 # Privacy-preserving stdin hook runner & `classifyBash` segmenter
│   ├── install-hooks.mjs        # Safely installs/removes `.claude/settings.local.json` hooks
│   ├── instances.mjs            # `os.tmpdir()/avw-instances.json` registry, free port & project key helpers
│   ├── msg.mjs                  # `avw msg send|inbox|thread` CLI client / offline JSONL writer
│   ├── project-profile.mjs      # Domain scorer + living growth feature folder scanner (MAX_FEATURES = 8)
│   ├── repo-scan.mjs            # Read-only `TASKS.md` parser, git commit/branch reader, 20s active edits
│   └── server.mjs               # `127.0.0.1` HTTP server, SSE `/stream`, `/events`, `/fleet/messages`, `/vendor/three`
│
├── public/                      # Frontend browser assets served from localhost (ESM, no CDN)
│   ├── agents-model.mjs         # Pure org chart (Founder -> Teams -> Agents -> Subagents) & comm links
│   ├── agents-view.mjs          # SVG org chart (wraps teams into rows to fit), zoom & packet animation
│   ├── boot.js                  # Entry bootstrap loading `village.mjs`
│   ├── favicon.svg              # Vector icon
│   ├── fleet-model.mjs          # Pure squad district metrics, coverage bars & message runner state
│   ├── fleet-scene.mjs          # Fleet canvas district renderer
│   ├── fleet-squads.mjs         # Default squad layout helpers
│   ├── index.html               # Accessible HTML shell (tabs, map overlay controls, inspector, 360° HUD)
│   ├── layout.mjs               # Isometric grid layout, neighborhood island placement & path routing
│   ├── motion.mjs               # Smooth villager walking & interpolated animations
│   ├── panel.mjs                # DOM side panel (`createElement`/`textContent` only; keyed builder rows)
│   ├── pano-hud.mjs             # 360° view HUD: compass dial, place card & clickable minimap
│   ├── pano-model.mjs           # Pure 360° maths: look/zoom, compass, minimap, walkable ground, routes
│   ├── project-theme.mjs        # 10 project domain definitions, keywords, tool skins & feature shapes
│   ├── render-model.mjs         # Pure topic/tool/status/level/sorting helpers
│   ├── sample.mjs               # Offline `?sample=1` demo payload
│   ├── scene.mjs                # Classic 2D Canvas renderer (`?render=2d`), Ultron bots, Day/Night & zoom
│   ├── scene3d-model.mjs        # Pure 3D coordinates, camera presets, android poses, trips & action clips
│   ├── scene3d.mjs              # Three.js 3D world, Ultron Prime mesh, 360° view, robot animations & links
│   ├── village.css              # Complete `hsl()` Day/Night/Fullscreen/Org-Chart responsive styling
│   └── village.mjs              # Client state store, SSE listener, camera/keyboard/UI controller
│
├── examples/                    # Zero-server preview & minimal sample config project
│   ├── README.md                # Guide for offline preview & `avw serve --project examples --demo`
│   ├── TASKS.md                 # Sample Markdown tasks table
│   ├── agents-village.config.json # Sample multi-building/squad config (`"growth": "auto"`)
│   ├── village-neighbors-night.svg # Multi-project Night Mode SVG preview used in root README
│   ├── village-preview.html     # 100% self-contained single-file `file://` HTML preview
│   └── village-preview.svg      # Day Mode 3D/Iso SVG preview used in root README
│
└── test/                        # Vitest suite (19 files, 181 tests)
    ├── agents.test.ts
    ├── board.test.ts
    ├── cli-serve.test.ts        # Full CLI end-to-end spawn & HTTP/hooks verification
    ├── config.test.ts
    ├── event-model.test.ts
    ├── fleet-model.test.ts
    ├── fleet.test.ts
    ├── hook.test.ts
    ├── install-hooks.test.ts
    ├── msg.test.ts
    ├── multi-project.test.ts    # Multi-project registry, combined server & port collision checks
    ├── pano-model.test.ts       # 360° look maths, compass, minimap, walkable ground & street routing
    ├── preview.test.ts          # Validates `examples/village-preview.html` (`new Function()`) & SVGs
    ├── project-profile.test.ts
    ├── render-model.test.ts
    ├── repo-scan.test.ts
    ├── scene.test.ts
    ├── scene3d-model.test.ts
    └── server.test.ts
```
