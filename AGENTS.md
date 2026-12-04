# Rules for AI Agents and Contributors — `ultronsworld` (Agent Village)

> **Starting a session?** Read [CONTINUATION.md](CONTINUATION.md) first for current repository status and active workspace notes, [CONTEXT.md](CONTEXT.md) for architecture/endpoints, [MEMORY.md](MEMORY.md) for solved platform edge cases, and [PROJECT-STRUCTURE.md](PROJECT-STRUCTURE.md) for the file map.

---

## 1. Ground Rules

1. **Verify Before Declaring Done:** Always run `npm run format:check` and `npm test` (`25` test files, `292` tests via Vitest) before committing or reporting completion. When you touch `tools/blender/`, also run `python3 -m unittest discover -s tools/blender/tests`.
2. **Localhost & Security Boundaries (`src/server.mjs`, `src/hook.mjs`, `src/board.mjs`, `src/proxy.mjs`):**
   - Bind HTTP strictly to `127.0.0.1` only; keep non-local `Host` rejection (`421`), `8 KB` body caps (`413`), `application/json` checks (`415`), CSP `default-src 'self'`, `Cache-Control: no-store`, and `X-Content-Type-Options: nosniff`. Control POSTs (`/control/session`) and the usage proxy also reject non-local `Origin` headers (`403`).
   - Never log or accept secrets (`SECRET_PATTERNS` in `src/board.mjs`), file contents, full shell commands, or prompts. Only sanitised metadata (`event`, `session` hash, `provider`, `tool`, relative `path`, bash `program`/`category`, and numeric `usage` with a model name) is emitted.
   - Guard hooks (`--guard`), transcript usage (`--read-usage`), and the usage proxy (`avw proxy`) stay strictly opt-in. The proxy reads only response `usage`/`model`; it never stores or forwards prompt/completion text, headers, or API keys to the village.
3. **DOM & CSS Safety (`public/`):**
   - Build all DOM nodes with `document.createElement` / `createElementNS` and `textContent` only—never use `innerHTML`.
   - Use `hsl()` CSS custom properties in stylesheets (`public/village.css`, `examples/village-preview.html`), avoiding raw external font/CDN fetches.
4. **Pure Model / Renderer Separation:**
   - Keep pure geometry, projection, layout, theme, pricing, and state helpers DOM-free (`src/event-model.mjs`, `src/pricing.mjs`, `src/board.mjs`, `src/project-profile.mjs`, `public/render-model.mjs`, `public/scene3d-model.mjs`, `public/pano-model.mjs`, `public/agents-model.mjs`, `public/fleet-model.mjs`, `public/project-theme.mjs`, `public/prime-model.mjs`) so Node-only Vitest suites test them directly.
5. **Standalone Preview Integrity (`examples/village-preview.html`):**
   - Must work directly from `file://` without a local server (`test/preview.test.ts` rejects `<script type="module">` and `<script src=...>` and compiles the inline script via `new Function()`).
6. **Ultron Prime Visuals & Backwards Compatibility:**
   - Preserve the sculpted **Ultron Prime** chrome/crimson robot design (`buildUltron` in `public/scene3d.mjs` and `drawUltronRobot` in `examples/village-preview.html`).
   - The 3D village's bots are the Blender-built **Prime unit**, an original design (`buildPrime` in `public/scene3d.mjs`, loading `public/models/prime_unit.glb`). `buildUltron` stays as the fallback (`?bot=classic`, or when the model is missing or fails to load). Rebuild the model only with `tools/blender/build_prime_unit.py --web-glb`, and keep its `J_<joint>` / `M_<joint>_<kind>` names, which `test/prime-model.test.ts` checks.
   - Keep the short `avw` binary, `agents-village.config.json` config filename, `"Agent Village"` product title, and historical `LEGACY_MARKERS` in `src/install-hooks.mjs` intact alongside `ultronsworld`.
7. **Windows & PowerShell 5.1 Compatibility:**
   - Use `;` and `$LASTEXITCODE` checks instead of `&&` in Windows PowerShell 5.1.
   - Always use `os.tmpdir()` (never literal `"/tmp"`) in Node scripts and tests.
   - Use `git -c http.sslBackend=openssl ...` for HTTPS GitHub pushes/fetches when Windows `schannel` rejects certificates.

---

## 2. Core Commands

| Command | Purpose |
| :--- | :--- |
| `npm test` | Run all 25 Vitest suites (292 tests across Node & CLI E2E) |
| `npm run format` | Format JS, MJS, TS, CSS, HTML, and JSON files with Prettier |
| `npm run format:check` | Verify Prettier code formatting across matched files |
| `npm run demo` | Serve the current repo in demo mode (`node bin/avw.mjs serve --demo`) |
| `node bin/avw.mjs serve --project examples --demo` | Launch the sample multi-domain demo on `http://127.0.0.1:4319` |
| `node bin/avw.mjs ensure --project . --port auto` | Start a background server only if one is not already listening |
| `node bin/avw.mjs list` | Inspect all live localhost instances registered in `avw-instances.json` |
| `node bin/avw.mjs prompt --project . --npx` | Print copy-paste agent auto-start prompts |
| `node bin/avw.mjs hooks install --project . --guard --read-usage` | Opt-in: hold tool calls for Approve/Block and count transcript token usage |
| `node bin/avw.mjs proxy --project . --budget 5 --max-rpm 60` | Opt-in `127.0.0.1:4320` usage proxy with budgets and a runaway kill switch |
| `blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb` | Rebuild the Prime unit model the 3D village loads (Blender 3.6 to 4.x) |
| `python3 -m unittest discover -s tools/blender/tests` | Pure-Python tests for the Blender model and its web export (no Blender needed) |

---

## 3. Repository Layout Summary

| Path | Role |
| :--- | :--- |
| `bin/avw.mjs` | Unified CLI entry point (`avw` / `ultronsworld`) |
| `src/` | Node 22+ HTTP/SSE server, config validator, privacy hook, repo scanner, fleet board, instance registry, model pricing, opt-in usage proxy |
| `public/` | Browser frontend: Realistic 3D Three.js scene (`scene3d.mjs`) with a 360° street-level view (`pano-hud.mjs`), Classic 2D fallback (`scene.mjs`), Agents org graph (`agents-view.mjs`), Fleet canvas (`fleet-scene.mjs`) |
| `examples/` | Standalone zero-server `village-preview.html`, day/night SVGs, and sample `agents-village.config.json` |
| `tools/blender/` | Procedural Blender (bpy) build of the Prime unit and its light `.glb` export for the 3D village |
| `test/` | 25 Vitest integration and unit test files |
