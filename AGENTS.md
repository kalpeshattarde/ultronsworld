# Rules for AI Agents and Contributors — `ultronview` (UltronView)

> **Starting a session?** Read these first:
> - [CONTINUATION.md](CONTINUATION.md): current repository status and active workspace notes.
> - [CONTEXT.md](CONTEXT.md): architecture and endpoints.
> - [MEMORY.md](MEMORY.md): solved platform edge cases.
> - [PROJECT-STRUCTURE.md](PROJECT-STRUCTURE.md): the file map.

---

## 1. Ground Rules

1. **Verify Before Declaring Done:**
   - After every milestone, run `npm run format`, `npm run format:check` and `npm test` (from PowerShell on Windows) until all pass: 30 Vitest files, 443 tests.
   - Always run `npm run format:check` and `npm test` before committing or reporting completion.
   - When you touch `tools/blender/`, also run `python3 -m unittest discover -s tools/blender/tests`.
2. **Localhost & Security Boundaries (`src/server.mjs`, `src/hook.mjs`, `src/proxy.mjs`, `src/board.mjs`, `src/prompt-dispatch.mjs`, `src/steer.mjs`, `src/export.mjs`):**
   - **Server guards:** preserve:
     - `127.0.0.1`-only binding;
     - the `421`/`413`/`415` guards;
     - CSP `default-src 'self'`, `no-store` and `nosniff`;
     - the strict zero-code/zero-prompt/zero-secret guarantees on `src/server.mjs`, `src/hook.mjs` and `src/proxy.mjs`.

     Control POSTs (`/control/session`, `/control/prompt`) and the usage proxy also reject non-local `Origin` headers (`403`).
   - **Never log or accept** secrets (`SECRET_PATTERNS` in `src/board.mjs`), file contents, full shell commands or prompts. Only sanitised metadata is emitted:
     - `event`, `session` hash, `provider` and `tool`;
     - relative `path`, and bash `program`/`category`;
     - a neighbour's `target` key and relative path;
     - numeric `usage` with a model name.
   - **Opt-in only:** guard hooks (`--guard`), transcript usage (`--read-usage`) and the usage proxy (`ultronview proxy`). The proxy reads only response `usage`/`model`; it never stores or forwards prompt/completion text, headers or API keys to the village.
   - **`POST /control/prompt`** (Command Composer):
     - Keep the Origin check, the JSON body cap and strict field checks (`sanitizePromptRequest`).
     - A target folder must resolve (`realpath`) to exactly a registered village root; never fall back to another village.
     - Start agents only with `child_process.spawn`, an explicit argument array and `shell: false` (never `shell: true`, `exec` or string concatenation).
     - Pass the prompt on stdin, never in argv, and attach `AVW_SESSION`.
     - Keep the run and note caps.
     - A command or note text is never logged, stored in the state or sent to viewers.
   - **Steering notes:**
     - They stay in server memory, signed with HMAC-SHA256 (`src/steer.mjs`).
     - The key lives in `~/.ultronview/steer.key`, mode `0600` (`ULTRONVIEW_DIR`, or the older `AVW_LICENSE_DIR`, names another folder). An existing `~/.agent-village/steer.key` is still read.
     - The hook prints a note only after verifying its signature against its own nonce.
     - A robot's active file stays in the private `state.tracking.files`, which `publicState()` strips.
   - **`ultronview export`** (`src/export.mjs`) publishes only the public state, from `snapshot()`:
     - Project keys are replaced (`exportKey`), and strings that look like secrets or name a local path become `"[hidden]"`.
     - A local path in the config module or an object key stops the export.
     - Never widen what it copies: page files from `public/`, and only the three.js modules the page imports.
     - Keep its `--out` refusals: drive roots, home, project folders and the folders above them, the tool's own files, and non-empty folders without the `.ultronview-export` marker.
3. **DOM & CSS Safety (`public/`):**
   - Build all browser DOM nodes with `document.createElement` / `createElementNS` and `textContent` only (strictly zero `innerHTML`). Static forms such as the Command Composer live in `public/index.html`; scripts only set `textContent`, values and attributes.
   - Use `hsl()` CSS variables and no external CDNs (`public/village.css`, `examples/village-preview.html`).
   - **Relative URLs only:**
     - Every URL the page asks for is relative: `./state`, `./stream`, `./control/*`, `./contract.mjs`, `./vendor/three/...` and `./models/...`. Exports then work under a sub-path such as `https://<user>.github.io/<repo>/`.
     - Import three.js with static `import ... from "./vendor/three/<path>"` lines (or a literal `import("...")`), so the exporter finds them.
     - `test/export.test.ts` checks both.
   - **Showcase mode:** when `contract.mjs` says `STATIC_SNAPSHOT`, the page reads `./state.json` once and stays read-only. It never opens the stream or sends a control, and hides the Command Composer.
4. **Pure Model / Renderer Separation:**
   - Keep pure model, state and layout logic DOM-free so Node-only Vitest suites test them directly:
     - `src/`: `event-model.mjs`, `pricing.mjs`, `board.mjs`, `project-profile.mjs`.
     - `public/`: `render-model.mjs`, `layout.mjs`, `scene3d-model.mjs`, `pano-model.mjs`, `agents-model.mjs`, `fleet-model.mjs`, `flight-model.mjs`, `composer-model.mjs`, `project-theme.mjs`, `prime-model.mjs`.
5. **Standalone Preview Integrity (`examples/village-preview.html`):**
   - Must work directly from `file://` without a local server. `test/preview.test.ts` rejects `<script type="module">` and `<script src=...>`, and compiles the inline script via `new Function()`.
6. **Robot Visuals & Backwards Compatibility:**
   - **Preserve:**
     - the sculpted `buildUltron` geometry in `public/scene3d.mjs`;
     - the preview's `file://` standalone integrity;
     - Windows/PowerShell 5.1 compatibility (`os.tmpdir()`, `os.homedir()`, no hardcoded `"/tmp"`).

     The preview's 2D robot is `drawUltronRobot`.
   - **Prime unit:**
     - The 3D village's bots are the Blender-built Prime unit, an original design (`buildPrime` in `public/scene3d.mjs`, loading `public/models/prime_unit.glb`).
     - `buildUltron` stays as the fallback (`?bot=classic`, or when the model is missing or fails to load).
     - Rebuild the model only with `tools/blender/build_prime_unit.py --web-glb`, and keep its `J_<joint>` / `M_<joint>_<kind>` names, which `test/prime-model.test.ts` checks.
   - **Keep:**
     - the `ultronview` binary and the short `avw` alias;
     - the `agents-village.config.json` config filename;
     - the `UltronView` product name;
     - the `AVW_*` environment variables (with `ULTRONVIEW_PORT` / `ULTRONVIEW_DIR` taking precedence);
     - the historical `LEGACY_MARKERS` in `src/install-hooks.mjs`.
   - Avoid all Marvel/comic-book references in UI strings, CLI output and docs. Existing code identifiers (`buildUltron`, `drawUltronRobot`) and the repository and package name stay as they are.
7. **Open Source, Solo Developer Scope:**
   - **License:** UltronView is MIT-licensed (`LICENSE`, `"license": "MIT"`) and published to npm as `ultronview`, so `package.json` has no `"private"`.
   - **No gate:** there is no license gate. `activate`, `deactivate` and `status` only print a note that no key is needed.
   - **Scope:** UltronView is for solo developers on their own machine. Do not add team hubs, auth or logins, remote telemetry relays, GitHub webhooks, crowds of developers, or new IDE hook integrations (Claude Code hooks, `emit` and the git scan cover it).
   - **Packed files:** `package.json` `files` decides what npm ships. Keep README images, the SVGs and `village-preview.html` out of the tarball.
8. **Windows & PowerShell 5.1 Compatibility:**
   - Use `;` and `$LASTEXITCODE` checks instead of `&&` in Windows PowerShell 5.1.
   - Always use `os.tmpdir()` and `os.homedir()` (never a literal `"/tmp"` or home path) in Node scripts and tests.
   - Find agent CLIs without a shell: `.exe` runs directly and an npm `.cmd` shim runs as `node <script>` (`resolveCli` in `src/prompt-dispatch.mjs`).
   - Entry points use `isEntryPoint` (`src/entry.mjs`), so they also start through npm's links and `.cmd` shims and through npx.
   - Use `git -c http.sslBackend=openssl ...` for HTTPS GitHub pushes/fetches when Windows `schannel` rejects certificates.

---

## 2. Core Commands

| Command | Purpose |
| :--- | :--- |
| `npm test` | Run all 30 Vitest suites (443 tests across Node and CLI end-to-end) |
| `npm run format` | Format JS, MJS, TS, CSS, HTML, and JSON files with Prettier |
| `npm run format:check` | Verify Prettier code formatting across matched files |
| `npm run demo` | Serve the current repo in demo mode (`node bin/avw.mjs serve --demo`) |
| `node bin/avw.mjs` | Watch the current folder (`serve --project . --port auto --open`) |
| `node bin/avw.mjs demo` | The 20-second demo loop: edit conflict, costly retry loop, circuit breaker |
| `node bin/avw.mjs export --project examples --demo --out <dir>` | Static 3D showcase: page, the three.js it needs, `contract.mjs` (`STATIC_SNAPSHOT`) and a sanitised `state.json` |
| `node bin/avw.mjs quickstart --dir ../my-app` | Config, guard + usage hooks, village, usage proxy and browser in one step |
| `node bin/avw.mjs serve --project examples --demo` | Launch the sample multi-domain demo on `http://127.0.0.1:4319` |
| `node bin/avw.mjs serve --project ../api --project ../web` | Neighbour villages on one server: robots fly to the village whose files they work on |
| `node bin/avw.mjs ensure --project . --port auto` | Start a background server only if one is not already listening |
| `node bin/avw.mjs list` | Inspect all live localhost instances registered in `avw-instances.json` |
| `node bin/avw.mjs prompt --project . --npx` | Print copy-paste agent auto-start prompts (`--global` for an installed `ultronview`) |
| `node bin/avw.mjs hooks install --project . --guard --read-usage` | Opt-in: hold tool calls for Approve/Block and count transcript token usage (plain `hooks install` also delivers Command Composer notes) |
| `node bin/avw.mjs proxy --project . --budget 5 --max-rpm 60` | Opt-in `127.0.0.1:4320` usage proxy with budgets and a runaway kill switch |
| `npm pack --dry-run` | Check the npm tarball (`ultronview`, MIT `LICENSE`, about 52 files) |
| `blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb` | Rebuild the Prime unit model the 3D village loads (Blender 3.6 to 4.x) |
| `python3 -m unittest discover -s tools/blender/tests` | Pure-Python tests for the Blender model and its web export (no Blender needed) |

---

## 3. Repository Layout Summary

| Path | Role |
| :--- | :--- |
| `bin/avw.mjs` | Unified CLI entry point (`ultronview`, and the short `avw`) |
| `src/` | Node 22+ HTTP/SSE server, config validator, privacy hook, repo scanner (task tables and Markdown checklists), fleet board, instance registry, model pricing, opt-in usage proxy, Command Composer dispatch (`prompt-dispatch.mjs`), signed steering notes and the config folder (`steer.mjs`), and the static showcase exporter (`export.mjs`) |
| `public/` | Browser frontend: Realistic 3D Three.js scene (`scene3d.mjs`) with a 360° street-level view (`pano-hud.mjs`), growing village boards (`layout.mjs`), neighbour-village flights (`flight-model.mjs`), Classic 2D fallback (`scene.mjs`), Command Composer (`composer.mjs`), Agents org graph (`agents-view.mjs`), Fleet canvas (`fleet-scene.mjs`); the same files make an exported showcase |
| `examples/` | Standalone zero-server `village-preview.html`, day/night SVGs, and sample `agents-village.config.json` |
| `tools/blender/` | Procedural Blender (bpy) build of the Prime unit and its light `.glb` export for the 3D village |
| `test/` | 30 Vitest integration and unit test files |
