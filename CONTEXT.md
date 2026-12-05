# Project Context (`CONTEXT.md`)

`ultronview` (**UltronView**) is a strictly local, privacy-preserving 3D & 2D developer visualization tool and agent control plane for solo developers. It is open source (MIT) and published to npm as `ultronview` (section 6). It is built with **Node.js 22+ built-ins**, **Three.js (`^0.187.0`, vendored locally)**, **Vanilla ES Modules HTML/CSS**, and **Vitest (`^5.1.2`)**.

---

## 1. Core Purpose
Watch AI coding assistants (Claude Code, Antigravity, ChatGPT/Codex, Gemini, Cursor, Copilot, Aider, Ollama/local LLMs) work across one or multiple codebases on `http://127.0.0.1:<port>` (or standalone offline via `examples/village-preview.html`):
- **Buildings** map repository folders (`taskPrefixes` + `paths`), gain floors as tasks complete and machinery as folders grow (`"growth": "auto"`). Tasks come from the tasks file's table or, without one, from a Markdown checklist in the tasks file, `TASKS.md`, `TODO.md` or `README.md` (`taskSource` in `src/repo-scan.mjs`).
- **Proving Ground gates** light green/red as `typecheck`, `lint`, `tests`, and `build` commands pass or fail.
- **Robots** (in 3D, the Blender-built Prime unit model, with the earlier procedural robot as the fallback) carry domain-adapted tools (`src/project-profile.mjs` + `public/project-theme.mjs`) and exchange color-coded handoffs, questions, answers, blockers, and completion arcs.
- **Villages grow** from a 9x9 clearing to 13x13, 17x17 and 21x21 boards as the codebase grows (section 7), and robots **fly to neighbour villages** whose files their agent works on (section 8).
- **Company Org Chart (`Agents` tab)** and **Fleet Board (`Fleet` tab)** visualize reporting structure and persisted JSONL agent messages.
- **Agent control plane (Phase 1, opt-in pieces):** live token/cost burn per session and building, loop and edit-conflict alerts, and Pause / Resume / Approve / Block / budget-cap controls for guarded sessions (section 5).
- **Command Composer** in the side panel: start a Claude Code or Codex run in a village's folder, scoped to the robot you clicked, or leave a steering note for a running lead agent (section 9).
- **Static 3D showcase** (`ultronview export`): the same page with one sanitised snapshot, read-only, for GitHub Pages, Vercel or Cloudflare Pages (section 6).

---

## 2. Runtime & Stack Summary

| Component | Technology | Notes |
| :--- | :--- | :--- |
| **Runtime** | Node.js `>=22.0.0` (ESM `"type": "module"`) | Zero runtime dependencies other than `three` |
| **3D Engine** | Three.js `^0.187.0` | The page imports `./vendor/three/...` (relative); the server and the exporter rewrite bare `three` imports (`rewriteThreeImports` in `src/server.mjs`) |
| **2D Fallback & Previews** | HTML5 Canvas 2D (`public/scene.mjs`, `examples/village-preview.html`) | Works with `?render=2d` or zero-server `file://` |
| **HTTP & Realtime** | `node:http` + Server-Sent Events (`/stream`) | `127.0.0.1` only; max 10 SSE clients; no external network calls |
| **Robot model** | Binary glTF `public/models/prime_unit.glb` (`model/gltf-binary`) | Built in Blender by `tools/blender/`; about 1 MB, no textures, `KHR_mesh_quantization`; loaded with the vendored `GLTFLoader` |
| **Testing & Style** | Vitest `^5.1.2`, Prettier `^3.10.1` | 30 test files, 443 tests, Node-only test environment |

---

## 3. Configuration Schema (`agents-village.config.json`)

Every watched project may optionally define an `agents-village.config.json` at its root (`ALLOWED_KEYS` validated by `src/config.mjs`):
- `projectName`, `port`, `tasksFile`, `statusColumn`
- `buildings[]` (`id`, `name`, `about`, `paths`, `taskPrefixes`, optional `shape`)
- `gates[]` (`id`, `name`, `commandPatterns`)
- `commitSignatures[]`
- `squads[]`, `coverageDir`, `messageLog`
- `neighbors[]` (sibling folder paths or `{ id, name, path }`)
- `growth` (`"auto"` or `"off"`)

---

## 4. Security & Privacy Invariants
- `POST /events` accepts strictly sanitised metadata (no file contents, prompts, outputs, or secrets; paths outside the project collapse to `"(outside repo)"`).
- `POST /fleet/messages` runs `looksLikeSecret()` before writing to `fleet/messages.jsonl`.
- Server responses send `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'self'`, and reject non-local `Host` headers with `HTTP 421`.
- Frontend DOM generation uses `createElement` + `textContent` exclusively (`innerHTML` is never used).
- `POST /control/session`, `POST /control/prompt` and the usage proxy reject non-local `Origin` headers (`403`). The proxy forwards requests and responses unchanged and reads only response `usage` and `model`.
- `POST /control/prompt` starts the agent CLI with `child_process.spawn`, an argument array and `shell: false`, never a command string. The prompt goes on the CLI's stdin, never in its arguments, and it is never logged, stored in the state or sent to viewers. The folder is always the real path of a village root this server shows.
- Steering notes live only in server memory and reach the lead's hook signed (HMAC-SHA256) with a per-user key, so another local program cannot inject one. A robot's active file stays in the private `state.tracking.files`, which `publicState()` strips; only the server reads it, to scope a run.
- Neighbour visits send only the neighbour's hashed project key and a path relative to its root (`target`, no `..`): never folder names or absolute paths.
- `ultronview export` writes only the public state (`snapshot()`): project keys are replaced, and text that looks like a secret or names a local folder becomes `"[hidden]"`. A local path in the config module or an object key stops the export.
- The page asks only for relative URLs (`./state`, `./stream`, `./control/*`, `./contract.mjs`, `./vendor/three/...`, `./models/...`), so an export works under a sub-path. A showcase (`STATIC_SNAPSHOT`) never opens the stream or sends a control.

---

## 5. Agent Control Plane (Phase 1)

Status and the remaining UI steps are tracked in [CONTINUATION.md](CONTINUATION.md).

**Usage and guardrails, in the pure reducer (`src/event-model.mjs`):**
- `Usage` events and optional `usage` fields add tokens and cost to the robot, its session, its building, and `metrics`. Each also gets a rolling 5-minute `costPerMin`. When `costUsd` is missing, cost is estimated from `src/pricing.mjs`.
- **Loop alert:** 3 tool failures in a row, or the same tool and target 5 times within 60s with no success or commit in between.
- **Conflict alert:** two or more sessions use write tools on the same path within 120s. A red `conflict` link joins them.
- **Budget alert:** a session goes over its `budgetUsd`.
- Loop and conflict alerts **hold** a session's guarded tool calls until you approve; a budget alert holds them while the session stays over its cap. `publicState()` strips the internal bookkeeping before state reaches the browser.

**Endpoints (`src/server.mjs`):**

| Endpoint | Purpose |
| :--- | :--- |
| `POST /events` | A guarded `PreToolUse` (with `control.gatePending`) gets `200 {decision: "allow" \| "hold", kind, reason}`. Other events get `204`. |
| `GET /control/session?session=<id>` | `paused`, `budgetUsd`, `costUsd`, `costPerMin`, `hold`, and pending calls for one session |
| `POST /control/session` | `{session, action: "pause" \| "resume" \| "approve" \| "block" \| "budget", budgetUsd?, callId?}` |
| `GET /control/decision?session=<id>&callId=<id>` | Polled by guard hooks: `approve`, `block` (with reason), `pending`, or `404 unknown` |

**Opt-in clients:**
- `ultronview hooks install --guard [--guard-timeout 600]`: PreToolUse runs synchronously and waits while held. Block makes it exit `2`, with a plain reason on stderr for the agent. It lets the call through when the village is down. When it times out it blocks the call, unless `AVW_GUARD_TIMEOUT_ACTION=allow`.
- `ultronview hooks install --read-usage`: reads only model names and token counts from the Claude Code transcript, deduplicated by hashed message ids.
- `ultronview proxy [--port 4320] [--budget] [--daily-budget] [--max-rpm]`: a `127.0.0.1` reverse proxy for Anthropic (`/anthropic`) and OpenAI (`/openai/v1`), for both JSON and SSE.
  - When a cap is reached it answers `429` (`x-should-retry: false`) in the provider's error shape and alerts the village.
  - Label a session with an `x-avw-session` header.
  - Use the proxy or `--read-usage` for an agent, never both (spend would be counted twice).

---

## 6. Open source and the static showcase

UltronView is MIT-licensed (`LICENSE`) and published to npm as `ultronview`, with the `ultronview` and `avw` commands. There is no license key: `activate`, `deactivate` and `status` only print a note that none is needed. It is for one developer on their own machine (no hubs, logins or remote telemetry).

**`ultronview export [--project <path> ...] [--out dist] [--demo]`** (`src/export.mjs`) writes a folder any static host serves as it is:

| File | What it is |
| :--- | :--- |
| `index.html`, `village.css`, `*.mjs`, `*.js`, `*.svg` | The village page, as `public/` has it |
| `models/prime_unit.glb` | The Prime unit robot |
| `vendor/three/...` | Only the three.js modules the page imports, with bare `three` imports rewritten to relative URLs |
| `contract.mjs` | The config module, with `STATIC_SNAPSHOT = true` |
| `state.json` | One public snapshot of the village (`createVillageServer().snapshot()`; with `--demo`, `SNAPSHOT_DEMO_MS` into the demo loop) |
| `.nojekyll`, `.ultronview-export` | GitHub Pages serves every file; the marker lets a later export write into the folder again |

- **Showcase mode:** the page reads `./state.json` once, shows the "Snapshot" or "Demo snapshot" pill and a read-only note, reads state times as of the snapshot, and hides the Command Composer and the agent controls.
- **Privacy:** project keys are replaced (`exportKey`); strings that look like secrets or name a local path become `"[hidden]"`; a local path in the config module or an object key stops the export.
- **`--out` refusals:** a drive root, the home folder, a watched project or a folder above one, this tool's own files, and a non-empty folder without the `.ultronview-export` marker.

**Environment:** `ULTRONVIEW_PORT` (then `AVW_PORT`, then `RF_VILLAGE_PORT`) sets the default port. `ULTRONVIEW_DIR` (or the older `AVW_LICENSE_DIR`) names the private settings folder, `~/.ultronview` by default, which holds `steer.key`; a key an older install left in `~/.agent-village` is still read.

---

## 7. Growing villages

A compact project starts on a **9x9 clearing**. The island grows by a 2-cell ring to **13x13**, **17x17**, then **21x21** (`GRID_SIZES` and `GROWTH_STEPS` in `public/layout.mjs`) when tracked source files reach 150 / 600 / 2,000, feature folders reach 3 / 5 / 7, or buildings fill the clearing.

- Every board shares the town square's centre, so existing building tiles never move; new buildings fill one ring at a time.
- Each new ring brings avenues, lanes, farmland and two landmarks (wind turbine, water tower, observatory, relay mast, monument, solar farm). The 3D and 2D views, the 360° street grid and the camera framing follow the island's size.
- The browser never shrinks a village while it is open. `?grid=13|17|21` previews a larger board.

---

## 8. Neighbour visits (cross-village flights)

When one server shows several projects as neighbour villages, a robot whose agent reads or edits a file in another village flies there along a curved arc, works at the building that owns the file, and flies home (`public/flight-model.mjs`, `public/motion.mjs`).

- The Claude Code hook and `ultronview emit` walk up from the file to the nearest project root the server shows, comparing hashed project keys (`neighborTarget` in `src/instances.mjs`), and send `target: {project, path}` with a relative path.
- The same session (or one of its subagents) reporting from a neighbour village is the same robot visiting, not a second robot. It keeps its place at home; the visited village lights the building, logs the visitor and records checks it runs there.
- A visit ends on work at home, at `Stop` / `SubagentStop`, or after 45 s with no work over there. `ultronview emit` defaults to one session per provider and project.

---

## 9. Command Composer (`POST /control/prompt`)

The **Command** box at the top of the side panel (`public/composer.mjs`, pure view model `public/composer-model.mjs`) talks to the active village's lead agent until you click a robot in the 3D or 2D village or its roster row; then it talks to that robot. If the robot you picked leaves, it stays the target, marked as gone, and nothing is sent until you pick another robot or press **Back to lead**.

**Request** (`application/json`, 8 KB at most, checked by `sanitizePromptRequest` in `src/prompt-dispatch.mjs`):

| Field | Values |
| :--- | :--- |
| `project` / `root` | Village id or key, and/or its folder. A folder must resolve (`realpath`) to exactly a village root this server shows: never a parent, a subfolder or a link to elsewhere (`403 unregistered_root`). |
| `target` | `"lead"` (default), or a villager id: `lead:<session>`, `agent:<provider>:<session>`, `sub:<session>:<agentId>` |
| `mode` | `"run"` (default) or `"steer"` |
| `provider`, `edits` | `"claude"` (default) or `"codex"`; `edits: true` lets the run edit files |
| `prompt` | 1 to 4,000 characters |

**Routing:**
- **Run, lead agent:** the prompt as typed goes to a new run in the village's folder. **Run, any other robot:** the prompt is wrapped with that robot's role, label, area and active file (`scopedPrompt`).
- **Steer:** a note for the running lead (for a helper, its own lead). Only Claude Code lead agents take notes (`409 cannot_steer` for others, `409 no_live_lead` when none runs).

**How a run starts:**
- `claude -p` (with `edits`: `--permission-mode acceptEdits`) or `codex exec -` (with `edits`: `--sandbox workspace-write`). The prompt is written to stdin. Codex needs the folder to be a git repository.
- The CLI comes from `AVW_CLAUDE_BIN` / `AVW_CODEX_BIN` (absolute paths) or a `PATH` search. On Windows a `.exe` runs directly and an npm `.cmd` shim is run as `node <script>`, still without a shell. Missing: `503 cli_missing`.
- The child gets `AVW_SESSION` (12 hex characters) and `AVW_PORT`, so its hooks report as the robot the village shows; `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_PROJECT_DIR` are removed. Its output is discarded.
- At most 4 runs at once (`429 busy`, also when commands arrive together). A run is stopped after 60 minutes. A run without hooks stays on the map while its process lives. The server does not stop its runs when it shuts down, though a Ctrl+C in its terminal reaches them too.

**Steering notes:**
- Held only in server memory: 5 per session (`429 too_many_notes`), dropped after 15 minutes. The roster shows how many wait; the text never reaches the public state.
- The lead's next `PostToolUse` or `Stop` hook sends `/events` with a fresh `x-avw-steer` nonce. The answer carries the note signed with HMAC-SHA256 under `~/.ultronview/steer.key` (`0600`, created on first use; a key an older install left in `~/.agent-village` is still read). The hook checks the signature and prints `{"decision":"block","reason":"<note>"}`, which Claude Code hands to the agent. Notes need the project's hooks (`ultronview hooks install`).

**Answers:** `202 {ok, kind: "run", project, session, villager, provider, scoped}` or `202 {ok, kind: "steer", project, session, villager, queued}`. Errors are `{ok: false, error: {code, message}}`: `400` bad fields or `project_mismatch`, `403` `bad_origin` / `unregistered_root`, `404` `unknown_project` / `unknown_target`, `405`, `409` `root_missing` / `no_live_lead` / `cannot_steer`, `413`, `415`, `421`, `429`, `500`, `503`.
