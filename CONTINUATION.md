# Session Handoff & Continuation (`CONTINUATION.md`)

> Last synced across **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.
> Last update: 2026-12-05 `[claude-code]`. The repository is now **UltronView**: the `ultronview` npm package, MIT-licensed, for solo developers. The conversion (section 7) is done in the working tree on `main`. It is not committed, pushed or published.

---

## 1. Current Repository State
- **GitHub repository:**
  - `origin` still points at `https://github.com/kalpeshattarde/ultronsworld.git`.
  - The new home is `https://github.com/kalpeshattarde/ultronview`; the `repository`, `homepage` and `bugs` fields in `package.json` already use it.
  - Rename the repository on GitHub (GitHub then redirects the old URL), or create the new one, and then follow the release steps in section 3.
- **Package:**
  - `ultronview@0.1.0`, `"license": "MIT"`, with the MIT `LICENSE` file and no `"private"`.
  - The `ultronview` and `avw` commands both run `bin/avw.mjs`.
  - Not published to npm yet.
- **Tests:**
  - `30` Vitest files, `443` tests: `442` pass, and `1` is skipped on Windows (the POSIX-only "finds a real executable file on PATH").
  - `npm run format:check` is clean.
  - Blender model: 41 Python tests (`python3 -m unittest discover -s tools/blender/tests`). They were not rerun on 2026-12-05: this machine has no Python, and only the text of `tools/blender/README.md` changed.
- **`main`:** the last commit is `0e6b49a` (`avw` starts through npm's links). Before it:
  - `126297c` removed the MIT license (the conversion brings an MIT license back);
  - `b5a1865` and `b82b69d` docs;
  - `92fa2c1` Milestone 2C, `bdea5d9` 2B, `2b70bb7` 2A;
  - `3e81abc` Milestone 1.
- **Uncommitted:** the whole UltronView conversion (section 7): `LICENSE`, `src/export.mjs` and `test/export.test.ts` are new; `src/license.mjs` and `test/license.test.ts` are deleted; and the package, CLI, server, page, offline preview, tests and docs have changed.

---

## 2. Active Local Workspace Note (Windows)
- UltronView is developed in `d:\Kalpesh\ultronsworld`. The folder keeps its old name, and nothing depends on it. **Pull `main` before you edit.** Cloud sessions worked on `claude/gallant-bohr-kysqvk`; their changes reach `main` when that branch is merged.
- Older copies: `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld` (renamed clone) and `d:\Kalpesh\akceleratehq-cold-email-engine\agents-virtual-world` (legacy; delete it once no IDE window holds it open).
- Run one AI coding session per working copy. Otherwise shared files such as `public/scene3d.mjs`, `public/village.mjs` and `README.md` get overwritten.

---

## 3. Open-Source Release (UltronView)

UltronView is free and open source (MIT) for solo developers: watch your own agents build your project in a local 3D village, then share a read-only 3D showcase of it on GitHub Pages, Vercel or Cloudflare Pages.

| Milestone | State | What it delivered |
| :--- | :--- | :--- |
| 1A. Phase 1 UI | Done | Combined panel state, Pause / Resume / Approve / Block / budget cap from rows and the card, burn pill, alert banner, 3D heat rings and a pooled crimson conflict beam, 2D heat ellipses and dashed beams, the Agents conflict kind |
| 1B. License gate | Removed | The Polar.sh gate (`src/license.mjs`) is gone. `activate`, `deactivate` and `status` only print a note that no key is needed |
| 1C. Launch | Done | `quickstart`, `demo` (20-second loop: conflict, costly retry loop, circuit breaker), `serve --open` |
| 2A. Growing villages | Done | 9x9 → 13 → 17 → 21 boards with fixed building tiles, ring landmarks, avenues and terrain in 3D, 2D and the 360° view |
| 2B. Cross-village flights | Done | The hook and `ultronview emit` send a neighbour's hashed key and relative path; robots fly over, work and fly home |
| 2C. Command Composer | Done | Side-panel composer, `POST /control/prompt` (runs and scoped runs without a shell, prompt on stdin, `AVW_SESSION`), signed steering notes |
| 3A. npm package (Track 1) | Done, uncommitted | The `ultronview` package (MIT), the `npx ultronview` commands, the `~/.ultronview` settings folder, `ultronview export`, checklist task counts |
| 3B. Page and docs (Track 2) | Done, uncommitted | Relative URLs, the read-only showcase mode, UltronView wording in the page and the offline preview, the docs |

**Release steps.** These are for the owner to run; an agent does not run them. Run them in PowerShell from `d:\Kalpesh\ultronsworld`, after you create the `kalpeshattarde/ultronview` repository on GitHub or rename this one to it:

```powershell
git remote set-url origin https://github.com/kalpeshattarde/ultronview.git
git add -A; if ($LASTEXITCODE -eq 0) { git commit -m "feat: UltronView, open source on npm, with a static 3D showcase export" }
git -c http.sslBackend=openssl push origin main
npm view ultronview
npm login; if ($LASTEXITCODE -eq 0) { npm publish --access public }
```

- If `npm view ultronview` answers `E404`, the name is still free.
- After publishing, run `npx ultronview@latest demo` in an empty folder.

---

## 4. Notes for Whoever Resumes
- **Counting spend:** count an agent's spend with either `ultronview proxy` or `hooks install --read-usage`, not both, or it is counted twice. `ultronview quickstart` handles this: hooks skip transcript usage when Claude Code already goes through the local proxy.
- **The proxy:** it never rewrites request bodies. OpenAI streaming chat calls only report usage when the client sends `stream_options: { include_usage: true }`.
- **Vitest on Windows:** run it from PowerShell. Under Git Bash the `D:` vs `d:` path casing loads Vitest twice, and every suite fails.
- **Flaky timing test:** `test/hook.test.ts` "exits 0 quickly" has a 2s budget and can fail on a cold first run with many parallel workers; rerun it before assuming a regression.
- **Command Composer:**
  - The prompt goes to the CLI on stdin (`claude -p`, `codex exec -`), not as `claude -p <prompt>`. That way a prompt starting with `-` cannot be read as an option, it stays out of process lists, and long prompts avoid Windows command-length limits.
  - CLI output is discarded; the village shows a run through its robot (and the project's hooks). Runs outlive a server shutdown, though a Ctrl+C in the server's terminal reaches them too.
  - The run limit counts runs still starting (`starting` in `src/server.mjs`), and the steering key is loaded before the note queue is read, so simultaneous commands cannot pass the caps. Keep that order if you add awaits.
  - A robot's active file is kept in `state.tracking.files`, which `publicState()` strips. The public state must never carry full paths (the guardrail tests check it). Note counts are added to the public state from the server's queue (`publicVillage`), never the text.
  - The composer's target logic is pure (`nextComposerPick`, `composerView` in `public/composer-model.mjs`): a picked robot that leaves stays the target, marked gone, until you pick again.
- **`ultronview emit`:** without `--session` it uses one session per provider and project (or `AVW_SESSION` inside a village-started run).
- **Entry points:** `ultronview` / `avw`, the hook and `ultronview msg` use `isEntryPoint` (`src/entry.mjs`) to tell whether Node started them. It resolves links: npm's global command is a link on macOS and Linux, and comparing the raw paths made the CLI exit without doing anything. Use it in any new entry point.
- **Burn pill:** it adds up spend across demo loops, so a long demo shows a growing total.
- **Headless checks:**
  - They use SwiftShader WebGL, which makes animation look slow; judge timing in a real browser.
  - A live page keeps the `./stream` connection open, so headless Chrome's `--virtual-time-budget` never finishes on it. Use `--timeout` instead (about 30 s for the 3D scene).
  - An exported showcase opens no stream.
- **Showcase page:**
  - `isShowcase()` reads `STATIC_SNAPSHOT` from the contract module before the page connects.
  - `stateNow()` in `public/village.mjs` reads the state's times ("last activity", link ages) as of the snapshot's `updatedAt`, so an old export still reads "just now". Animation clocks keep `Date.now()`.
  - Every URL the page asks for must stay relative. `test/export.test.ts` fails on a quoted `"/..."` URL in `public/` and crawls the whole exported page under `/demo-repo/`.
- **The exporter:** it finds the three.js modules the page needs only from static `import ... from "./vendor/three/<path>"` lines or a literal `import("...")`. It does not follow a computed specifier.
- **npx and hooks:** `hooks install` run from `npx ultronview` writes hook commands that point into npx's cache, which npm may clear. The CLI warns about it; `npm install -g ultronview` gives lasting hooks.
- **Offline preview:** `examples/village-preview.html` does not show grid growth, flights or the Command Composer yet.

---

## 5. Out of Scope: Earlier Plans

Before the paid-product spec, the plan was an AI Agent Control Plane, a 120-person team village and an online repo tracker, in four phases. Phase 1 became Milestone 1, and Milestone 2A replaced Phase 2's grid growth.

UltronView is for one developer on their own machine (`AGENTS.md` rule 7). So these are **out of scope**: team hubs (`avw hub`, workspaces, viewer auth, API-key ingest), logins, remote telemetry relays, GitHub webhooks, and crowds of developers.

Scale ideas that still fit a solo developer, not scheduled:
- configurable `MAX_FEATURES` (8, `src/project-profile.mjs`) and `MAX_VILLAGERS` (30, `src/event-model.mjs`);
- level of detail with `InstancedMesh` for many robots;
- at most about 15 labels in `updateLabels()`;
- SSE delta streaming (today `/stream` sends the whole state at most every 250 ms).

---

## 6. Other Next Actions
1. **Release:** the steps in section 3.
2. **Prime unit Blender model (`tools/blender/`):**
   - Parts 1-4 and three PBR materials are done; the unit stands 2.31 m in the A-pose. It is an original android design; keep it that way.
   - The 3D village loads `public/models/prime_unit.glb` (about 56k triangles, 1 MB) in `buildPrime`. `buildUltron` is the fallback, and `?bot=classic` forces it.
   - After changing the model, rebuild and commit the web file: `blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb`. `test/prime-model.test.ts` checks its rig, names, budget and height.
   - At the next rebuild, change `generator="Agent Village prime_unit webexport"` in `tools/blender/prime_unit/webexport.py` to `"UltronView prime_unit webexport"`. The committed `.glb` still carries the old name in its `asset.generator` metadata, which nothing shows. It was left alone so the model was not rebuilt.
   - Ideas: a jaw node for talking, a lower-detail model for crowds.
3. **Task source in the UI:** `scanRepo` reports `taskSource` (`table` or `checklist`, and the file), but the side panel does not show it yet.
4. **Offline preview:** port grid growth, flights and a mock Command Composer to `examples/village-preview.html` (standalone, inline script only).
5. **Clean up the legacy folder:** close any IDE window on `agents-virtual-world`, then delete it.
6. **Ongoing rules:** run `npm run format`, `npm run format:check` and `npm test` after every change, and follow `AGENTS.md`.

---

<!-- BEGIN TRACK 1 HANDOFF (UltronView open-source conversion) -->
## 7. UltronView Conversion (2026-12-05 `[claude-code]`)

Both tracks are done in the working tree on `main`.
- **Track 1:** the package, CLI, server, exporter and tests.
- **Track 2:** the page, the offline preview and the docs. `[claude-code]` took it over at the owner's request.

Nothing is committed, pushed or published, and `git remote` is unchanged.

### State
- **Package:**
  - `ultronview@0.1.0`, `"license": "MIT"`, no `"private"`, MIT `LICENSE` (Copyright (c) 2026 kalpeshattarde).
  - The bins `ultronview` and `avw` both run `bin/avw.mjs`.
  - `files` packs `bin/`, `src/`, `public/`, `examples/{README.md,TASKS.md,agents-village.config.json}`, `LICENSE`, `README.md` and `PROMPTS.md`. README images, SVGs and `village-preview.html` stay out.
- **`npm pack --dry-run`:** 52 files, 906.6 kB packed, 2.0 MB unpacked.
- **Tests:**
  - 30 Vitest files, 443 tests: 442 pass, plus 1 skipped on Windows.
  - `test/license.test.ts` was removed: its quickstart tests moved to `test/cli-serve.test.ts`, and `proxyCountsUsage` moved to `test/hook-guard.test.ts`.
  - `test/export.test.ts` was added.
  - `npm run format:check` is clean.
- **Checked by hand:**
  - The packed tarball, installed offline into a temp app, runs through npm's `ultronview.cmd` and `avw.cmd` shims, and through `npx --package=<tgz> ultronview` (whose hints then say `npx ultronview`).
  - In headless Chrome:
    - **Exported demo,** served under `/demo-repo/` as GitHub Pages serves a project site: every file loads (no 404s). The page shows the "Demo snapshot" pill, the read-only note and "seen just now", with no Command Composer and no agent controls.
    - **Live server:** still shows "Live demo", the composer and the controls, and renders the 3D village with the relative URLs.

### What changed: package, CLI and server (Track 1)
- **No license gate:**
  - `src/license.mjs` is deleted.
  - `activate`, `deactivate` and `status` now print a note and exit 0.
  - `AVW_PRO` is gone, from `vitest.config.mts` too.
- **Config folder:**
  - `~/.ultronview`, or `ULTRONVIEW_DIR`, or the legacy `AVW_LICENSE_DIR`. See `configDir`, `steerKeyFile` and `loadSteerKey` in `src/steer.mjs`.
  - An existing `~/.agent-village/steer.key` is still read when no folder is named.
- **Port:**
  - The order is `ULTRONVIEW_PORT`, then `AVW_PORT`, then `RF_VILLAGE_PORT` (`portFromEnv` in `src/instances.mjs`).
  - Command Composer runs get both `ULTRONVIEW_PORT` and `AVW_PORT`.
- **CLI:**
  - Bare `ultronview` runs `serve --project . --port auto --open`; `--no-open` keeps the browser closed (`defaultServeArgs`).
  - New: `--version`, `-v` and `version`, plus `export`.
  - Hints say `npx ultronview` when it runs from npx's cache.
  - `prompt --global` now prints `ultronview` and `--npx` prints `npx ultronview` (both used to print `avw`).
  - `hooks install` and `quickstart` warn when the hook file sits in npx's cache (`inNpxCache`, `src/install-hooks.mjs`).
  - `LEGACY_MARKERS` gains `ultronview/src/hook.mjs`.
- **Wording:** user-facing strings in `bin/` and `src/` say UltronView. Steering notes start "Note from the user, sent from UltronView:".
- **Tasks:**
  - When the task table holds no tasks, `scanRepo` counts Markdown checklists (`- [x]` done, `- [ ]` to do, `[/]` or `[~]` in progress) from the tasks file, then `TASKS.md`, `TODO.md`, `README.md`.
  - It reports `taskSource: { kind: "table" | "checklist", file } | null`.
- **three.js:**
  - Bare `"three"` imports in `examples/jsm/**` are rewritten to relative URLs such as `../../../build/three.module.js` (`threeImportFor` and `rewriteThreeImports` in `src/server.mjs`).
  - The live server and exports serve the same bytes.
- **Contract:** `contract.mjs` now has `export const STATIC_SNAPSHOT = <bool>;`. It is `false` from the live server and `true` in an export.
- **Snapshot:** `createVillageServer(...).snapshot()` returns `{ state, contract }` without binding a port. With `demo`, it plays the demo's first 5.2 s and two board messages.
- **Export:** `ultronview export [--project <path> ...] [--projects <p1,p2>] [--out <dir>] [--demo]` (`src/export.mjs`; defaults `--project .`, `--out dist`). It writes:
  - The page: every `.html .css .mjs .js .svg .png .glb` file in `public/`. Other types, such as `.jpg`, `.webp` or `.json`, are not copied.
  - Only the three.js modules the page imports, walked through their imports, under `vendor/three/`, plus three's `LICENSE`.
  - `contract.mjs`, `state.json`, `.nojekyll`, and an `.ultronview-export` marker.
- **Export refusals:** it refuses a drive root, your home folder or anything above it, a project folder or anything above one, UltronView's own folders, a file, and a non-empty folder without the marker.
- **Export privacy:**
  - Project keys become `exportKey(villageId)`.
  - Strings that look like secrets or name a local folder become `"[hidden]"`.
  - A local path in the contract or in an object key stops the export.

### What changed: page, preview and docs (Track 2)
- **Relative URLs:**
  - `public/village.mjs` asks for `./contract.mjs` (then `../src/contract.mjs`), `./state`, `./stream`, `./control/session` and `./control/prompt`.
  - `public/scene3d.mjs` imports `./vendor/three/...`, and `PRIME_MODEL_URL` in `public/prime-model.mjs` is `./models/prime_unit.glb`.
- **Showcase mode (`public/village.mjs`, `public/render-model.mjs`, `public/village.css`):**
  - When `STATIC_SNAPSHOT` is true, the page fetches `./state.json` once (`loadShowcase`). It never opens `./state`, `./stream` or `./control/*`.
  - It shows the "Snapshot" or "Demo snapshot" pill and the read-only note (`showcaseNote`), and reads state times as of the snapshot (`stateNow`).
  - It hides the Command Composer, the reconnect button and the auto-start help.
- **Wording:**
  - The page title and heading say UltronView, with the subtitle "Your AI coding agents at work, in a 3D village."
  - The copy-paste commands say `npx ultronview ...`, and `public/boot.js` explains that the page needs a web server.
  - `examples/village-preview.html` says UltronView everywhere it said Agent Village (`test/preview.test.ts` checks it).
- **Tests:**
  - `test/export.test.ts` serves an export under `/demo-repo/` and fetches everything the page loads: `index.html`, `state.json`, the contract, the robot model, and every module import.
  - It also rejects root-absolute URLs in `public/`.
  - `test/render-model.test.ts` covers the showcase labels and note.
- **Docs:**
  - **`README.md`** is rewritten: the three `npx ultronview` commands, the showcase with a GitHub Pages workflow, and Vercel and Cloudflare Pages.
  - **Rewritten for UltronView, the MIT license and the new commands:** `AGENTS.md`, `CONTEXT.md`, `PROJECT-STRUCTURE.md`, `CHANGES.md`, this file, and the other guides.
- **Left as is:** the `generator` metadata in `public/models/prime_unit.glb` (section 6, item 2).
<!-- END TRACK 1 HANDOFF -->
