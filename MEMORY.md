# Engineering Memory & Solved Edge Cases (`MEMORY.md`)

Key lessons and fixes recorded across **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.

---

## 1. Windows, PowerShell & Git Quirks
- **PowerShell 5.1 Chaining:** PowerShell 5.1 rejects `&&` and `||`. Always separate statements with `;` and check `$LASTEXITCODE`. Prefer `Select-String` / `Get-ChildItem` because POSIX `rg`/`grep`/`head` may not exist on `PATH`.
- **HTTPS GitHub TLS (`schannel`):** Windows `schannel` can reject GitHub's root cert with `SEC_E_UNTRUSTED_ROOT`. Always pass `-c http.sslBackend=openssl` (`git -c http.sslBackend=openssl push origin main`) rather than disabling SSL verification.
- **Git Identity & Stale Locks:** Set per-command author with `-c user.name="kalpeshattarde" -c user.email="kalpeshattarde2468@gmail.com"` when global git identity is unset. Check `Get-Process -Name "*git*"` before removing any 0-byte `.git\index.lock`.
- **Workspace Directory Locks:** Running `agy.exe` with `--add-dir` holds a Windows file handle on the workspace folder, causing `Rename-Item` to fail (`The process cannot access the file because it is being used by another process.`). Clone into the target folder or close the IDE window first before renaming.
- **Temp Directory Resolution:** Node on Windows maps `"/tmp"` to `C:\tmp`; always use `os.tmpdir()` (`avw-instances.json`, Vitest scratch folders, hook cooldown files).

---

## 2. Three.js WebGL & 3D Camera Lessons (`public/scene3d.mjs`)
- **Offline Vendored Three.js (`/vendor/three/*`):** Browser ESM imports like `from "three"` fail without a bundler unless rewritten. `src/server.mjs` serves `node_modules/three` under `/vendor/three/` and rewrites bare `"three"` imports cleanly in strict offline mode.
- **Follow Bot Obstruction & Initial Frame (`heroThetaForBot` + `clearThetaForBot`):**
  - On initial page load `/state` can briefly arrive before any live bot spawns. Waiting via `state.followPending` and snapping once a bot appears ensures `?cam=follow` locks reliably.
  - Using `heroThetaForBot` (3/4 front portrait `yaw + 0.48`) with `clearThetaForBot` obstacle checking avoids staring through trees or building walls, and routing `zoomBy` / `rotate90` through `state.selectedBot` prevents controls from unlocking Follow mode.
- **Instant Night Mode Init:** Applying `night` immediately when `state.world` has not mounted yet (`if (!state.world) state.night = ...`) avoids a jarring flash from daylight when opening `?theme=night`.
- **Walk Kinematics & Link Heights:** Matching knee/elbow phase signs keeps the gait natural, and raising `linkEnd` to clear the 3D Ultron helmet prevents glowing communication orbs from intersecting heads.

---

## 3. UI, Headless Testing & Preview Rules
- **SSE Keeps `--virtual-time-budget` Open:** Because `GET /stream` keeps an open `EventSource`, headless Chrome `--dump-dom --virtual-time-budget=...` hangs indefinitely. Drive Chrome via `--remote-debugging-port` and Node's built-in `WebSocket`.
- **Narrow Phone Screenshots on Windows:** Chrome clamps `--window-size` around 500 px on Windows; use DevTools `Emulation.setDeviceMetricsOverride` (`width: 375`) instead.
- **Agents Tab Hidden Layout Timing (`public/agents-view.mjs`):** Measuring `wrap.clientWidth` while `#agents-stage` is `hidden` returns `0`. Guard `svg.dataset.centred` with `wrap.clientWidth > 0` so centering runs on the first visible render (and reset `dataset.centred` when toggling multi-village layout).
- **Zero-Server `examples/village-preview.html`:** Do NOT introduce ES module imports (`<script type="module">`) or external `<script src=...>`; `test/preview.test.ts` parses the inline `<script>` body with `new Function()` so double-clicking via `file://` always works.
- **Multi-Agent Concurrency:** Running two coding sessions simultaneously against the same working tree can overwrite uncommitted edits in shared files (`public/scene3d.mjs`, `public/agents-view.mjs`, `README.md`). Use one active agent per working copy or isolate branches.
