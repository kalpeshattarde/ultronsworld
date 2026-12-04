# Agent Village (`ultronsworld`)

A local developer tool that watches any project's AI builders (Claude Code, ChatGPT/Codex, Gemini, Antigravity, Cursor, Copilot, Aider, or local LLMs like Ollama) inside an interactive **Realistic 3D Three.js village** (plus **Classic 2D** fallback), an **Agents org chart & live communication graph**, and a **Fleet view**. Features **articulated chrome robot agents** (Blender-built **Prime units**, with the earlier procedural robot as the fallback), domain-adapted tools & landmarks, living village growth as your codebase expands (from a 9x9 clearing up to a 21x21 island), zoom & pan, six 3D camera views (including a walk-around **360° street-level view**), and **multi-project neighbour villages** whose robots fly over to work next door. A **Command Composer** in the side panel sends your agents new work or a note. Each building represents an area of your repository, its level tracks finished tasks, folder size grows machinery and floors, and checks light up at the Proving Ground.

Built with Node 22+ built-ins, locally vendored **Three.js** (served offline from `/vendor/three/`), plain HTML/CSS, and a Canvas 2D fallback. It runs strictly on your own computer (`127.0.0.1`) with no external network requests and is never shipped to customers.

---

## Preview & Standalone Dummy Demo

Want to see Agent Village immediately with **zero Node server or installation**? Open the self-contained standalone HTML preview directly in any browser:

- **Local file:** Open [examples/village-preview.html](examples/village-preview.html). It works straight from `file://`, and sample robot agents walk, run, jet-hop, weld, scan and draft UI. In it you can:
  - drop into the **360° View** at street level, or switch between **3D Iso / Top-Down / Street / Follow Bot / Cinematic**;
  - click any robot or building for its card, with **360° from here**, **Follow** and emotes such as **Jet hop**;
  - watch simulated agent control: live spend with heat rings, plus an edit **Conflict**, a runaway **Loop** and a **Budget** cap that each hold a call until you **Approve** or **Block** it;
  - grow feature machinery, switch context themes (**Software / Video / Email / AI / Game**), show 3 neighbour villages, open the **Agents** org chart, and use Day/Night and Full screen.

  [examples/README.md](examples/README.md) covers the scripted demo, URL options such as `?cam=pano&theme=night`, and the keys.
- **Online GitHub preview:** [Launch standalone HTML preview](https://htmlpreview.github.io/?https://github.com/kalpeshattarde/ultronsworld/blob/main/examples/village-preview.html)

| 3D Isometric Village (Day Mode) | Combined Neighbour Villages (Night Mode) |
| :---: | :---: |
| ![Agent Village 3D Isometric Preview](examples/village-preview.svg) | ![Combined Neighbour Villages Night Preview](examples/village-neighbors-night.svg) |

### Prime unit robots

In the full app's 3D view, every AI builder is a **Prime unit**. It is an original heavy android, modelled in Blender from Python code ([tools/blender/](tools/blender/README.md)). It has jointed arms and legs, crimson heat seams, and a chest core that glows in its provider's colour. The village loads it from `public/models/prime_unit.glb` (about 1 MB, no textures). Each unit walks, works, jet-hops, beams in and celebrates with the same animations as before.

![Prime unit robot from the front, three-quarter and back](examples/prime-unit.jpg)

![Prime units at work in the 3D village](examples/prime-village.jpg)

- To use the earlier procedural robot instead, add `?bot=classic` to the URL. That robot is also the fallback if the model cannot load.
- The standalone preview above, and the Classic 2D view, draw their own 2D robots.
- To rebuild the model after changing the Blender code, use Blender 3.6 to 4.x:

```bash
blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb
```

---

## Install, activate and start (paid product)

Agent Village is sold as the **Agent Village Control Plane — Lifetime License** ($29 Early Bird for the first 15 buyers (Reg. $99)) at [ultronsworld.in](https://ultronsworld.in). Your purchase gives you access to this private repository and a license key. It is **not** published to the public npm registry, so never run `npx ultronsworld`: that would fetch whatever someone else publishes under the name.

Requires **Node.js 22+**. Runs strictly locally on `127.0.0.1` (`npm install` installs `three`; no external CDN scripts).

```bash
git clone <your private repository URL> ultronsworld
cd ultronsworld
npm install
npm install -g .                    # puts `avw` (and `ultronsworld`) on your PATH

avw activate <your-license-key>     # once per machine; then it works fully offline
avw quickstart --dir ../my-project  # config, hooks, village, usage proxy, browser
```

`avw quickstart` checks your license, writes `agents-village.config.json` if the project has none, installs the Claude Code hooks (`--guard --read-usage`), starts the village on `127.0.0.1` and the usage proxy, opens your browser, and prints the `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` settings for PowerShell and bash. Ctrl+C stops it.

| License command | What it does |
| :--- | :--- |
| `avw activate <key>` | Activates this machine with Polar once and saves it in `~/.agent-village/license.json` (works offline afterwards). Pipe the key in on stdin instead to keep it out of your shell history. |
| `avw status [--check]` | Shows the license (masked key). `--check` confirms it with Polar. |
| `avw deactivate [--local]` | Frees this machine's activation so you can move the license. `--local` forgets it here without asking Polar. |

Every other command needs an activated license, except `help`, `list` and `hooks remove`. Without one, `avw` prints where to buy it and how to activate.

See the 20-second showcase (conflict beam, retry loop, heat rings, circuit breaker) with:

```bash
avw demo
```

Watch any real project on your machine, or combine multiple projects as **connected neighbour villages**:

```bash
# Single project (default port 4319)
avw serve --project ../my-project

# Separate project-wise localhost servers with automatic free ports
avw ensure --project ../project-a --port auto
avw ensure --project ../project-b --port auto
avw list

# Combine multiple projects as connected neighbour villages on one 3D map
avw serve --project ../frontend --project ../backend --project ../worker --demo
```

Pass `--port <number>` or `--port auto` (or set `AVW_PORT`). From a clone without the global install, use `node bin/avw.mjs` in place of `avw`.

---

## Multiple Views, Living Growth, Zoom/Pan & Controls

- **Realistic 3D & Classic 2D:** Runs on Three.js WebGL by default (**Realistic 3D** with shadows, bloom, waterfalls, welding sparks, sky/stars, and articulated robots) and falls back cleanly or toggles anytime to **Classic 2D** (`?render=2d`).
- **Camera Views:** Switch between **Orbit**, **Top-Down**, **Street**, **360° View**, **Follow Bot** (smoothly frames any active robot from an unobstructed 3/4 angle), and **Cinematic** auto-tour (`V` cycles views, `C` toggles Cinematic).
- **360° View (`?cam=pano`):** Stand at eye level and drag to look all the way around. Click the ground or a street arrow to walk there, use `W`/`A`/`S`/`D` or the arrow keys, read the compass, and jump anywhere from the minimap. Select a robot or building and choose **360° from here** to stand right beside it.
- **Prime units:** In 3D the robots are Prime units, a heavy android modelled in Blender (`tools/blender/`) with jointed arms and legs, crimson heat seams and a chest core in each provider's colour. Add `?bot=classic` to the URL to use the original procedural robot instead. That robot is also the fallback when the model cannot load.
- **Robot Animations:** Units beam in when a session starts and beam out when it ends, stroll or run along the streets, jet-hop over the roofs for long trips, power up when they start working, celebrate when they finish, and turn to face each other when they exchange messages. The inspector card has **Wave**, **Celebrate**, **Scan**, **Power up** and **Jet hop** buttons. Reduced-motion settings snap everything to its final pose.
- **Agents Hierarchy & Live Comms Tab:** Click **Agents** (`?view=agents`) to inspect the company org chart (**You · Founder & CEO** -> Project Teams -> Lead Agents -> Subagents) and real-time handoff, question, answer, blocker, done, and pairing communication arcs (also drawn live in 3D via **Agent links** / `?links=0`).
- **Living Growth & Project-Domain Adaptation:** Automatically detects project context (`video`, `audio`, `game`, `ai`, `email`, `commerce`, `data`, `mobile`, `web`, `software`) to adapt tool rigs, holographic screens, and domain landmarks, while automatically growing building tiers, yard machinery, and new `feat_*` modules as repository folders expand (`"growth": "auto"`).
- **Zoom, Pan, Rotate & Quality:** Scroll wheel zooms toward your cursor, drag orbits/pans smoothly, double-click flies closer, `+` / `-` / `100%` adjusts zoom (`+`, `-`, `0` keys), **Rotate 90°** (`R`) turns all 4 angles, and **Quality: High / Low** (`?quality=low`) toggles bloom & shadow detail.
- **Growing villages:** A small project starts on a 9x9 clearing. As it grows (150, 600 and 2,000 tracked files, 3, 5 and 7 feature folders, or a full clearing), the island adds a ring to become 13x13, 17x17 and 21x21, with new avenues, fields and landmarks. Existing buildings never move, and an open page never shrinks a village. Add `?grid=13`, `17` or `21` to preview a larger board.
- **Neighbour Village Switcher:** When multiple projects are combined, click **All** or any project pill to glide straight to that neighbour island and inspect its Builders, Gates, Git, and Log.
- **Robots that fly next door:** When an agent reads or edits a file in a neighbour village on the same map, its robot lifts off, flies over to the building that owns the file, works there, and flies home when it is done. Cards and the roster say "visiting <village> / <building>".
- **Day / Night mode:** Click **Night mode** / **Day mode** in the header (or add `?theme=night` to the URL). Buildings switch on warm lit windows, street lanterns cast pools of light, and stars twinkle overhead.
- **Full-screen Village mode:** Click **Full screen** (or press `F`) to hide the header and side panel and view **only** the 3D map with a compact floating HUD. Press `F`, `Esc`, or click **Exit full screen** to return.

---

## Watching ALL AI builders live (Claude, ChatGPT, Gemini, Antigravity, Local LLMs)

Agent Village listens to all AI builders in four ways at once:
1. **Claude Code hooks:** `avw hooks install` streams real-time tool/subagent events.
2. **Any AI agent via `avw emit` or `POST /events`:** Any tool (ChatGPT/Codex, Gemini CLI, Cursor, Ollama/local script, Aider) can send live session pings:
   ```bash
   node bin/avw.mjs emit --project ../my-project --provider chatgpt --event PreToolUse --tool Edit --path src/api/auth.ts
   node bin/avw.mjs emit --project ../my-project --provider local --event PreToolUse --tool Read --path docs/guide.md
   ```
3. **Commit signatures:** Commits tagged with `[antigravity]`, `[codex]`, `[chatgpt]`, `[gemini]`, `[cursor]`, `[copilot]`, `[aider]`, `[local]`, or `[ollama]` automatically bring that builder to the Gatehouse with its latest commit.
4. **Live modified files:** Even without hooks, edits in the working tree within the last 20 seconds light up the matching building on the village scan.

---

## Auto-start prompt and background starter

Because browsers cannot launch local OS processes directly, you have two easy ways to auto-start the backend:

1. **One command (`avw ensure`):** Starts the server detached in the background only if it is not already running:
   ```bash
   node bin/avw.mjs ensure --project ../my-project
   ```
2. **Opt-in hook auto-start:**
   ```bash
   node bin/avw.mjs hooks install --project ../my-project --autostart
   ```
   When Claude Code starts a session and the village server is down, the hook starts it in the background automatically.
3. **Universal & Multi-Project Auto-Start Prompts:** See [PROMPTS.md](PROMPTS.md) for copy-paste prompts covering **single projects**, **separate project-wise localhost servers**, and **combined neighbour villages** — or generate one directly:
   ```bash
   node bin/avw.mjs prompt --project ../my-project
   node bin/avw.mjs prompt --project ../frontend --project ../backend
   node bin/avw.mjs prompt --project ../frontend --project ../backend --separate
   ```

---

## Config file (`agents-village.config.json`)

Place an optional `agents-village.config.json` in the root of your watched project. If missing, Agent Village uses sensible generic defaults. If invalid, Agent Village reports the problem in plain words and stops safely.

See [examples/agents-village.config.json](examples/agents-village.config.json) for a full sample. Supported options:

| Option | Purpose | Default |
| :--- | :--- | :--- |
| `projectName` | Title shown in the header and browser tab | Folder name |
| `port` | Local HTTP port (`1`–`65535`) | `4319` |
| `tasksFile` | Relative path to your Markdown tasks table | `plan/TASKS.md` (falls back to `TASKS.md`) |
| `statusColumn` | Header name of the status column in your tasks table | `Status` |
| `buildings` | Array of `{ id, name, about, paths, taskPrefixes, shape? }` | Generic software layout (`workshop`, `engine_house`, `vault`, `archive`, `proving_ground`, `gatehouse`, `town_square`) |
| `gates` | Array of `{ id, name, commandPatterns }` matched against shell commands | `typecheck`, `lint`, `tests`, `build` |
| `commitSignatures` | Tags in git commit subjects marking tools without hooks | `claude-code`, `antigravity`, `chatgpt`, `gemini`, `cursor`, `copilot`, `aider`, `local` |
| `squads` | Optional array of `{ id, name, focus, homes?, shape?, tone? }` for the Fleet view | `[]` |
| `coverageDir` | Optional folder containing `<squad-id>.json` coverage arrays | `fleet/coverage` |
| `messageLog` | Relative path to the JSON Lines message log | `fleet/messages.jsonl` |
| `neighbors` | Optional list of sibling project paths or `{ id?, name?, path }` objects to combine as neighbour villages | `[]` |
| `growth` | Automatically promote discovered feature folders into new buildings/machinery (`"auto"` or `"off"`) | `"auto"` |

---

## Hooks on and off

```bash
# Turn hooks ON for a project
node bin/avw.mjs hooks install --project ../my-project

# Turn hooks ON with automatic background server launch on SessionStart
node bin/avw.mjs hooks install --project ../my-project --autostart

# Turn hooks OFF for a project
node bin/avw.mjs hooks remove --project ../my-project
```

Restart Claude Code after installing or removing hooks. `hooks install` edits **only** `<project>/.claude/settings.local.json`, points to this tool's absolute hook path (`src/hook.mjs`), and never blocks Claude Code if the server is offline.

---

## Cost, loops and conflicts (opt-in agent control)

The village adds up each agent's token spend, flags a **loop** and a **conflict**, and can hold a session's tool calls until you decide.
- A loop is 3 failures in a row, or the same tool on the same target 5 times in a minute.
- A conflict is two sessions editing the same file within 2 minutes.

Each of these is opt-in:

```bash
# Guard mode: PreToolUse waits while a session is paused, over budget, or held for a loop or conflict.
# Approve lets the call run; Block stops it and tells the agent why. Held calls are blocked after 600s.
node bin/avw.mjs hooks install --project ../my-project --guard --guard-timeout 600

# Count Claude Code token usage from its transcript (only model names and token counts are read)
node bin/avw.mjs hooks install --project ../my-project --read-usage

# Or route API calls through a local usage proxy with budgets and a runaway kill switch
node bin/avw.mjs proxy --project ../my-project --budget 5 --daily-budget 25 --max-rpm 60
#   ANTHROPIC_BASE_URL=http://127.0.0.1:4320/anthropic
#   OPENAI_BASE_URL=http://127.0.0.1:4320/openai/v1
```

Use either `--read-usage` or the proxy for an agent, not both, or its spend is counted twice. Run `node bin/avw.mjs proxy --help` for every proxy option, including price overrides (`--pricing prices.json`).

Sessions can also be controlled over local HTTP, for example:

```bash
curl -X POST http://127.0.0.1:4319/control/session -H "content-type: application/json" \
  -d '{"session":"<12-char session id>","action":"pause"}'
```

The actions are `pause`, `resume`, `approve`, `block` and `budget` (with `budgetUsd`). Session ids are the keys of `sessions` in `GET /state`. The village panel has the same controls: **Pause** / **Resume** and a budget cap on each lead agent's row, and **Approve** / **Block** on held calls. The offline [preview](examples/village-preview.html) plays a conflict, a runaway loop and a budget hold with demo numbers.

---

## Command your agents (Command Composer)

The **Command** box at the top of the side panel sends work to your agents. It talks to the village's lead agent until you click a robot (in the 3D or 2D village, or its row under **Builders**); then it talks to that robot. **Back to lead** goes back, and the inspector card's **Command** button puts your cursor in the box.

- **New run** starts a new agent in the village's project folder: Claude Code (`claude -p`) or Codex (`codex exec`). For the lead agent your text goes as typed. For a helper or another agent, the new run is told it is taking over that robot's role, with its area and the file it is working on. Its robot arrives in the village straight away.
- **Let it edit files** is off by default. When on, Claude Code runs with `--permission-mode acceptEdits` and Codex with `--sandbox workspace-write`. When off, they keep their default permissions (Codex works read-only).
- **Note** leaves a message for a running Claude Code lead agent (for a helper, its lead). The lead reads it at its next tool call, or when its turn ends, through the project's hooks (`avw hooks install`). The roster shows how many notes wait. Notes stay in memory only: at most 5 per session, for 15 minutes.
- If the robot you picked leaves before you send, the box keeps it as the target, says it has left, and sends nothing until you pick another robot or go back to the lead.

You need the `claude` or `codex` command on your `PATH`, or its full path in `AVW_CLAUDE_BIN` / `AVW_CODEX_BIN`. Codex also needs the project to be a git repository. Up to 4 runs go at once, and each is stopped after 60 minutes. The village shows what a run does (its robot, and with the project's hooks its tools and files), not its replies: Claude Code and Codex keep their own session history. Stopping the village does not stop runs already going.

The same commands work over local HTTP from the village page (`POST /control/prompt`); see [CONTEXT.md](CONTEXT.md#9-command-composer-post-controlprompt) for the fields and answers.

---

## Privacy and safety

Only minimal metadata ever leaves Claude Code to your own computer (`127.0.0.1`):
- Event name, 12-character SHA-256 session hash, provider/agent ID/type, tool name
- **Project-relative** file path for file tools (files outside the repo become `"(outside repo)"`; the UI displays only the file base name)
- For shell commands: only the program name and a matched category (`typecheck`, `lint`, `tests`, `git_commit`, etc.)

Never sent or stored: file contents, prompts, full shell commands, tool output, transcript paths, or secrets. A file in a neighbour village is sent as that village's hashed key and a path relative to its folder.

The opt-in extras keep the same rule. `--read-usage` sends only model names and token counts. `avw proxy` passes requests and responses through unchanged and sends the village only each response's usage numbers and model name; prompts, completions, headers and API keys are never stored or logged.

The Command Composer takes commands only from the village page itself (`Origin` check, `403` otherwise). It starts an agent only in the folder of a village this server shows, with `spawn`, an argument list and no shell, and passes your text on the agent's stdin, never on its command line. Your text is never logged, stored in the village state or shown to other viewers. A note reaches your agent only with a signature made with your own key (`~/.agent-village/steer.key`, readable only by you), so no other program can slip one in.

Server guards:
- Binds `127.0.0.1` only.
- Rejects requests with non-local `Host` headers (`421`), and control requests from other web pages (`403`).
- Enforces `application/json` content types (`415`), `8 KB` body caps (`413`), schema validation (`400`), no CORS headers, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and strict `Content-Security-Policy` (`default-src 'self'`).
- All DOM updates use `createElement` and `textContent` only (never `innerHTML`).

---

## Fleet message board (`avw msg`) & Fleet view

Works with the server running (`POST /fleet/messages`) or stopped (appends directly to `messageLog`):

```bash
node bin/avw.mjs msg send --project ../my-project \
  --from fleet-qa-lead --to fleet-ui-lead --kind question \
  --subject "Which test fixtures cover auth?" --body "Need cases for token expiry." \
  --ref QA-01 --ref docs/GUIDE.md

node bin/avw.mjs msg inbox --project ../my-project --to fleet-ui-lead --limit 20
node bin/avw.mjs msg thread m-1764700000000-ab12 --project ../my-project
```

Switch to the **Fleet** tab to view squad districts, member counts, coverage bars, active leads/specialists, and animated message runners.

---

## Windows notes

- **PowerShell 5.1:** PowerShell 5.1 does not support `&&` chaining; use `;` and check `$LASTEXITCODE` / `$?`.
- **Headless screenshots:** Pages with a live EventSource (`/stream`) stay open forever under `--virtual-time-budget`. Use `--timeout` or drive headless Chrome over `--remote-debugging-port` with Node's built-in `WebSocket`.
- **Narrow phone viewports:** Headless Chrome on Windows clamps `--window-size` around 500 px; use Chrome DevTools `Emulation.setDeviceMetricsOverride` (`width: 375`) to test phone layouts cleanly.
- **Temp paths:** Node on Windows resolves `"/tmp"` to `C:\tmp`; use `os.tmpdir()` in scripts and tests.
- **Command Composer:** The village runs `claude.exe` directly and runs an npm-installed `claude.cmd` or `codex.cmd` through `node`, so no shell is involved. If it cannot find the CLI, set `AVW_CLAUDE_BIN` or `AVW_CODEX_BIN` to the full path before `avw serve` (PowerShell: `$env:AVW_CLAUDE_BIN = "C:\path\to\claude.exe"`).

---

## Distribution (private, no public npm)

`package.json` is marked `"private": true`, so `npm publish` refuses: buyers install from the private repository (`npm install -g .`). It still has both `avw` and `ultronsworld` binaries and a strict `files` allowlist (`bin/`, `src/`, `public/`, `examples/`, `README.md`, `PROMPTS.md`, `LICENSE`), so `npm pack` makes a clean tarball if you ever hand out a download instead.

Before shipping a build, set your Polar organization id in `POLAR_ORG_ID` (`src/license.mjs`); `AVW_POLAR_ORG_ID` overrides it, and `AVW_POLAR_SANDBOX=1` tests against Polar's sandbox. `AVW_PRO=1` skips the license check for development and demo recording.

> **Note on persistent Claude Code hooks:** `avw hooks install` stores the absolute path to `src/hook.mjs`, so install from a clone you keep (or the global install) rather than a temporary folder.

---

## Tests and formatting

```bash
npm install
npm test
npm run format:check
```

The Blender model has its own pure-Python tests, which need no Blender:

```bash
python3 -m unittest discover -s tools/blender/tests
```

---

## Documentation Index

| Document | Audience & Purpose |
| :--- | :--- |
| [USER-GUIDE.md](USER-GUIDE.md) | End-user guide for views, camera controls, Offline preview & troubleshooting |
| [AGENT-SETUP.md](AGENT-SETUP.md) | Configuring Claude Code hooks, Antigravity/Codex/Gemini `avw emit` & multi-project hubs |
| [PROMPT-GUIDE.md](PROMPT-GUIDE.md) & [PROMPTS.md](PROMPTS.md) | Copy-paste auto-start prompts & `avw prompt` CLI guide |
| [APP-FLOWS.md](APP-FLOWS.md) | Runtime architecture, HTTP/SSE endpoints, profiling & rendering flows |
| [PROJECT-STRUCTURE.md](PROJECT-STRUCTURE.md) | Annotated directory & file map across `bin/`, `src/`, `public/`, `examples/`, and `test/` |
| [AGENTS.md](AGENTS.md) & [GEMINI.md](GEMINI.md) | Core developer/AI agent engineering rules and Windows/Antigravity guidelines |
| [SKILL.md](SKILL.md) | Reusable AI skill workflow for operating & extending `ultronsworld` |
| [CONTEXT.md](CONTEXT.md) | Stack, config schema & security boundary summary |
| [tools/blender/README.md](tools/blender/README.md) | How the Prime unit robot is built in Blender and exported for the 3D village |
| [CHANGES.md](CHANGES.md) | Unified changelog covering both Claude Code and Antigravity sessions |
| [CONTINUATION.md](CONTINUATION.md) | Current repository state, workspace transition & next actions |
| [MEMORY.md](MEMORY.md) | Windows PowerShell, `schannel` TLS, Three.js & Chrome DevTools gotchas |
| [VALIDATION-REPORT.md](VALIDATION-REPORT.md) | Verified Prettier, Vitest (30 files / 430 tests) & browser check results |

---

## Credit and licence

Inspired by `paulrobello/claude-office` (MIT); original code and art.
Subagent role ideas adapted cleanly from the open-source template directory at `aitmpl.com`.

Copyright (c) 2026 kalpeshattarde. All rights reserved. Agent Village is paid software with no open-source license: using it needs a purchased license (see [Distribution](#distribution-private-no-public-npm)).
