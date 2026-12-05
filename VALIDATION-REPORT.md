# Validation & Test Report (`VALIDATION-REPORT.md`)

> Last verified on 2026-12-05 on `main` (working tree, uncommitted) after the UltronView conversion: the `ultronview` npm package (MIT), `ultronview export` and the read-only showcase page.
>
> Earlier: verified across clean local clones on commit `ea0cf40` (an earlier rename of the code, package and docs), `248c8af` (3D classic robot + example preview), and re-verified after adding the documentation suite. Re-verified on 2026-12-03 on branch `claude/gallant-bohr-kysqvk` after the 360° view, robot animation and UI/UX work. Re-verified again on 2026-12-03 after merging that branch into `main` with the Phase 1 control plane (`0d0f02c`). Re-verified on 2026-12-04 on branch `claude/gallant-bohr-kysqvk` with the paid license gate (Milestone 1), growing villages (2A), neighbour-village flights (2B) and the Command Composer (2C).

---

## 1. Code Formatting & Automated Test Suite

| Check | Command | Latest Observed Result |
| :--- | :--- | :--- |
| **Prettier Style Check** | `npm run format:check` | `All matched files use Prettier code style!` |
| **Vitest Full Suite** | `npm test` (`vitest run`) | `30 passed (30)` test files, `442 passed \| 1 skipped (443)` tests. The skipped one is the POSIX-only "finds a real executable file on PATH", on Windows |
| **npm Package** | `npm pack --dry-run` | `ultronview-0.1.0.tgz`: `52` files, `906.6 kB` packed, `2.0 MB` unpacked. `LICENSE` is packed; README images, the SVGs and `village-preview.html` are not |

### Automated Suite Breakdown (30 Files / 443 Tests)
- `test/agents.test.ts` (6 tests) — Org hierarchy (`buildOrg`), subagent job titles (`orgTitle`), agent comms links, row wrapping (`splitRows`, `layoutOrg` with a box), spine edge routing (`orgEdgePath`), card-edge clipping (`clipToCard`) and fit scale (`chartScale`)
- `test/board.test.ts` (15 tests) — Message validation, secret filtering (`looksLikeSecret`), JSONL storage, coverage reads
- `test/cli-serve.test.ts` (10 tests) — Real CLI spawn (`serve --demo`), repo task/git scanning, hooks install/remove, invalid config exits, starting through npm-style links (a linked package folder and the global `avw` link), bare `ultronview` watching the current folder on the next free port, `--version` and help with no license step, `prompt --global` / `--npx`, and `quickstart` (config, guard + usage hooks, village and proxy; an existing config left alone)
- `test/config.test.ts` (6 tests) — Config schema defaults, `"growth"` validation, strict error messages
- `test/control-prompt.test.ts` (68 tests, 1 skipped on Windows) — `POST /control/prompt`: strict request checks (`sanitizePromptRequest`), CLI arguments and environment (`cliArgs`, `childEnv` with `AVW_SESSION`), CLI lookup with no shell including Windows `.cmd` shims (`resolveCli`), `startRun` with the prompt on stdin and late errors handled, HTTP guards (`405`, `421`, `403`, `415`, `413`, `400`, `404`), unregistered, symlinked and missing village roots, runs (argv, cwd, environment, stdin, file edits, Codex, scoped helpers, the 4-run cap also for simultaneous commands, missing CLI), steering notes (queue, signed delivery once, cap also for simultaneous notes, expiry, resume, the real hook printing a signed note and ignoring a forged one), private active files, and the Command Composer view model including a robot that leaves while picked
- `test/control.test.ts` (18 tests) — Guardrail fields in `validateEvent` (usage, cost, alerts, owner, control), `/state` burn over HTTP, guarded tool calls and `/control/session` Pause, Resume, Approve, Block and budget cap, bad control requests refused
- `test/cross-village.test.ts` (22 tests) — Which village a file belongs to (hashed project keys, only a relative `target` sent), visits in the event model (fly to the owning building, keep the home place, end on home work, `Stop`, `SubagentStop` or 45 s of quiet), held calls and loops naming the neighbour's file, visits through the server and the hook / `ultronview emit`, the demo's visiting helper, 3D and 2D flight arcs, and where visitors stand
- `test/demo.test.ts` (5 tests) — The 20-second demo loop: every event passes validation, conflict then costly retry loop then circuit breaker, clean loops, `startDemo` timing
- `test/event-model.test.ts` (21 tests) — Path classification, bash gate matching, provider/topic mapping
- `test/export.test.ts` (11 tests) — `ultronview export`: the page, only the three.js it needs with relative imports, the static contract and the state; writing into an earlier export and refusing folders it must not fill (`--out` checks write nothing); the whole exported page served under `/demo-repo/`, every file it loads fetched from `index.html` down; relative URLs only in `public/`; secrets and local paths hidden and project keys swapped; a local path in the config module or an object key refused; import scanning; and the CLI (defaults, unknown options, unsafe folders)
- `test/fleet-model.test.ts` (5 tests) — Squad district metrics & message runner state
- `test/fleet.test.ts` (6 tests) — `/fleet/messages` HTTP validation, filtering, in-memory `--demo` isolation
- `test/guardrails.test.ts` (28 tests) — Usage and burn totals, loop detector (failure streaks, repeated edits, resets), conflict detector (two sessions writing one file), agent control holds, proxy alerts, owner labels and `publicState` privacy
- `test/hook-guard.test.ts` (11 tests) — `--guard` holds with Approve / Block and fail-open, `AVW_OWNER` labels, transcript usage reading (numbers and model names only), and knowing when Claude Code's spend already goes through the local proxy
- `test/hook.test.ts` (27 tests) — `hook.mjs` process isolation, stdin parsing, secret sanitization, exit 0 guarantees
- `test/install-hooks.test.ts` (12 tests) — Safe `.claude/settings.local.json` updates, legacy hook upgrades (hooks an npm or npx install, or an older name, wrote), a hook file in npx's cache, `--guard` / `--guard-timeout` and `--read-usage` options
- `test/msg.test.ts` (6 tests) — `ultronview msg send|inbox|thread` both live (HTTP) and offline (JSONL)
- `test/multi-project.test.ts` (4 tests) — Config `neighbors`, combined server routing, auto-port collision avoidance
- `test/pano-model.test.ts` (16 tests) — 360° look/zoom limits, look directions, drag-to-look, compass headings, view cone, walkable ground (buildings, stream, bridges, sea), street network & chevrons, walking routes, height-aware sight lines (`sightClear`) and minimap round trips
- `test/preview.test.ts` (2 tests) — Zero-server `examples/village-preview.html` `new Function()` syntax validation, feature labels and element ids, the UltronView name, no `innerHTML`, plus SVG integrity checks
- `test/pricing.test.ts` (19 tests) — Model id normalisation, price family lookup, token cost estimates (cache writes, cached input, long-context tier), pricing overrides
- `test/prime-model.test.ts` (11 tests) — Prime unit helpers and the committed `.glb`: rig joints, mesh names, triangle budget, height and materials
- `test/project-profile.test.ts` (4 tests) — 10-domain detection & feature folder growth rules
- `test/proxy.test.ts` (17 tests) — Anthropic and OpenAI usage parsing (JSON and SSE), byte-for-byte passthrough, session and daily budgets (`429`), runaway calls-per-minute kill switch, paused sessions, localhost only
- `test/render-model.test.ts` (34 tests) — Topics, tool labels, status badges, building levels, token burn formatting, heat-ring levels, burn pill, alert banner, per-agent controls, the combined multi-village view, robot keys, conflict beams, and the showcase's connection labels and read-only note
- `test/repo-scan.test.ts` (10 tests) — Markdown `TASKS.md` table parsing, Markdown checklists (`[x]`, `[ ]`, `[/]`, `[~]` by task prefix, heading or in turn; fenced code skipped; `TODO.md` and `README.md` fallbacks; a table wins) with `taskSource`, and git metadata scanning
- `test/scene.test.ts` (3 tests) — 2D layout projections & robot renderer contract checks
- `test/scene3d-model.test.ts` (16 tests) — 3D world placement, footprints, `extraFloors`, camera coordinates, walk vs jet-hop trips, flight poses, emotes and action clips (celebrate, wave, transmit, spawn, power-up, head look)
- `test/server.test.ts` (14 tests) — HTTP `127.0.0.1` security guards (`421`, `415`, `413`, `400`, `405`), `/stream` SSE, vendored `/vendor/three` imports rewritten to relative URLs (static, side-effect and dynamic) & path traversal blocking, the Prime unit model served as binary glTF, and `snapshot()` (no port, a static contract, the demo's first seconds)
- `test/village-growth.test.ts` (16 tests) — Board sizes growing in 2-cell rings (9, 13, 17, 21) with files and feature folders and never shrinking, fixed building tiles, ring slots, landmarks, avenues, lanes and terrain, and neighbourhoods of different-sized islands in 2D, 3D and the 360° view

---

## 2. Live Browser & Visual Verification Results
- **UltronView showcase and live page (2026-12-05, headless Chrome with SwiftShader WebGL):**
  - **Exported demo** (`ultronview export --project examples --demo`), served under `/demo-repo/` the way GitHub Pages serves a project site: every file loaded, with no 404s. It showed the **Demo snapshot** pill, the read-only note and "seen just now" from the frozen clock, and no Command Composer, agent controls or reconnect button. The 3D village rendered.
  - **Live server** (`serve --project examples --demo`) with the relative URLs: the **Live demo** pill, the Command Composer and the agent controls were all present, and the 3D village rendered.
  - **npm tarball:** installed offline into a temp app, it ran through npm's `ultronview.cmd` and `avw.cmd` shims and through `npx --package=<tgz> ultronview`.
- **3D WebGL Live App (`http://127.0.0.1:4391/` via headless Chrome DevTools WebSocket):**
  - Inspected the classic robot's 3D hero close-up in Day Mode (`Follow Bot` 3/4 portrait) and Night Mode, confirming sculpted head crests/mandibles/visor, layered chest core, Follow Bot framing, and 0 console errors.
  - Inspected `Agents` org chart tab with `.agents-scroll` verifying horizontal scroll-centering on `You · Founder & CEO`.
- **Standalone Offline Preview (`file:///.../examples/village-preview.html`):**
  - Rendered both `Follow Bot` zoomed close-up (`drawUltronRobot` chrome/crimson details & welding animations) and `3 Neighbor Villages` → `Agents` hierarchy tab cleanly via headless Chrome CDP with zero runtime exceptions.
- **360° view, robot animations & new app shell (2026-12-03, headless Chromium with SwiftShader WebGL, `http://127.0.0.1:4391/`):**
  - Desktop 1440×900 and phone 390×844 layouts, Day and Night, Orbit and 360° view, the inspector card with emotes, **360° from here**, the View options and Controls popovers, the compass and minimap, Agents chart fit/zoom with wrapped team rows, and the Fleet map. No console errors.
  - Robot clips checked frame by frame: beam-in, celebrate, power-up, wave, scan, transmit and jet hop with take-off smoke and landing ring.
- **Offline preview update (2026-12-03, headless Edge over CDP, `file://`):** 53 scripted checks passed, with no console errors or exceptions. They covered:
  - the scripted conflict, loop (amber, then held) and budget holds;
  - Approve, Block, Pause, Resume and budget caps from rows and the card, including one approved call on a budget hold;
  - card buttons kept while figures update;
  - the 360° entry, welcome spin, walking, drag-to-look, minimap jumps, robot clicks and **360° from here**;
  - three villages, the Agents chart, and beam-in and beam-out;
  - reduced motion, URL options and the 375 px bottom sheet.
- **Command Composer (2026-12-04, headless Chromium with SwiftShader WebGL, a non-demo server with two neighbour villages and a stand-in CLI via `AVW_CLAUDE_BIN`):** no console errors. It covered:
  - the default target (the running lead agent), then a helper picked from the roster in 3D and in 2D, and the inspector's **Command** button focusing the box;
  - a scoped run for the helper: the stand-in CLI got `-p` only, the village's folder as its working directory, `AVW_SESSION` and `AVW_PORT`, and the prompt on stdin with the helper's role, area and active file; the run's robot arrived and left when the CLI exited;
  - a note for the helper's lead: the roster showed it waiting, the real hook (`src/hook.mjs`) printed it as a signed `{"decision":"block"}` reply at the lead's next step, and the roster cleared;
  - a picked helper whose session ended mid-command: the box kept it as the target, marked it as gone and sent nothing (also on Ctrl+Enter and after a click on empty ground) until **Back to lead**, which kept the typed text.

---

## 3. Clean Sibling Clone Verification (earlier, before the UltronView rename)
- Verified a fresh `git clone` of the repository, `npm ci` (`added 38 packages`, `0 vulnerabilities`), `npm run format:check`, and `npm test` (`18 passed`, `152 passed`) directly inside the clean checkout.
