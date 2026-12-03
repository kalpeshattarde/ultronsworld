# Instructions for Gemini CLI and Google Antigravity — `ultronsworld`

Read [AGENTS.md](AGENTS.md) first for shared repository rules, then check [CONTINUATION.md](CONTINUATION.md) for current handoff notes and [MEMORY.md](MEMORY.md) for Windows, WebGL, and GitHub push quirks.

@./AGENTS.md

---

## Antigravity & Gemini Session Guidelines

- **Live Provider Telemetry:** When emitting live events to a running village server from Antigravity or Gemini CLI, tag your sessions cleanly:
  ```powershell
  npx -y ultronsworld ensure --project . --port auto
  npx -y ultronsworld emit --project . --provider antigravity --event SessionStart --name "Ultron-Antigravity"
  npx -y ultronsworld emit --project . --provider antigravity --event PreToolUse --tool Edit --path <rel-path>
  npx -y ultronsworld emit --project . --provider antigravity --event Stop
  ```
- **Commit Attribution:** Include `[antigravity]` in commit subjects when working in automated sessions that demonstrate commit-signature watching.
- **UI & WebGL Visual Verification:**
  - Whenever editing `public/scene3d.mjs`, `public/agents-view.mjs`, `public/scene.mjs`, or `examples/village-preview.html`, capture headless Chromium screenshots over Chrome DevTools `--remote-debugging-port` using Node `WebSocket` (avoid `--virtual-time-budget` because `/stream` SSE keeps connections open).
  - Test mobile viewports (`width: 375`) using DevTools `Emulation.setDeviceMetricsOverride`.
- **PowerShell 5.1 & Git on Windows:**
  - Never use `&&` in PowerShell 5.1; separate commands with `;` and check `$LASTEXITCODE`.
  - Use `git -c http.sslBackend=openssl push origin main` (and `fetch` / `ls-remote`) on Windows to avoid `schannel` `SEC_E_UNTRUSTED_ROOT` errors without disabling TLS verification.
  - Check `Get-Process -Name "*git*"` before cleaning up any stale 0-byte `.git\index.lock`.
- **Required Check Before Final Reply:** Always run `npm run format:check` and `npm test` after the final edit.
