# Session Handoff & Continuation (`CONTINUATION.md`)

> Last synced across **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.

---

## 1. Current Repository State
- **GitHub Repository:** `https://github.com/kalpeshattarde/ultronsworld.git` (`branch: main`)
- **NPM Package Name:** `ultronsworld` (`bin`: `avw`, `ultronsworld`, version `0.1.0`)
- **Active Feature Branch:** `claude/gallant-bohr-kysqvk`, holding the 360° view, robot animations and app shell UI/UX overhaul (`be7cc35` plus the UI/UX commit on top). Not merged to `main` yet. Format check clean; 19 test files, 179 tests passing.
- **Latest Clean Code State:**
  - `248c8af` — Sculpted 3D Ultron Prime units, Follow Bot 3/4 portrait & unobstructed angle, instant Night init, scrollable Founder-centered Agents org chart, and updated `examples/village-preview.html` + `examples/agents-village.config.json` (`"growth": "auto"`).
  - `ea0cf40` — Renamed package, CLI prompts, docs, URLs, and server traversal tests to `ultronsworld`; updated GitHub `origin` remote and provisioned clean local clone at `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld`.

---

## 2. Active Local Workspace Note (Windows)
- Both sibling copies exist temporarily on disk until the legacy Antigravity IDE window is switched:
  1. **Target renamed clone (ready & verified):** `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld`
  2. **Legacy locked workspace:** `d:\Kalpesh\akceleratehq-cold-email-engine\agents-virtual-world` (held open on Windows by `agy.exe` `--add-dir` for the current session; cannot be deleted/renamed until the IDE switches workspace to `ultronsworld`).
- After closing the legacy `agents-virtual-world` IDE window, delete the legacy folder and work exclusively from `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld`.

---

## 3. Recommended Next Actions
1. **Switch IDE Workspace:** Reopen `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld` in your editor/terminal and remove the stale `d:\Kalpesh\akceleratehq-cold-email-engine\agents-virtual-world` folder.
2. **Optional npm Publish:** When ready to publish `ultronsworld` so `npx -y ultronsworld` works globally from anywhere:
   ```bash
   npm pack --dry-run
   npm login
   npm publish --access public
   ```
3. **Review & Merge the Feature Branch:** Try it with `node bin/avw.mjs serve --project examples --demo` (open `http://127.0.0.1:4319`, or `?cam=pano` for the 360° view), then open a pull request from `claude/gallant-bohr-kysqvk` into `main`.
4. **Ongoing Maintenance Rules:**
   - Run one AI coding session per branch/working copy to avoid overwriting shared edits (`public/scene3d.mjs`, `public/agents-view.mjs`, `README.md`).
   - Run `npm run format:check` and `npm test` after every change.
