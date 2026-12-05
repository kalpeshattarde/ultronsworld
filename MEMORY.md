# Engineering Memory & Solved Edge Cases (`MEMORY.md`)

Key lessons and fixes recorded across **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.

---

## 1. Windows, PowerShell & Git Quirks
- **PowerShell 5.1 Chaining:** PowerShell 5.1 rejects `&&` and `||`. Always separate statements with `;` and check `$LASTEXITCODE`. Prefer `Select-String` / `Get-ChildItem` because POSIX `rg`/`grep`/`head` may not exist on `PATH`.
- **HTTPS GitHub TLS (`schannel`):** Windows `schannel` can reject GitHub's root cert with `SEC_E_UNTRUSTED_ROOT`. Always pass `-c http.sslBackend=openssl` (`git -c http.sslBackend=openssl push origin main`) rather than disabling SSL verification.
- **Git Identity & Stale Locks:** Set per-command author with `-c user.name="kalpeshattarde" -c user.email="kalpeshattarde2468@gmail.com"` when global git identity is unset. Check `Get-Process -Name "*git*"` before removing any 0-byte `.git\index.lock`.
- **Workspace Directory Locks:** Running `agy.exe` with `--add-dir` holds a Windows file handle on the workspace folder, causing `Rename-Item` to fail (`The process cannot access the file because it is being used by another process.`). Clone into the target folder or close the IDE window first before renaming.
- **Temp Directory Resolution:** Node on Windows maps `"/tmp"` to `C:\tmp`; always use `os.tmpdir()` (`avw-instances.json`, Vitest scratch folders, hook cooldown files).
- **Vitest under Git Bash:** Git Bash can hand Vitest `D:/...` and `d:/...` for the same folder, so it loads twice and every suite fails with `Cannot read properties of undefined (reading 'config')`. Run `npm test` / `npx vitest run` from PowerShell.
- **npx Cache and Hooks:** `npx ultronview hooks install` would write hook commands pointing into npx's cache (`.../_npx/<hash>/node_modules/...`), which npm may clear. `inNpxCache` makes the CLI warn; recommend `npm install -g ultronview` for lasting hooks.
- **Timing Assertions Under Load:** `test/hook.test.ts` gives the hook process 2s with the server down. A cold first run with 23 parallel workers can exceed that, so rerun before treating it as a regression (the hook itself takes about 175 ms).

---

## 2. Three.js WebGL & 3D Camera Lessons (`public/scene3d.mjs`)
- **Offline Vendored Three.js (`/vendor/three/*`):** Browser ESM imports like `from "three"` fail without a bundler unless rewritten. `src/server.mjs` serves `node_modules/three` under `/vendor/three/` and rewrites bare `"three"` imports to URLs relative to the importing module (`threeImportFor`, `rewriteThreeImports`), never `/vendor/...`, so the live server and a static export serve the same bytes.
- **Follow Bot Obstruction & Initial Frame (`heroThetaForBot` + `clearThetaForBot`):**
  - On initial page load `/state` can briefly arrive before any live bot spawns. Waiting via `state.followPending` and snapping once a bot appears ensures `?cam=follow` locks reliably.
  - Using `heroThetaForBot` (3/4 front portrait `yaw + 0.48`) with `clearThetaForBot` obstacle checking avoids staring through trees or building walls, and routing `zoomBy` / `rotate90` through `state.selectedBot` prevents controls from unlocking Follow mode.
- **Instant Night Mode Init:** Applying `night` immediately when `state.world` has not mounted yet (`if (!state.world) state.night = ...`) avoids a jarring flash from daylight when opening `?theme=night`.
- **Walk Kinematics & Link Heights:** Matching knee/elbow phase signs keeps the gait natural, and raising `linkEnd` to clear the 3D robot helmet prevents glowing communication orbs from intersecting heads.

---

## 3. UI, Headless Testing & Preview Rules
- **SSE Keeps `--virtual-time-budget` Open:** Because `GET /stream` keeps an open `EventSource`, headless Chrome `--dump-dom --virtual-time-budget=...` hangs indefinitely. Drive Chrome via `--remote-debugging-port` and Node's built-in `WebSocket`.
- **Narrow Phone Screenshots on Windows:** Chrome clamps `--window-size` around 500 px on Windows; use DevTools `Emulation.setDeviceMetricsOverride` (`width: 375`) instead.
- **Agents Tab Hidden Layout Timing (`public/agents-view.mjs`):** Measuring the wrapper while `#agents-stage` is `hidden` returns `0`. `layoutOrg` then skips row wrapping and `chartScale` falls back to `1`. The `ResizeObserver` on `.agents-scroll` calls `renderAgentsView()` once the tab is visible, which re-lays out and re-centres on the founder. Row choice uses the wrapper's border box (`getBoundingClientRect`), so scrollbars appearing do not flip the layout back and forth.
- **Headless Canvas Screenshots:** With `--use-angle=swiftshader`, a GPU-backed 2D canvas (Fleet map) can read back empty and screenshot blank on first paint even though it drew. Default (software) headless shows it fine. The app also requests a frame on `contextrestored`, so a real GPU reset repaints.
- **Rows Rebuilt Under the Cursor:** Replacing list rows on every SSE update detaches the element between mouse-down and click, so clicks get lost (Playwright reports "element was detached"). The Builders list keeps one `<li>` per key and only reorders.
- **CSP `default-src 'self'`:** Blocks inline `style="..."` attributes in HTML. Set sizes from JS through CSSOM (`el.style.width = ...`), which CSP allows.
- **Zero-Server `examples/village-preview.html`:** Do NOT introduce ES module imports (`<script type="module">`) or external `<script src=...>`; `test/preview.test.ts` parses the inline `<script>` body with `new Function()` so double-clicking via `file://` always works.
- **Multi-Agent Concurrency:** Running two coding sessions simultaneously against the same working tree can overwrite uncommitted edits in shared files (`public/scene3d.mjs`, `public/agents-view.mjs`, `README.md`). Use one active agent per working copy or isolate branches.
- **Map Overlays Follow the Stage, Not the Viewport:** On desktop the side panel takes `clamp(300px, 26vw, 380px)`, so up to about 1180px the map is phone-narrow (624px wide at 960). The camera bar and the village switcher need about 820px side by side, so the phone arrangement (switcher and 360° card under the camera bar, zoom and compass at the bottom right) applies up to 1179px. The header's status column is `minmax(max-content, 1fr)`, so it never wraps; the brand title ellipsises instead.
- **Relative URLs for Sub-Path Hosting:** GitHub Pages serves a project site under `/<repo>/`, where a root-absolute URL such as `/state.json` or `/vendor/three/...` points at the wrong place. Every URL the page asks for is relative (`./state`, `./contract.mjs`, `./models/prime_unit.glb`); `test/export.test.ts` fails on a quoted `"/..."` URL in `public/` and crawls an export served under `/demo-repo/`.
- **Showcase Clock:** a static showcase's `state.json` is frozen at export time, so "last activity" read against `Date.now()` would say "3 weeks ago" forever. `stateNow()` in `public/village.mjs` reads state times as of the snapshot's `updatedAt`; animation clocks keep `Date.now()`.
- **Exporter Import Scan:** `src/export.mjs` finds the three.js modules to copy from static `import ... from "./vendor/three/..."` lines and literal `import("...")` calls only. A computed specifier is not followed, so its module would be missing from an export.
- **Bot Keys:** 3D and 2D robots are keyed `${villageId}:${villagerId}`, and villager ids already contain `:` (`lead:S`, `agent:<provider>:S`, `sub:S:<agent>`). Checking `key.includes(":")` cannot tell a raw id from a full key; match against the known keys instead.

- **Prime Unit Model (`public/models/prime_unit.glb`):**
  - `disposeTree` frees only `userData.owned` geometry and materials, so cloned Prime units share the model's geometry safely. The scene's `dispose()` frees the template once (`disposeModel`).
  - `KHR_mesh_quantization` positions are normalized int16 with one uniform scale per mesh node, so normals need no correction. Accessor `min`/`max` stay in raw integer units, because the spec says `normalized` does not change them, and three.js rescales them itself.
  - New robots wait (up to `MODEL_WAIT_MS`) for the model rather than beaming in as procedural robots and swapping. If the model lands later, the existing robots are rebuilt and beam in again.

---

## 4. Agent Control Plane Lessons (Phase 1)
- **Claude Code Hook Semantics:**
  - A `PreToolUse` hook that exits `2` blocks the tool call, and its stderr is shown to the agent.
  - Hook `timeout` is in **seconds**. A guard hook must be `async: false`, and it answers 3s before its own timeout so the verdict always lands.
  - Default installs stay `async: true` with a 5s timeout, so a missing village never slows the agent.
- **Abandoned Approvals:** a guarded hook sends `waitMs`, so the server drops its pending call when the hook has stopped waiting. A hold is kept while calls are still pending, so a waiting robot never loses its gate.
- **Anthropic Usage:**
  - `message_start.message.usage` carries input and cache counts.
  - The `message_delta.usage` counts are **cumulative**, so merge them with `max`, never `+`.
  - In transcripts one assistant message spans several lines with the same `message.id`, so count only the growth per id.
- **OpenAI Usage:**
  - Chat: `prompt_tokens` includes `prompt_tokens_details.cached_tokens`, so subtract the cached part before pricing.
  - Responses API: usage arrives on `response.completed`.
  - Streaming chat reports usage only when the client sets `stream_options.include_usage`. The proxy never rewrites requests, so such streams pass through uncounted.
- **Proxy Reading:** the proxy asks upstream for `accept-encoding: identity` so usage can be read without decompressing. It stops parsing SSE text deltas once the model is known, and only parses events that contain `"usage"`.
- **Budget 429s:** stop responses send `x-should-retry: false` and the provider's own error shape, so SDKs stop instead of retrying in a loop.

---

## 5. Blender Model Lessons (`tools/blender/`)
- **Fan Caps vs Solidify:** A fan cap wound against its grid (`mk.fan_cap(..., reverse=True)` on the pauldron pole) leaves the mesh with mixed normals, and Solidify then pushes the cap out into a huge flat disc. Wind caps like their grid. When a render shows stray plates, list the largest evaluated objects to find them.
- **Place First, Rotate Last:** `mk.place` and `world_location` add up parent locations and ignore rotation. Rotate joints (the A-pose) only after every part is placed (`skeleton.apply_a_pose`). The web export puts the joints back at rest (`webexport.rest_pose`).
- **Decimate Before Solidify:** Collapse-decimating after Solidify can fuse a thin plate's two faces. The export inserts Decimate before Solidify, so the surface thins first and then gets its thickness. Solidify rims make the first triangle estimate run about 7% over, so the export measures and retries.
- **Normals Across Versions:** `mesh.calc_normals_split()` exists up to Blender 4.0; from 4.1 corner normals are always current. `MeshLoopTriangle.split_normals` works in both.
- **Headless Blender:** Debian's Blender uses the system Python, so the glTF exporter needs `python3-numpy`. Our own `glb.py` writer needs nothing beyond the standard library.
