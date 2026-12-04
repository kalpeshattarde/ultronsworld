# Session Handoff & Continuation (`CONTINUATION.md`)

> Last synced across **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.
> Last update: 2026-12-04 `[claude-code]`, part way through **Phase 1** of the AI Agent Control Plane upgrade. The 360° view / UI branch (`claude/gallant-bohr-kysqvk`) is merged into `main`, and so are the Prime unit Blender model (Parts 1-4) and its use as the 3D village's bots (section 4).

---

## 1. Current Repository State
- **GitHub Repository:** `https://github.com/kalpeshattarde/ultronsworld.git` (`branch: main`)
- **NPM Package Name:** `ultronsworld` (`bin`: `avw`, `ultronsworld`, version `0.1.0`)
- **Tests:** `25` Vitest files, `292` tests passing; `npm run format:check` clean. Blender model: 41 Python tests (`python3 -m unittest discover -s tools/blender/tests`).
- **Latest Code State:**
  - `825b44d`, `efd8468`, `171e7f0` (merged into `main` with `98042d3`'s offline preview update): the Prime unit Blender model, Parts 1-4, and Prime units as the 3D village's robots (`public/models/prime_unit.glb`, `buildPrime`, `?bot=classic` for the procedural robot).
  - Merge of `claude/gallant-bohr-kysqvk` into `main`: 360° street-level view, robot animation set, app shell UI/UX overhaul and Follow Bot fixes (`be7cc35`, `273f0b3`, `5438887`), combined with Phase 1 below. See "Notes for whoever resumes" for what moved.
  - `0d0f02c` `feat(control): Phase 1 ...`: Phase 1 backend for the agent control plane, the panel and header UI pieces, and these handoff notes. Section 3 lists what is done and what is left.
  - `2c8c779`: Documentation suite from the Claude Code and Antigravity sessions.
  - `248c8af`: Sculpted 3D Ultron Prime units, Follow Bot portrait angle, scrollable Agents org chart, updated `examples/village-preview.html`.

---

## 2. Active Local Workspace Note (Windows)
- Three working copies exist on disk. **Pull before you edit in any of them**, because Phase 1 was written in the third one:
  1. `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld` (renamed clone)
  2. `d:\Kalpesh\akceleratehq-cold-email-engine\agents-virtual-world` (legacy folder; delete it once no IDE window holds it open)
  3. `d:\Kalpesh\ultronsworld`: Phase 1 work was done and pushed from here.
- Run one AI coding session per working copy. Shared files such as `public/scene3d.mjs`, `public/village.mjs` and `README.md` get overwritten otherwise.

---

## 3. Control Plane Upgrade (Phases 1-4)

The goal is an **AI Agent Control Plane + 120-Person Team Village + Online Repo Tracker**, built in order. Run `npm run format:check` and `npm test` after every phase, and do not move on until both pass.

**Status, checked against the code on 2026-12-04 (`main` at `22286b6`):**

| Phase | State | Done |
| :--- | :--- | :--- |
| 1 | Backend finished and tested. The UI pieces are built but not wired in or styled, and nothing is drawn in the 3D and 2D scenes yet. | 10 of 16 spec items, 4 more partly; roughly 70% of the work |
| 2 | Not started. Only the `growth` setting exists, and it predates the plan. | About 10% |
| 3 | Not started. | 0% |
| 4 | Not started. | 0% |

Overall, about a quarter of the plan is done.

### Phase 1: local agent control, loop and conflict detection, live token and cost burn

**Done (backend, all tested):**
- `src/pricing.mjs` (new): model price table (`PRICING_AS_OF = "2026-11-03"`), `priceFor`, `estimateCostUsd`, `mergePricing` (used by `avw proxy --pricing <file.json>`).
- `src/contract.mjs`:
  - New `Usage` event.
  - Optional bounded event fields `owner {id,name}`, `usage {model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd}` and `control {callId, gatePending, waitMs}`.
  - Control actions, `USAGE_LIMITS` and `GUARD_TIMEOUT`.
- `src/event-model.mjs`:
  - Per-session and per-building tokens and cost, plus a rolling 5-minute `costPerMin`.
  - Loop detector: 3 failures in a row, or the same tool and target 5 times in 60s.
  - Conflict detector: 2 or more sessions writing the same path within 120s. It also adds a red `conflict` link.
  - Session pause, resume, approve, block and budget; pending guarded calls; `alerts`; `publicState()`.
- `src/server.mjs`:
  - `GET/POST /control/session` and `GET /control/decision`.
  - A guarded `PreToolUse` gets `200 {decision: "allow" | "hold"}`.
  - Control POSTs reject a non-local `Origin` with `403`.
- `src/hook.mjs`:
  - `--guard`: a synchronous PreToolUse that waits for Approve or Block. On Block it exits `2` with a plain reason on stderr. It lets the call through when the village is down.
  - `--read-usage`: reads only model names and token counts from the transcript.
  - `AVW_OWNER` / `AVW_OWNER_ID`.
- `src/install-hooks.mjs`: `avw hooks install --guard [--guard-timeout 600] [--read-usage]`. The default install is unchanged (async, timeout 5).
- `src/proxy.mjs` (new) and `avw proxy` (port `4320`, `127.0.0.1` only):
  - Anthropic and OpenAI reverse proxy that reads only response `usage` and `model`.
  - Per-session budget (`--budget`), daily budget (`--daily-budget`) and a runaway kill switch (`--max-rpm`).
  - Answers with 429 JSON and alerts the village.
- `src/demo.mjs`: demo robots now spend tokens and stage one deliberate edit conflict.

**Done (UI pieces, not yet wired into `village.mjs`):**
- `public/render-model.mjs`: `formatUsd`, `formatTokens`, `heatLevel`, `usageLine`, `burnView`, `combinedMetrics`, `sessionOfId`, `controlView`, `alertItems` (tested in `test/render-model.test.ts`).
- `public/panel.mjs`:
  - Header burn pill and alert banner, with a Show button that focuses the robot.
  - Per-builder usage line, alert reason and waiting calls.
  - Pause/Resume, Approve, Block and budget-cap controls. These render only when `renderPanel` gets `onControl`.
- `public/index.html`: `#burn` pill, `#alert-banner`, Conflict legend chip, heat-ring help text.
- What the live page shows today:
  - The burn pill and the alert banner render from `state.metrics` and `state.alerts`, but they are unstyled.
  - With several projects, the "All" view shows only the first project's numbers and alerts.
  - The Pause / Resume / Approve / Block / budget controls never show, because `renderAll()` does not pass `onControl`.

**Left to do for Phase 1 (resume here, in order):**
1. `public/village.mjs`:
   - `activeVillages()` single-village entry: add `links: state.links ?? []`, `metrics`, `sessions` and `alerts`. This is an existing bug: server-recorded links never render in single-project mode.
   - `panelStateFor()` "All" view: merge `sessions`, tag alerts with `villageId`, and set `metrics: combinedMetrics(vList)`.
   - `renderAll()`: pass `onControl: model.mode === "live" ? sendControl : undefined` and `banner: { metrics, alerts }` (all villages, newest alert first).
   - Add `sendControl(cmd)`: `fetch("/control/session", { method: "POST", headers: { "content-type": "application/json" }, body })`. Show a failure briefly in the `#updated` line.
   - `buildFrameVillages()`: add `heat: heatLevel(bot)`, `alert`, and `conflictWith` (`${v.id}:${bot.alertWith}` when `bot.alert === "conflict"`).
   - Fix `selectBuilderByKey()`. Villager ids contain `:`, so raw ids from single-village panel rows are never given the village prefix and the robot is never focused. Add the prefix unless the key exactly matches a known `${v.id}:${bot.id}`.
2. `public/village.css`, using `hsl()` only:
   - `.burn` pill, with `[data-level="high"]` in amber.
   - `.alert-banner` / `.alert-item`, `.row-controls`, `.btn-xs`, `.budget-input`, `.row-usage`, `.row-alert`.
   - `k-conflict` variants for `.l3d-link`, `.ag-link`, `.ag-packet` and `.ag-arrow`.
3. `public/scene3d.mjs` (do not change `buildUltron`'s design):
   - `LINK_COLORS.conflict` (crimson) and `LINK_LABEL.conflict`.
   - A heat ring per robot, created lazily in `poseRobot`: radius about 0.74 to 0.88, teal for normal, amber for high, flashing crimson for alert. It stays steady under reduced motion and is hidden for `none`. It must work for Prime units (`buildPrime`, the default) and for the procedural robot (`buildUltron`, `?bot=classic`).
   - A pool of crimson warning beams between `conflictWith` pairs, deduped.
4. `public/scene.mjs`: a heat ellipse in `drawUltronRobot`, and a dashed crimson beam between conflict pairs in `drawScene`.
5. `public/agents-model.mjs`: add `"conflict"` to `LINK_KINDS`. Today a conflict link falls back to the plain `note` kind. `public/agents-view.mjs`: `KIND_LABEL.conflict = "Conflict"`, and `toneFor` maps conflict to `tone-stop`.
6. Tests for any new pure helpers, then `npm run format:check` and `npm test`.
7. Docs: UI controls in `README.md`, `USER-GUIDE.md` and `APP-FLOWS.md`.

### Phase 2: scale rendering for big repos and teams of 11 to 120 people
- Make `growth`, `MAX_FEATURES` and `MAX_VILLAGERS` configurable.
- Grow the grid from 11x11 to 15x15 to 21x21 while canonical building positions stay fixed.
- Repo and Squad districts. Org chart: Org → Repo/Squad → Devs → Agents → Subagents.
- Shared robot materials.
- 3-tier LOD: beacons, `InstancedMesh` crowds, and full robots (`buildPrime`, or the `buildUltron` fallback) up close. Prime units already share one geometry set; only their materials are per robot.
- Crowd pooling: a building with more than 6 bots shows 6 plus a `+N bots · $X.XX` badge.
- Limit `updateLabels` to about 15 labels.
- SSE delta streaming.
- A 120-person / 300-bot benchmark test.
- Starting points in today's code:
  - **Settings:** `growth` is already a config key (`"auto"` or `"off"`). `MAX_FEATURES = 8` (`src/project-profile.mjs`) and `MAX_VILLAGERS = 30` (`src/event-model.mjs`) are fixed constants.
  - **Grid:** `GRID_SIZE = 11` and the canonical tiles are fixed in `public/layout.mjs`.
  - **Org chart:** today it is You → project teams → main agents → subagents (`buildOrg()` in `public/agents-model.mjs`). Phase 1's `owner {id, name}` field can supply the Devs level.
  - **Labels and streaming:** `updateLabels()` in `public/scene3d.mjs` has no cap. `/stream` sends the whole state, at most every 250 ms (`SSE_MIN_GAP_MS`).

### Phase 3: team hub (opt-in only)
- `avw hub --port --bind [--data-dir]` with multi-tenant workspaces.
  - API-key ingest at `POST /api/hub/events`; viewer auth for `/api/hub/stream` and `/api/hub/state`.
  - JSONL persistence, cross-developer conflicts, team red gates, Slack/Discord webhooks.
  - Dockerfile and `docker-compose`.
- `avw link --hub --token [--user] [--privacy strict|standard]`.
  - The token comes from `AVW_HUB_TOKEN` or a user config outside git.
  - Sanitized events are relayed in batches, with a bounded retry queue that drops the oldest.
- E2E tests: auth rejection, cross-developer conflict, privacy.
- Starting points: none of this exists yet. There is no `hub` or `link` command and no Dockerfile. `src/instances.mjs` and the neighbour villages only combine local projects.
- Before you start: `AGENTS.md` says to bind HTTP to `127.0.0.1` only. The hub's `--bind` would be the one exception, so first add an explicit rule for it to `AGENTS.md`. Keep the local server, hook and proxy on `127.0.0.1`.

### Phase 4: GitHub integration and docs
- `POST /webhooks/github` with an HMAC check of `X-Hub-Signature-256`. Handle `push`, `pull_request`, `check_run` and `workflow_run`.
- Profile repos with the Trees API (paths and sizes only).
- Add a `team` config (`org`, `repoSlug`, `hubUrl`) to `ALLOWED_KEYS`, and merge webhook data with link streams.
- Mock-payload tests.
- Update `README.md`, `CONTEXT.md` and `PROJECT-STRUCTURE.md`.
- Starting points: none of this exists yet. `ALLOWED_KEYS` in `src/config.mjs` has no `team` key.

### Notes for whoever resumes
- Count an agent's spend with either `avw proxy` or `hooks install --read-usage`, not both, or it is counted twice.
- The proxy never rewrites request bodies. OpenAI streaming chat calls only report usage when the client sends `stream_options: { include_usage: true }`. Without it the response is still forwarded, but its tokens and cost are not counted.
- On Windows, run Vitest from PowerShell. Under Git Bash the `D:` vs `d:` path casing loads Vitest twice and every suite fails.
- **After the 360° / UI merge (affects Phase 1 steps 1 to 3):**
  - The header was rebuilt: brand, tabs, then `.top-status` with `#burn`, `#conn`, `#updated`, `#reconnect`, Night mode and Full screen.
    - Its status column never shrinks below one line; the brand title ellipsises instead.
    - While `#burn` is showing, Night mode and Full screen drop their labels from 601 to 1599px, and the "Updated" time hides from 601 to 1299px (`:has(#burn:not([hidden]))` rules in `public/village.css`).
    - On phones (`max-width: 600px`) the header turns icon-only, but the burn pill still pushes Full screen onto a second line. Give the `.burn` pill a compact form there.
  - The map help now lives in the **Controls** popover and is written by `renderHelp()` from `HELP` in `public/village.mjs`. The heat-ring sentence is `RING_HELP` there; the 3D/2D heat rings themselves are still to do.
  - Builder rows in `public/panel.mjs` are keyed (`keyedRows`) and rebuilt only when their signature changes. When you show a new per-row field, add it to that `sig`, or the row will not update.
  - Clicking a robot opens the inspector card (`renderInspector()` in `public/village.mjs`). Spend and controls could go there too.
  - `poseRobot` in `public/scene3d.mjs` now also plays one-shot actions, and robots beam in through a clipping plane (`spawn`). Keep a new heat ring out of the clipped materials, or fade it in with the spawn.
- **Reference for Phase 1 steps 1 to 4:** `examples/village-preview.html` simulates the Phase 1 UI with demo data. These pieces can be ported, adjusting names; the preview is standalone, so nothing can be imported from it:
  - the heat ring in its `drawUltronRobot`;
  - the dashed crimson conflict link in `drawWorldLinks`;
  - `heatLevel` and `usageLine`;
  - the alert banner, and the builder rows and card that keep their buttons while the text updates.
- `test/hook.test.ts` "exits 0 quickly" has a 2s budget. It can fail on a cold first run with 23 parallel workers, so rerun it before assuming a regression. The hook itself takes about 175 ms with the server down.

---

## 4. Other Next Actions
1. **Prime unit Blender model (`tools/blender/`, on `claude/gallant-bohr-kysqvk`):**
   - Parts 1-4 are done: head and faceplate, torso and shoulders, arms and hands, pelvis, legs and feet, plus the three PBR materials. The unit stands 2.31 m in the A-pose with its feet on Z = 0. It is an original android design; keep it that way rather than copying a film character.
   - The 3D village uses it: `public/models/prime_unit.glb` (about 56k triangles, 1 MB) is loaded by `buildPrime` in `public/scene3d.mjs`. `buildUltron` is the fallback, and `?bot=classic` forces it.
   - After changing the model, rebuild the web file and commit it: `blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb`. `test/prime-model.test.ts` checks its rig, names, budget and height.
   - Renders: add `--render tools/blender/out/renders` (Blender 3.6 to 4.x, Cycles).
   - Test the pure Python with `python3 -m unittest discover -s tools/blender/tests -v`.
   - Ideas: a jaw node in the web model for talking, a lower-detail model for crowds (Phase 2 LOD).
2. **Clean up the legacy folder:** close any IDE window on `agents-virtual-world`, then delete it.
3. **Optional npm publish**, so `npx -y ultronsworld` works from anywhere:
   ```bash
   npm pack --dry-run
   npm login
   npm publish --access public
   ```
4. **Ongoing rules:** run `npm run format:check` and `npm test` after every change, and follow `AGENTS.md`.
