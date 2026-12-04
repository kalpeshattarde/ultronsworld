# Project Context (`CONTEXT.md`)

`ultronsworld` (**Agent Village**) is a strictly local, privacy-preserving 3D & 2D developer visualization tool built with **Node.js 22+ built-ins**, **Three.js (`^0.187.0`, vendored locally)**, **Vanilla ES Modules HTML/CSS**, and **Vitest (`^5.1.2`)**.

---

## 1. Core Purpose
Watch AI coding assistants (Claude Code, Antigravity, ChatGPT/Codex, Gemini, Cursor, Copilot, Aider, Ollama/local LLMs) work across one or multiple codebases on `http://127.0.0.1:<port>` (or standalone offline via `examples/village-preview.html`):
- **Buildings** map repository folders (`taskPrefixes` + `paths`), gain floors as tasks complete and machinery as folders grow (`"growth": "auto"`).
- **Proving Ground gates** light green/red as `typecheck`, `lint`, `tests`, and `build` commands pass or fail.
- **Ultron Prime androids** (in 3D, the Blender-built Prime unit model, with the procedural robot as the fallback) carry domain-adapted tools (`src/project-profile.mjs` + `public/project-theme.mjs`) and exchange color-coded handoffs, questions, answers, blockers, and completion arcs.
- **Company Org Chart (`Agents` tab)** and **Fleet Board (`Fleet` tab)** visualize reporting structure and persisted JSONL agent messages.
- **Agent control plane (Phase 1, opt-in pieces):** live token/cost burn per session and building, loop and edit-conflict alerts, and Pause / Resume / Approve / Block / budget-cap controls for guarded sessions (section 5).

---

## 2. Runtime & Stack Summary

| Component | Technology | Notes |
| :--- | :--- | :--- |
| **Runtime** | Node.js `>=22.0.0` (ESM `"type": "module"`) | Zero runtime dependencies other than `three` |
| **3D Engine** | Three.js `^0.187.0` | Served locally from `/vendor/three/` (rewritten imports in `src/server.mjs`) |
| **2D Fallback & Previews** | HTML5 Canvas 2D (`public/scene.mjs`, `examples/village-preview.html`) | Works with `?render=2d` or zero-server `file://` |
| **HTTP & Realtime** | `node:http` + Server-Sent Events (`/stream`) | `127.0.0.1` only; max 10 SSE clients; no external network calls |
| **Robot model** | Binary glTF `public/models/prime_unit.glb` (`model/gltf-binary`) | Built in Blender by `tools/blender/`; about 1 MB, no textures, `KHR_mesh_quantization`; loaded with the vendored `GLTFLoader` |
| **Testing & Style** | Vitest `^5.1.2`, Prettier `^3.10.1` | 25 test files, 292 tests, Node-only test environment |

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
- `POST /control/session` and the usage proxy reject non-local `Origin` headers (`403`). The proxy forwards requests and responses unchanged and reads only response `usage` and `model`.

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
- `avw hooks install --guard [--guard-timeout 600]`: PreToolUse runs synchronously and waits while held. Block makes it exit `2`, with a plain reason on stderr for the agent. It lets the call through when the village is down. When it times out it blocks the call, unless `AVW_GUARD_TIMEOUT_ACTION=allow`.
- `avw hooks install --read-usage`: reads only model names and token counts from the Claude Code transcript, deduplicated by hashed message ids.
- `avw proxy [--port 4320] [--budget] [--daily-budget] [--max-rpm]`: a `127.0.0.1` reverse proxy for Anthropic (`/anthropic`) and OpenAI (`/openai/v1`), for both JSON and SSE.
  - When a cap is reached it answers `429` (`x-should-retry: false`) in the provider's error shape and alerts the village.
  - Label a session with an `x-avw-session` header.
  - Use the proxy or `--read-usage` for an agent, never both (spend would be counted twice).
