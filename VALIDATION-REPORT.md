# Validation & Test Report (`VALIDATION-REPORT.md`)

> Verified across clean local clones on commit `ea0cf40` (code/package/docs rename to `ultronsworld`), `248c8af` (3D classic robot + example preview), and re-verified after adding the documentation suite. Re-verified on 2026-12-03 on branch `claude/gallant-bohr-kysqvk` after the 360° view, robot animation and UI/UX work. Re-verified again on 2026-12-03 after merging that branch into `main` with the Phase 1 control plane (`0d0f02c`).

---

## 1. Code Formatting & Automated Test Suite

| Check | Command | Latest Observed Result |
| :--- | :--- | :--- |
| **Prettier Style Check** | `npm run format:check` | `All matched files use Prettier code style!` |
| **Vitest Full Suite** | `npm test` (`vitest run`) | `24 passed (24)` test files, `280 passed (280)` tests |

### Automated Suite Breakdown (24 Files / 280 Tests)
- `test/agents.test.ts` (6 tests) — Org hierarchy (`buildOrg`), subagent job titles (`orgTitle`), agent comms links, row wrapping (`splitRows`, `layoutOrg` with a box), spine edge routing (`orgEdgePath`), card-edge clipping (`clipToCard`) and fit scale (`chartScale`)
- `test/board.test.ts` (15 tests) — Message validation, secret filtering (`looksLikeSecret`), JSONL storage, coverage reads
- `test/cli-serve.test.ts` (2 tests) — Real CLI spawn (`serve --demo`), repo task/git scanning, hooks install/remove, invalid config exits
- `test/config.test.ts` (6 tests) — Config schema defaults, `"growth"` validation, strict error messages
- `test/control.test.ts` (18 tests) — Guardrail fields in `validateEvent` (usage, cost, alerts, owner, control), `/state` burn over HTTP, guarded tool calls and `/control/session` Pause, Resume, Approve, Block and budget cap, bad control requests refused
- `test/event-model.test.ts` (21 tests) — Path classification, bash gate matching, provider/topic mapping
- `test/fleet-model.test.ts` (5 tests) — Squad district metrics & message runner state
- `test/fleet.test.ts` (6 tests) — `/fleet/messages` HTTP validation, filtering, in-memory `--demo` isolation
- `test/guardrails.test.ts` (26 tests) — Usage and burn totals, loop detector (failure streaks, repeated edits, resets), conflict detector (two sessions writing one file), agent control holds, proxy alerts, owner labels and `publicState` privacy
- `test/hook-guard.test.ts` (10 tests) — `--guard` holds with Approve / Block and fail-open, `AVW_OWNER` labels, transcript usage reading (numbers and model names only)
- `test/hook.test.ts` (27 tests) — `hook.mjs` process isolation, stdin parsing, secret sanitization, exit 0 guarantees
- `test/install-hooks.test.ts` (10 tests) — Safe `.claude/settings.local.json` updates, legacy hook upgrades, `--guard` / `--guard-timeout` and `--read-usage` options
- `test/msg.test.ts` (6 tests) — `avw msg send|inbox|thread` both live (HTTP) and offline (JSONL)
- `test/multi-project.test.ts` (4 tests) — Config `neighbors`, combined server routing, auto-port collision avoidance
- `test/pano-model.test.ts` (16 tests) — 360° look/zoom limits, look directions, drag-to-look, compass headings, view cone, walkable ground (buildings, stream, bridges, sea), street network & chevrons, walking routes, height-aware sight lines (`sightClear`) and minimap round trips
- `test/preview.test.ts` (2 tests) — Zero-server `examples/village-preview.html` `new Function()` syntax validation, feature labels and element ids, no `innerHTML`, plus SVG integrity checks
- `test/pricing.test.ts` (19 tests) — Model id normalisation, price family lookup, token cost estimates (cache writes, cached input, long-context tier), pricing overrides
- `test/project-profile.test.ts` (4 tests) — 10-domain detection & feature folder growth rules
- `test/proxy.test.ts` (17 tests) — Anthropic and OpenAI usage parsing (JSON and SSE), byte-for-byte passthrough, session and daily budgets (`429`), runaway calls-per-minute kill switch, paused sessions, localhost only
- `test/render-model.test.ts` (28 tests) — Topics, tool labels, status badges, building levels, token burn formatting, heat-ring levels, burn pill, alert banner and per-agent controls
- `test/repo-scan.test.ts` (4 tests) — Markdown `TASKS.md` table parsing & git metadata scanning
- `test/scene.test.ts` (3 tests) — 2D layout projections & robot renderer contract checks
- `test/scene3d-model.test.ts` (16 tests) — 3D world placement, footprints, `extraFloors`, camera coordinates, walk vs jet-hop trips, flight poses, emotes and action clips (celebrate, wave, transmit, spawn, power-up, head look)
- `test/server.test.ts` (9 tests) — HTTP `127.0.0.1` security guards (`421`, `415`, `413`, `400`, `405`), `/stream` SSE, vendored `/vendor/three` import rewriting & path traversal blocking

---

## 2. Live Browser & Visual Verification Results
- **3D WebGL Live App (`http://127.0.0.1:4391/` via headless Chrome DevTools WebSocket):**
  - Inspected the classic robot's 3D hero close-up in Day Mode (`Follow Bot` 3/4 portrait) and Night Mode, confirming sculpted head crests/mandibles/visor, layered chest core, Follow Bot framing, and 0 console errors.
  - Inspected `Agents` org chart tab with `.agents-scroll` verifying horizontal scroll-centering on `You · Founder & CEO`.
- **Standalone Offline Preview (`file:///.../examples/village-preview.html`):**
  - Rendered both `Follow Bot` zoomed close-up (`DrawUltronRobot` chrome/crimson details & welding animations) and `3 Neighbor Villages` → `Agents` hierarchy tab cleanly via headless Chrome CDP with zero runtime exceptions.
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

---

## 3. Clean Sibling Clone Verification (`d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld`)
- Verified `git clone https://github.com/kalpeshattarde/ultronsworld.git`, `npm ci` (`added 38 packages`, `0 vulnerabilities`), `npm run format:check`, and `npm test` (`18 passed`, `152 passed`) directly inside the clean renamed checkout.
