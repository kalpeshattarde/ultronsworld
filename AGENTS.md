# Rules for AI Agents and Contributors — `ultronsworld` (Agent Village)

> **Starting a session?** Read [CONTINUATION.md](CONTINUATION.md) first for current repository status and active workspace notes, [CONTEXT.md](CONTEXT.md) for architecture/endpoints, [MEMORY.md](MEMORY.md) for solved platform edge cases, and [PROJECT-STRUCTURE.md](PROJECT-STRUCTURE.md) for the file map.

---

## 1. Ground Rules

1. **Verify Before Declaring Done:** Run `npm run format`, `npm run format:check`, and `npm test` via PowerShell after every milestone until 100% green (`30` test files, `428` tests via Vitest). On macOS or Linux, run the same commands in your shell. Always run `npm run format:check` and `npm test` before committing or reporting completion. When you touch `tools/blender/`, also run `python3 -m unittest discover -s tools/blender/tests`.
2. **Localhost & Security Boundaries (`src/server.mjs`, `src/hook.mjs`, `src/proxy.mjs`, `src/board.mjs`, `src/prompt-dispatch.mjs`, `src/steer.mjs`):**
   - Preserve `127.0.0.1`-only binding, `421`/`413`/`415` guards, CSP `default-src 'self'`, `no-store`, `nosniff`, and strict zero-code/zero-prompt/zero-secret guarantees on `src/server.mjs`, `src/hook.mjs`, and `src/proxy.mjs`. Control POSTs (`/control/session`, `/control/prompt`) and the usage proxy also reject non-local `Origin` headers (`403`).
   - Never log or accept secrets (`SECRET_PATTERNS` in `src/board.mjs`), file contents, full shell commands, or prompts. Only sanitised metadata (`event`, `session` hash, `provider`, `tool`, relative `path`, bash `program`/`category`, neighbour `target` key and relative path, and numeric `usage` with a model name) is emitted.
   - Guard hooks (`--guard`), transcript usage (`--read-usage`), and the usage proxy (`avw proxy`) stay strictly opt-in. The proxy reads only response `usage`/`model`; it never stores or forwards prompt/completion text, headers, or API keys to the village.
   - **`POST /control/prompt`** (Command Composer): keep the Origin check, the JSON body cap and strict field checks (`sanitizePromptRequest`). A target folder must resolve (`realpath`) to exactly a registered village root; never fall back to another village. Start agents only with `child_process.spawn`, an explicit argument array and `shell: false` (never `shell: true`, `exec` or string concatenation); pass the prompt on stdin, never in argv; attach `AVW_SESSION`. Keep the run and note caps. A command or note text is never logged, stored in the state or sent to viewers.
   - **Steering notes** stay in server memory, signed with HMAC-SHA256 (`src/steer.mjs`, key in `~/.agent-village/steer.key`, mode `0600`), and the hook prints a note only after verifying its signature against its own nonce. A robot's active file stays in the private `state.tracking.files`, which `publicState()` strips.
3. **DOM & CSS Safety (`public/`):**
   - Build all browser DOM nodes with `document.createElement` / `createElementNS` and `textContent` only (strictly zero `innerHTML`). Static forms such as the Command Composer live in `public/index.html`; scripts only set `textContent`, values and attributes.
   - Use `hsl()` CSS variables and no external CDNs (`public/village.css`, `examples/village-preview.html`).
4. **Pure Model / Renderer Separation:**
   - Keep pure model, state, and layout logic DOM-free so Node-only Vitest suites test them directly: `src/event-model.mjs`, `src/pricing.mjs`, `src/board.mjs`, `src/project-profile.mjs`, `public/render-model.mjs`, `public/layout.mjs`, `public/scene3d-model.mjs`, `public/pano-model.mjs`, `public/agents-model.mjs`, `public/fleet-model.mjs`, `public/flight-model.mjs`, `public/composer-model.mjs`, `public/project-theme.mjs`, `public/prime-model.mjs`.
5. **Standalone Preview Integrity (`examples/village-preview.html`):**
   - Must work directly from `file://` without a local server (`test/preview.test.ts` rejects `<script type="module">` and `<script src=...>` and compiles the inline script via `new Function()`).
6. **Robot Visuals & Backwards Compatibility:**
   - Preserve the sculpted `buildUltron` geometry in `public/scene3d.mjs`, `avw` CLI backward compatibility, `examples/village-preview.html` `file://` standalone integrity, and Windows/PowerShell 5.1 compatibility (`os.tmpdir()`, `os.homedir()`, no hardcoded `"/tmp"`). The preview's 2D robot is `drawUltronRobot`.
   - The 3D village's bots are the Blender-built **Prime unit**, an original design (`buildPrime` in `public/scene3d.mjs`, loading `public/models/prime_unit.glb`). `buildUltron` stays as the fallback (`?bot=classic`, or when the model is missing or fails to load). Rebuild the model only with `tools/blender/build_prime_unit.py --web-glb`, and keep its `J_<joint>` / `M_<joint>_<kind>` names, which `test/prime-model.test.ts` checks.
   - Keep the short `avw` binary, `agents-village.config.json` config filename, `"Agent Village"` product title, and historical `LEGACY_MARKERS` in `src/install-hooks.mjs` intact alongside `ultronsworld`.
   - Avoid all Marvel/comic-book references in UI strings, CLI output, and docs. Existing code identifiers (`buildUltron`, `drawUltronRobot`) and the repository and package name stay as they are.
7. **Paid Product:**
   - Agent Village is 100% paid, sold through Polar.sh: no free tier and no public npm package (`package.json` stays `"private": true`). The only price text is `LICENSE_OFFER` in `src/license.mjs`: "Agent Village Control Plane — Lifetime License: $29 Early Bird for the first 15 buyers (Reg. $99)". Reuse it verbatim; never add another price.
   - No open-source license: there is no `LICENSE` file, and `package.json` says `"license": "UNLICENSED"` (all rights reserved). Do not add one back.
   - Every `avw` command except `help`, `list`, `activate`, `deactivate`, `status` and `hooks remove` needs a license. `AVW_PRO=1` is the development override (`vitest.config.mts` sets it for the test suite).
8. **Windows & PowerShell 5.1 Compatibility:**
   - Use `;` and `$LASTEXITCODE` checks instead of `&&` in Windows PowerShell 5.1.
   - Always use `os.tmpdir()` and `os.homedir()` (never a literal `"/tmp"` or home path) in Node scripts and tests.
   - Find agent CLIs without a shell: `.exe` runs directly and an npm `.cmd` shim runs as `node <script>` (`resolveCli` in `src/prompt-dispatch.mjs`).
   - Use `git -c http.sslBackend=openssl ...` for HTTPS GitHub pushes/fetches when Windows `schannel` rejects certificates.

---

## 2. Core Commands

| Command | Purpose |
| :--- | :--- |
| `npm test` | Run all 30 Vitest suites (428 tests across Node & CLI E2E) |
| `npm run format` | Format JS, MJS, TS, CSS, HTML, and JSON files with Prettier |
| `npm run format:check` | Verify Prettier code formatting across matched files |
| `npm run demo` | Serve the current repo in demo mode (`node bin/avw.mjs serve --demo`) |
| `node bin/avw.mjs activate <key>` / `status [--check]` / `deactivate [--local]` | Activate, check or free the Polar.sh license (saved in `~/.agent-village/license.json`) |
| `node bin/avw.mjs quickstart --dir ../my-app` | Config, guard + usage hooks, village, usage proxy and browser in one step |
| `node bin/avw.mjs demo` | The 20-second demo loop: edit conflict, costly retry loop, circuit breaker |
| `node bin/avw.mjs serve --project examples --demo` | Launch the sample multi-domain demo on `http://127.0.0.1:4319` |
| `node bin/avw.mjs serve --project ../api --project ../web` | Neighbour villages on one server: robots fly to the village whose files they work on |
| `node bin/avw.mjs ensure --project . --port auto` | Start a background server only if one is not already listening |
| `node bin/avw.mjs list` | Inspect all live localhost instances registered in `avw-instances.json` |
| `node bin/avw.mjs prompt --project . --global` | Print copy-paste agent auto-start prompts |
| `node bin/avw.mjs hooks install --project . --guard --read-usage` | Opt-in: hold tool calls for Approve/Block and count transcript token usage (plain `hooks install` also delivers Command Composer notes) |
| `node bin/avw.mjs proxy --project . --budget 5 --max-rpm 60` | Opt-in `127.0.0.1:4320` usage proxy with budgets and a runaway kill switch |
| `blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb` | Rebuild the Prime unit model the 3D village loads (Blender 3.6 to 4.x) |
| `python3 -m unittest discover -s tools/blender/tests` | Pure-Python tests for the Blender model and its web export (no Blender needed) |

---

## 3. Repository Layout Summary

| Path | Role |
| :--- | :--- |
| `bin/avw.mjs` | Unified CLI entry point (`avw` / `ultronsworld`) and the license gate |
| `src/` | Node 22+ HTTP/SSE server, config validator, privacy hook, repo scanner, fleet board, instance registry, model pricing, opt-in usage proxy, Polar.sh license, Command Composer dispatch (`prompt-dispatch.mjs`) and signed steering notes (`steer.mjs`) |
| `public/` | Browser frontend: Realistic 3D Three.js scene (`scene3d.mjs`) with a 360° street-level view (`pano-hud.mjs`), growing village boards (`layout.mjs`), neighbour-village flights (`flight-model.mjs`), Classic 2D fallback (`scene.mjs`), Command Composer (`composer.mjs`), Agents org graph (`agents-view.mjs`), Fleet canvas (`fleet-scene.mjs`) |
| `examples/` | Standalone zero-server `village-preview.html`, day/night SVGs, and sample `agents-village.config.json` |
| `tools/blender/` | Procedural Blender (bpy) build of the Prime unit and its light `.glb` export for the 3D village |
| `test/` | 30 Vitest integration and unit test files |
