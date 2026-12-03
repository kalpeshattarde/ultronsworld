# Project Context (`CONTEXT.md`)

`ultronsworld` (**Agent Village**) is a strictly local, privacy-preserving 3D & 2D developer visualization tool built with **Node.js 22+ built-ins**, **Three.js (`^0.187.0`, vendored locally)**, **Vanilla ES Modules HTML/CSS**, and **Vitest (`^5.1.2`)**.

---

## 1. Core Purpose
Watch AI coding assistants (Claude Code, Antigravity, ChatGPT/Codex, Gemini, Cursor, Copilot, Aider, Ollama/local LLMs) work across one or multiple codebases on `http://127.0.0.1:<port>` (or standalone offline via `examples/village-preview.html`):
- **Buildings** map repository folders (`taskPrefixes` + `paths`), gain floors as tasks complete and machinery as folders grow (`"growth": "auto"`).
- **Proving Ground gates** light green/red as `typecheck`, `lint`, `tests`, and `build` commands pass or fail.
- **Ultron Prime androids** carry domain-adapted tools (`src/project-profile.mjs` + `public/project-theme.mjs`) and exchange color-coded handoffs, questions, answers, blockers, and completion arcs.
- **Company Org Chart (`Agents` tab)** and **Fleet Board (`Fleet` tab)** visualize reporting structure and persisted JSONL agent messages.

---

## 2. Runtime & Stack Summary

| Component | Technology | Notes |
| :--- | :--- | :--- |
| **Runtime** | Node.js `>=22.0.0` (ESM `"type": "module"`) | Zero runtime dependencies other than `three` |
| **3D Engine** | Three.js `^0.187.0` | Served locally from `/vendor/three/` (rewritten imports in `src/server.mjs`) |
| **2D Fallback & Previews** | HTML5 Canvas 2D (`public/scene.mjs`, `examples/village-preview.html`) | Works with `?render=2d` or zero-server `file://` |
| **HTTP & Realtime** | `node:http` + Server-Sent Events (`/stream`) | `127.0.0.1` only; max 10 SSE clients; no external network calls |
| **Testing & Style** | Vitest `^5.1.2`, Prettier `^3.10.1` | 19 test files, 179 tests, Node-only test environment |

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
