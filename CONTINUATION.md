# Session Handoff & Continuation (`CONTINUATION.md`)

> Last synced across **Claude Code (`[claude-code]`)** and **Antigravity (`[antigravity]`)** sessions.
> Last update: 2026-12-04 `[claude-code]`. Milestones 1 and 2 (2A, 2B, 2C) of the paid-product plan are done and on `main`, fast-forwarded from `claude/gallant-bohr-kysqvk`.

---

## 1. Current Repository State
- **GitHub Repository:** `https://github.com/kalpeshattarde/ultronsworld.git`. It was still **public** on 2026-12-04 (no forks, stars or releases yet); see "Before selling" below. `main` holds all the work below: it was fast-forwarded from `c6123c6` to the tip of `claude/gallant-bohr-kysqvk`, with no merge commit.
- **Package:** `ultronsworld`, version `0.1.0`, `"private": true` (never published to npm), with the `avw` and `ultronsworld` binaries. No open-source license: no `LICENSE` file, and `"license": "UNLICENSED"`.
- **Tests:** `30` Vitest files, `430` tests passing; `npm run format:check` clean. Blender model: 41 Python tests (`python3 -m unittest discover -s tools/blender/tests`).
- **Commits added to `main`:**
  - `3e81abc` Milestone 1: the Phase 1 UI wired in (burn pill, alert banner, row and card controls, 3D heat rings and conflict beams, the 2D mirror), the Polar.sh license gate (`avw activate | deactivate | status`), `avw quickstart`, the 20-second demo, and the private package.
  - `2b70bb7` Milestone 2A: villages grow from a 9x9 clearing to 13, 17 and 21. It also fixes a blank 3D view at high quality (NaN pixels in the bloom pass).
  - `bdea5d9` Milestone 2B: robots fly to the neighbour villages whose files they work on.
  - `92fa2c1` Milestone 2C: the Command Composer and `POST /control/prompt`.
  - `b82b69d` Docs: AGENTS, CONTEXT, PROJECT-STRUCTURE, README, USER-GUIDE, AGENT-SETUP, VALIDATION-REPORT, CHANGES and this file, plus `avw emit` honouring `AVW_SESSION`.
  - A status update to this file and `CHANGES.md` recording the merge.

---

## 2. Active Local Workspace Note (Windows)
- The paid product ships from the single private repository at `d:\Kalpesh\ultronsworld`. **Pull `main` before you edit.** Cloud sessions work on `claude/gallant-bohr-kysqvk`; their changes reach `main` when that branch is merged.
- Older copies: `d:\Kalpesh\akceleratehq-cold-email-engine\ultronsworld` (renamed clone) and `d:\Kalpesh\akceleratehq-cold-email-engine\agents-virtual-world` (legacy; delete it once no IDE window holds it open).
- Run one AI coding session per working copy. Shared files such as `public/scene3d.mjs`, `public/village.mjs` and `README.md` get overwritten otherwise.

---

## 3. Paid-Product Plan (Single Private Repo — 100% Paid Product)

Sold through Polar.sh as the **Agent Village Control Plane — Lifetime License: $29 Early Bird for the first 15 buyers (Reg. $99)**. No free tier, no public npm.

| Milestone | State | What it delivered |
| :--- | :--- | :--- |
| 1A. Phase 1 UI | Done | Combined panel state, Pause / Resume / Approve / Block / budget cap from rows and the card, burn pill, alert banner, 3D heat rings and a pooled crimson conflict beam, 2D heat ellipses and dashed beams, the Agents conflict kind |
| 1B. License gate | Done | `src/license.mjs` (Polar customer portal, `~/.agent-village/license.json`, offline after activation, masked keys), `avw activate`, `deactivate [--local]`, `status [--check]` |
| 1C. Launch | Done | `avw quickstart`, `avw demo` (20-second loop: conflict, costly retry loop, circuit breaker), `serve --open`, private package |
| 2A. Growing villages | Done | 9x9 → 13 → 17 → 21 boards with fixed building tiles, ring landmarks, avenues and terrain in 3D, 2D and the 360° view |
| 2B. Cross-village flights | Done | Hook and `avw emit` send a neighbour's hashed key and relative path; robots fly over, work and fly home |
| 2C. Command Composer | Done | Side-panel composer, `POST /control/prompt` (runs and scoped runs without a shell, prompt on stdin, `AVW_SESSION`), signed steering notes |
| Docs and checks | Done | This update; format and the full suite green |

**Before selling (owner decisions, not code):**
1. Set the Polar organization id in `POLAR_ORG_ID` (`src/license.mjs`), or ship with `AVW_POLAR_ORG_ID` set. Until then `avw activate` refuses: "This copy of Agent Village has no Polar organization id."
2. Make the GitHub repository private (Settings → General → Danger Zone → Change visibility). On 2026-12-04 it was still public, so anyone could read and clone the code.
3. Choose how buyers get the code. Polar can deliver it as a File Downloads benefit (upload the tarball from `npm pack`; buyers run `npm install -g` on it), or as GitHub Repository Access, which invites each buyer to a private repository owned by a GitHub organization (not a personal account).
4. `AVW_PRO=1` skips the license check (for development and demo recording). Anyone with the source can use it, as with any license check in shipped JavaScript.

---

## 4. Notes for Whoever Resumes
- Count an agent's spend with either `avw proxy` or `hooks install --read-usage`, not both, or it is counted twice. `avw quickstart` handles this: hooks skip transcript usage when Claude Code already goes through the local proxy.
- The proxy never rewrites request bodies. OpenAI streaming chat calls only report usage when the client sends `stream_options: { include_usage: true }`.
- On Windows, run Vitest from PowerShell. Under Git Bash the `D:` vs `d:` path casing loads Vitest twice and every suite fails.
- `test/hook.test.ts` "exits 0 quickly" has a 2s budget and can fail on a cold first run with many parallel workers; rerun it before assuming a regression.
- **Command Composer:**
  - The prompt goes to the CLI on stdin (`claude -p`, `codex exec -`), not as `claude -p <prompt>`: a prompt starting with `-` cannot be read as an option, it stays out of process lists, and long prompts avoid Windows command-length limits.
  - CLI output is discarded; the village shows a run through its robot (and the project's hooks). Runs outlive a server shutdown, though a Ctrl+C in the server's terminal reaches them too.
  - The run limit counts runs still starting (`starting` in `src/server.mjs`), and the steering key is loaded before the note queue is read, so simultaneous commands cannot pass the caps. Keep that order if you add awaits.
  - A robot's active file is kept in `state.tracking.files`, which `publicState()` strips; the public state must never carry full paths (the guardrail tests check it). Note counts are added to the public state from the server's queue (`publicVillage`), never the text.
  - The composer's target logic is pure (`nextComposerPick`, `composerView` in `public/composer-model.mjs`): a picked robot that leaves stays the target, marked gone, until you pick again.
- `avw emit` without `--session` uses one session per provider and project (or `AVW_SESSION` inside a village-started run).
- `avw`, the hook and `avw msg` use `isEntryPoint` (`src/entry.mjs`) to tell whether Node started them. It resolves links: npm's global `avw` is a link on macOS and Linux, and comparing the raw paths made `avw` exit without doing anything. Use it in any new entry point.
- The burn pill adds up spend across demo loops, so a long demo shows a growing total.
- Headless checks use SwiftShader WebGL, which makes animation look slow; judge timing in a real browser.
- `examples/village-preview.html` (the offline preview) does not show grid growth, flights or the Command Composer yet.

---

## 5. Earlier Plan, Not in the Current Spec

Before the paid-product spec, the plan was an **AI Agent Control Plane + 120-Person Team Village + Online Repo Tracker** in four phases. Phase 1 became Milestone 1, and Milestone 2A replaced Phase 2's grid growth. The rest is not scheduled; these notes are kept in case it comes back:
- **Scale (old Phase 2):** configurable `MAX_FEATURES` (8, `src/project-profile.mjs`) and `MAX_VILLAGERS` (30, `src/event-model.mjs`); Repo and Squad districts; an Org → Repo/Squad → Devs → Agents → Subagents chart (Phase 1's `owner {id, name}` can supply Devs); 3-tier LOD with `InstancedMesh` crowds; crowd pooling (`+N bots · $X.XX`); at most about 15 labels in `updateLabels()`; SSE delta streaming (today `/stream` sends the whole state at most every 250 ms); a 120-person benchmark.
- **Team hub (old Phase 3, opt-in):** `avw hub` with workspaces, API-key ingest, viewer auth, JSONL persistence, webhooks, Docker; `avw link --hub`. `AGENTS.md` binds HTTP to `127.0.0.1` only, so a hub's `--bind` would first need an explicit rule there.
- **GitHub (old Phase 4):** `POST /webhooks/github` with an HMAC check of `X-Hub-Signature-256`, Trees API profiling, a `team` config key.

---

## 6. Other Next Actions
1. **Prime unit Blender model (`tools/blender/`):**
   - Parts 1-4 and three PBR materials are done; the unit stands 2.31 m in the A-pose. It is an original android design; keep it that way.
   - The 3D village loads `public/models/prime_unit.glb` (about 56k triangles, 1 MB) in `buildPrime`; `buildUltron` is the fallback, and `?bot=classic` forces it.
   - After changing the model, rebuild and commit the web file: `blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb`. `test/prime-model.test.ts` checks its rig, names, budget and height.
   - Ideas: a jaw node for talking, a lower-detail model for crowds.
2. **Offline preview:** port grid growth, flights and a mock Command Composer to `examples/village-preview.html` (standalone, inline script only).
3. **Clean up the legacy folder:** close any IDE window on `agents-virtual-world`, then delete it.
4. **Ongoing rules:** run `npm run format`, `npm run format:check` and `npm test` after every change, and follow `AGENTS.md`.
