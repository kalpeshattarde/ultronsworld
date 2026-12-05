# UltronView

Watch your AI coding agents build your project in a local 3D village, then share it as a static 3D showcase.

UltronView turns a repository into an island village. Each building is an area of your code: its level tracks finished tasks, folder size adds floors and machinery, and checks light up at the Proving Ground. Every agent session is a robot. Claude Code, ChatGPT/Codex, Gemini, Antigravity, Cursor, Copilot, Aider and local LLMs such as Ollama all appear as robots that walk to the building they work on, weld, scan and draft. A robot flies next door when its agent touches a neighbour project. You get a **Realistic 3D** Three.js village with a **Classic 2D** fallback, an **Agents** org chart with a live communication graph, and a **Fleet** view.

It is built for solo developers. It runs on your own computer (`127.0.0.1` only), needs Node.js 22+, and has no accounts, no telemetry and no external network requests. Three.js ships with it.

---

## Quick start

```bash
npx ultronview demo                 # the 20-second demo village, in your browser
npx ultronview                      # watch the project in this folder
npx ultronview export --out dist    # a static 3D showcase for GitHub Pages, Vercel or Cloudflare Pages
```

- **`demo`** plays a scripted session: an edit conflict, a costly retry loop and the circuit breaker that stops it.
- **The bare command** serves the current folder on the next free port and opens your browser; `--no-open` keeps the browser closed.
- **`export`** writes a folder any static host can serve as it is.

**Keep the window open:** the village runs only while its command does. If your browser says **127.0.0.1 refused to connect**, UltronView is not running on that computer; see [Troubleshooting](USER-GUIDE.md#8-troubleshooting).

**From GitHub:** `npx github:kalpeshattarde/ultronview demo` runs the latest version straight from this repository, without the npm registry. It needs Git.

`avw` is a short alias of `ultronview`: `npx ultronview` and an installed `avw` run the same command.

---

## Share a 3D showcase (`ultronview export`)

```bash
npx ultronview export                          # this folder, into ./dist
npx ultronview export --project ../my-app --out ../my-app/site
npx ultronview export --project ../api --project ../web --demo
```

| Option | Meaning |
| :--- | :--- |
| `--project <path>` | Project folder (default: the current folder). Repeat it, or use `--projects a,b`, for neighbour villages on one map |
| `--out <dir>` | Folder to write (default `dist`). It must be new, empty, or an earlier export |
| `--demo` | Show the demo's scripted robots at work, handy before you have hooks set up |

The export scans the project the way the live village does and takes one snapshot of it.

**What it writes:**
- The village page and the Prime unit model.
- The three.js modules the page uses (`vendor/three/`, with three.js's MIT license).
- `contract.mjs` and `state.json`.
- `.nojekyll`, so GitHub Pages serves the folder as it is.

**How the page behaves:**
- **Read-only:** it has no server behind it, so nothing on it can reach an agent. The Command Composer and the session controls are not shown.
- **Relative URLs:** every URL is relative, so the site works at a domain's root and under a sub-path such as `https://<user>.github.io/<repo>/`.

**Previewing it:** serve the folder over http (browsers do not load modules from `file://`):

```bash
npx serve dist
```

**What gets published:** `state.json` holds what the village shows, nothing more:
- project and building names, and task counts;
- the git branch and recent commit subjects;
- robot names, what they were doing, and file names relative to the project.

It never holds file contents, prompts, API keys or folder paths on your computer:
- Project keys, which are hashes of folder paths, are replaced.
- Text that looks like a secret or names a local folder becomes `[hidden]`.
- If your config itself holds an absolute path, the export stops instead.

Read `dist/state.json` before you publish.

UltronView refuses to write into risky folders:
- a drive root;
- your home folder or a project folder (or any folder above one);
- its own files;
- a non-empty folder it did not write.

### GitHub Pages

1. In your repository, open **Settings → Pages**.
2. Set **Source** to **GitHub Actions**.
3. Add `.github/workflows/showcase.yml`:

```yaml
name: UltronView showcase
on:
  push:
    branches: [main]
permissions:
  contents: read
  pages: write
  id-token: write
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 20 # recent commits for the village's git panel
      - uses: actions/setup-node@v7
        with:
          node-version: 22
          package-manager-cache: false # the export installs nothing from the repository
      - run: npx --yes ultronview export --out dist
      - uses: actions/upload-pages-artifact@v5
        with:
          path: dist
      - id: deployment
        uses: actions/deploy-pages@v5
```

The upload step leaves out hidden files, so `.nojekyll` and `.ultronview-export` are not published; that is fine, because a GitHub Actions deployment runs no Jekyll.

### Vercel and Cloudflare Pages

```bash
npx vercel deploy dist --prod
npx wrangler pages deploy dist --project-name my-village
```

Any other static host works too: upload the folder.

---

## Watch your own project

The examples below use `ultronview`; write `npx ultronview` if you run it through npx, or `node bin/avw.mjs` from a clone of this repository.

```bash
ultronview                                        # this folder, next free port, browser opens
ultronview quickstart --dir ../my-app             # config, hooks, village, usage proxy, browser
ultronview serve --project ../my-app              # one project (default port 4319)
ultronview serve --project ../api --project ../web --project ../worker   # neighbour villages
ultronview ensure --project ../my-app --port auto # start in the background unless already running
ultronview list                                   # villages running on this machine
```

`quickstart` does the following, and Ctrl+C stops it:
- writes `agents-village.config.json` if the project has none;
- installs the Claude Code hooks (`--guard --read-usage`);
- starts the village and the usage proxy on `127.0.0.1` and opens your browser;
- prints the `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` settings for PowerShell and bash.

Pass `--port <number>` or `--port auto`, or set `ULTRONVIEW_PORT` (`AVW_PORT` still works). Run `ultronview help` for every command and option.

### Install it for good

```bash
npm install -g ultronview
```

Claude Code hooks store the absolute path of UltronView's hook script. Hooks installed through `npx` point into npx's download cache, which npm can clear, so UltronView warns you when that happens. For hooks that keep working, install it globally (or keep a clone) and run `ultronview hooks install` again.

---

## Try it without installing anything

Open [examples/village-preview.html](examples/village-preview.html) straight from disk: it needs no Node, server or install. Sample robots walk, run, jet-hop, weld, scan and draft UI. You can:
- drop into the **360° View** at street level, or switch between **3D Iso / Top-Down / Street / Follow Bot / Cinematic**;
- click any robot or building for its card, with **360° from here**, **Follow** and emotes such as **Jet hop**;
- watch simulated agent control: live spend with heat rings, plus an edit **Conflict**, a runaway **Loop** and a **Budget** cap that each hold a call until you **Approve** or **Block** it;
- grow feature machinery, switch context themes (**Software / Video / Email / AI / Game**), show 3 neighbour villages, open the **Agents** org chart, and use Day/Night and Full screen.

[examples/README.md](examples/README.md) covers the scripted demo, URL options such as `?cam=pano&theme=night`, and the keys. Online: [launch the preview](https://htmlpreview.github.io/?https://github.com/kalpeshattarde/ultronview/blob/main/examples/village-preview.html).

| 3D Isometric Village (Day Mode) | Combined Neighbour Villages (Night Mode) |
| :---: | :---: |
| ![UltronView 3D isometric preview](examples/village-preview.svg) | ![Combined neighbour villages, night](examples/village-neighbors-night.svg) |

### Prime unit robots

In the 3D view every agent is a **Prime unit**: an original heavy android, modelled in Blender from Python code ([tools/blender/](tools/blender/README.md)).
- **Look:** jointed arms and legs, crimson heat seams, and a chest core that glows in its provider's colour.
- **Model:** the village loads it from `public/models/prime_unit.glb` (about 1 MB, no textures).

![Prime unit robot from the front, three-quarter and back](examples/prime-unit.jpg)

![Prime units at work in the 3D village](examples/prime-village.jpg)

- Add `?bot=classic` to the URL to use the earlier procedural robot instead. It is also the fallback when the model cannot load.
- The offline preview and the Classic 2D view draw their own 2D robots.
- To rebuild the model after changing the Blender code (Blender 3.6 to 4.x):

```bash
blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --web-glb public/models/prime_unit.glb
```

---

## Views and controls

**Rendering and cameras**
- **Realistic 3D and Classic 2D:** Three.js WebGL by default (shadows, bloom, waterfalls, welding sparks, sky and stars). Switch to **Classic 2D** at any time, or with `?render=2d`; it is also the fallback.
- **Cameras:** **Orbit**, **Top-Down**, **Street**, **360° View**, **Follow Bot** and **Cinematic**. `V` cycles them and `C` toggles Cinematic.
- **360° View (`?cam=pano`):**
  - Stand at eye level and drag to look all the way around.
  - Click the ground or a street arrow to walk there, or use `W`/`A`/`S`/`D` and the arrow keys.
  - Read the compass, and jump anywhere from the minimap.
  - Select a robot or building and choose **360° from here** to stand right beside it.
- **Zoom, pan, rotate and quality:**
  - Scroll to zoom toward the cursor, drag to orbit or pan, and double-click to fly closer.
  - `+`, `-` and `0` zoom; `R` rotates 90°.
  - **Quality: High / Low** (`?quality=low`) changes bloom and shadow detail.
- **Day / Night and Full screen:**
  - **Night mode** (`?theme=night`) lights windows and lanterns.
  - **Full screen** (`F`) shows only the map with a compact HUD.

**Robots**
- **Animations:**
  - Units beam in when a session starts and beam out when it ends.
  - They stroll or run along the streets, and jet-hop over roofs for long trips.
  - They power up when they start working, celebrate when they finish, and face each other when they exchange messages.
  - The inspector card has **Wave**, **Celebrate**, **Scan**, **Power up** and **Jet hop**.
  - Reduced-motion settings snap everything to its final pose.
- **Agents tab (`?view=agents`):**
  - The org chart runs **You · Founder & CEO**, then Project Teams, Lead Agents and Subagents.
  - Live arcs show handoffs, questions, answers, blockers and pairing. The arcs are drawn in 3D as well; `?links=0` hides them.

**Villages**
- **Growing villages:**
  - A small project starts on a 9x9 clearing.
  - At 150, 600 and 2,000 tracked files (or 3, 5 and 7 feature folders), the island grows to 13x13, 17x17 and 21x21, with new avenues, fields and landmarks.
  - Existing buildings never move. `?grid=13`, `17` or `21` previews a larger board.
- **Project themes:** UltronView detects the kind of project (`video`, `audio`, `game`, `ai`, `email`, `commerce`, `data`, `mobile`, `web`, `software`) and adapts tool rigs, screens and landmarks. New `feat_*` modules appear as folders grow (`"growth": "auto"`).
- **Neighbour villages:**
  - Combined projects share one map, and **All** or a project pill glides to that island.
  - When an agent works on a file in a neighbour project, its robot flies over to the building that owns the file, works there, and flies home.

---

## How UltronView sees your agents

1. **Claude Code hooks:** `ultronview hooks install --project ../my-app` streams tool and subagent events in real time.
2. **Any other agent, through `ultronview emit` or `POST /events`:** ChatGPT/Codex, Gemini CLI, Cursor, Aider or a local script can send live pings:
   ```bash
   ultronview emit --project ../my-app --provider chatgpt --event PreToolUse --tool Edit --path src/api/auth.ts
   ultronview emit --project ../my-app --provider local --event PreToolUse --tool Read --path docs/guide.md
   ```
3. **Commit signatures:** commits tagged `[antigravity]`, `[codex]`, `[chatgpt]`, `[gemini]`, `[cursor]`, `[copilot]`, `[aider]`, `[local]` or `[ollama]` bring that agent to the Gatehouse with its latest commit.
4. **Your working tree:** even without hooks, files edited in the last 20 seconds light up their building.

**Tasks:** building levels come from your task list.
- **A Markdown table:** the default is `plan/TASKS.md`, falling back to `TASKS.md`. Rows need a task ID (such as `API-12`) and a `Status` column.
- **A checklist:** with no matching table, UltronView counts checklist items in `TASKS.md`, `TODO.md` or `README.md`.
  - `- [x]` is done, `- [ ]` to do, and `- [/]` or `- [~]` in progress.
  - An item goes to the building whose task prefix starts it, else to the building named by the heading above it.

### Starting the village from your agent

Browsers cannot start local programs, so there are three ways to bring the village up:
- **`ultronview ensure --project ../my-app`** starts it in the background unless it is already running.
- **`ultronview hooks install --project ../my-app --autostart`** starts it when a Claude Code session begins.
- **`ultronview prompt --project ../my-app`** prints a copy-paste prompt for any agent.
  - `--separate`, or more than one `--project`, prints prompts for several projects.
  - `--npx` or `--global` sets how the agent runs UltronView.
  - [PROMPTS.md](PROMPTS.md) has ready-made prompts.

---

## Config file (`agents-village.config.json`)

The config file is optional; put it in the root of the watched project. Without it UltronView uses generic defaults. If it is invalid, UltronView explains the problem in plain words and stops. [examples/agents-village.config.json](examples/agents-village.config.json) is a full sample.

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
| `growth` | Promote discovered feature folders into new buildings and machinery (`"auto"` or `"off"`) | `"auto"` |

---

## Hooks on and off

```bash
ultronview hooks install --project ../my-app              # on
ultronview hooks install --project ../my-app --autostart  # on, and start the village with each session
ultronview hooks remove --project ../my-app               # off
```

Restart Claude Code after installing or removing hooks.
- `hooks install` edits only `<project>/.claude/settings.local.json`. Your other settings and hooks stay as they were.
- The hooks never slow Claude Code down or block it when the village is not running.

---

## Cost, loops and conflicts (opt-in agent control)

The village adds up each agent's token spend, flags a **loop** and a **conflict**, and can hold a session's tool calls until you decide.
- A loop is 3 failures in a row, or the same tool on the same target 5 times in a minute.
- A conflict is two sessions editing the same file within 2 minutes.

Each of these is opt-in:

```bash
# Guard mode: PreToolUse waits while a session is paused, over budget, or held for a loop or conflict.
# Approve lets the call run; Block stops it and tells the agent why. Held calls are blocked after 600s.
ultronview hooks install --project ../my-app --guard --guard-timeout 600

# Count Claude Code token usage from its transcript (only model names and token counts are read)
ultronview hooks install --project ../my-app --read-usage

# Or route API calls through a local usage proxy with budgets and a runaway kill switch
ultronview proxy --project ../my-app --budget 5 --daily-budget 25 --max-rpm 60
#   ANTHROPIC_BASE_URL=http://127.0.0.1:4320/anthropic
#   OPENAI_BASE_URL=http://127.0.0.1:4320/openai/v1
```

Use either `--read-usage` or the proxy for an agent, not both, or its spend is counted twice. `ultronview proxy --help` lists every proxy option, including price overrides (`--pricing prices.json`).

**The panel's controls:**
- **Pause** / **Resume** and a budget cap on each lead agent's row.
- **Approve** / **Block** on held calls.

**The same controls over local HTTP:**

```bash
curl -X POST http://127.0.0.1:4319/control/session -H "content-type: application/json" \
  -d '{"session":"<12-char session id>","action":"pause"}'
```

The actions are `pause`, `resume`, `approve`, `block` and `budget` (with `budgetUsd`). Session ids are the keys of `sessions` in `GET /state`.

---

## Command your agents (Command Composer)

The **Command** box at the top of the side panel sends work to your agents.
- **Who it talks to:**
  - The village's lead agent, until you click a robot (in the 3D or 2D village, or its row under **Builders**); then that robot.
  - **Back to lead** goes back to the lead agent.
  - The inspector card's **Command** button puts your cursor in the box.
- **New run** starts a new agent in the village's project folder: Claude Code (`claude -p`) or Codex (`codex exec`).
  - For the lead agent, your text goes as typed.
  - For a helper or another agent, the new run is told it is taking over that robot's role, with its area and the file it is working on.
- **Let it edit files** is off by default.
  - On: Claude Code runs with `--permission-mode acceptEdits`, and Codex with `--sandbox workspace-write`.
  - Off: they keep their default permissions (Codex works read-only).
- **Note** leaves a message for a running Claude Code lead agent (for a helper, its lead).
  - The lead reads it at its next tool call, or when its turn ends, through the project's hooks.
  - Notes stay in memory only: at most 5 per session, for 15 minutes.

**What a run needs:**
- The `claude` or `codex` command on your `PATH`, or its full path in `AVW_CLAUDE_BIN` / `AVW_CODEX_BIN`.
- For Codex, a project that is a git repository.

**Run limits:** up to 4 runs go at once, and each is stopped after 60 minutes. [CONTEXT.md](CONTEXT.md#9-command-composer-post-controlprompt) describes `POST /control/prompt`.

---

## Fleet message board (`ultronview msg`) and Fleet view

The board works with the village running (`POST /fleet/messages`) or stopped; when stopped, it appends to `messageLog`.

```bash
ultronview msg send --project ../my-app \
  --from fleet-qa-lead --to fleet-ui-lead --kind question \
  --subject "Which test fixtures cover auth?" --body "Need cases for token expiry." \
  --ref QA-01 --ref docs/GUIDE.md

ultronview msg inbox --project ../my-app --to fleet-ui-lead --limit 20
ultronview msg thread m-1764700000000-ab12 --project ../my-app
```

The **Fleet** tab shows squad districts, member counts, coverage bars, active leads and specialists, and animated message runners.

---

## Privacy and safety

From your agents to your own computer (`127.0.0.1`), only minimal metadata travels:
- the event name, a 12-character SHA-256 session hash, the provider and agent id or type, and the tool name;
- a file path relative to the project, for file tools. Files outside the repository become `"(outside repo)"`, and the page shows only the file name;
- for shell commands, only the program name and a matched category (`typecheck`, `lint`, `tests`, `git_commit`, and so on).

**Never sent or stored:** file contents, prompts, full shell commands, tool output, transcript paths or secrets. A file in a neighbour village is sent as that village's hashed key and a path relative to its folder.

**The opt-in extras keep the same rule:**
- `--read-usage` sends only model names and token counts.
- `ultronview proxy` passes requests and responses through unchanged, and sends the village only each response's usage numbers and model name. Prompts, completions, headers and API keys are never stored or logged.

**The Command Composer:**
- It takes commands only from the village page itself (an `Origin` check; `403` otherwise).
- It starts an agent only in the folder of a village this server shows, with `spawn`, an argument list and no shell.
- It passes your text on the agent's stdin, never on its command line. Your text is never logged, stored in the village state or shown to other viewers.
- A note reaches your agent only with a signature made with your own key (`~/.ultronview/steer.key`, readable only by you), so no other program can slip one in.

**Server guards:**
- Binds `127.0.0.1` only.
- Rejects requests with non-local `Host` headers (`421`), and control requests from other web pages (`403`).
- Enforces `application/json` content types (`415`), `8 KB` body caps (`413`) and schema validation (`400`).
- Sends no CORS headers, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and a strict `Content-Security-Policy` (`default-src 'self'`).
- All DOM updates use `createElement` and `textContent` only (never `innerHTML`).

[Share a 3D showcase](#share-a-3d-showcase-ultronview-export) explains what an export publishes.

---

## Windows notes

- **PowerShell 5.1:** `&&` does not work there; chain commands with `;` and check `$LASTEXITCODE`.
- **Command Composer:** the village runs `claude.exe` directly, and runs an npm-installed `claude.cmd` or `codex.cmd` through `node`, so no shell is involved. If it cannot find the CLI, set its full path before starting the village: `$env:AVW_CLAUDE_BIN = "C:\path\to\claude.exe"`.
- **Headless screenshots:** a live page keeps its event stream (`./stream`) open, so `--virtual-time-budget` never finishes. Use `--timeout`, or drive headless Chrome over `--remote-debugging-port`. An exported showcase has no stream, so either works.
- **Temp paths:** Node on Windows resolves `"/tmp"` to `C:\tmp`; use `os.tmpdir()` in scripts and tests.

---

## Develop and test

```bash
git clone https://github.com/kalpeshattarde/ultronview.git
cd ultronview
npm install
npm test                 # Vitest: 30 files, 443 tests
npm run format:check     # Prettier
node bin/avw.mjs demo    # run the CLI from the clone
```

The Blender model has its own pure-Python tests, which need no Blender:

```bash
python3 -m unittest discover -s tools/blender/tests
```

---

## Documentation

| Document | What it covers |
| :--- | :--- |
| [USER-GUIDE.md](USER-GUIDE.md) | Views, camera controls, the offline preview and troubleshooting |
| [AGENT-SETUP.md](AGENT-SETUP.md) | Claude Code hooks, and `ultronview emit` for Antigravity, Codex, Gemini and others |
| [PROMPT-GUIDE.md](PROMPT-GUIDE.md) and [PROMPTS.md](PROMPTS.md) | Copy-paste auto-start prompts and `ultronview prompt` |
| [APP-FLOWS.md](APP-FLOWS.md) | Runtime architecture, HTTP/SSE endpoints, profiling and rendering |
| [CONTEXT.md](CONTEXT.md) | Stack, config schema, endpoints and the security boundary |
| [PROJECT-STRUCTURE.md](PROJECT-STRUCTURE.md) | Map of `bin/`, `src/`, `public/`, `examples/` and `test/` |
| [AGENTS.md](AGENTS.md) and [GEMINI.md](GEMINI.md) | Engineering rules for contributors and AI agents |
| [SKILL.md](SKILL.md) | A reusable AI skill for operating and extending UltronView |
| [tools/blender/README.md](tools/blender/README.md) | How the Prime unit is built in Blender and exported |
| [CHANGES.md](CHANGES.md) | Changelog |
| [CONTINUATION.md](CONTINUATION.md) | Current state and next actions |
| [MEMORY.md](MEMORY.md) | Windows, TLS, Three.js and Chrome DevTools gotchas |
| [VALIDATION-REPORT.md](VALIDATION-REPORT.md) | Test, format and browser check results |

---

## Credit and license

MIT License. Copyright (c) 2026 kalpeshattarde. See [LICENSE](LICENSE).

Inspired by `paulrobello/claude-office` (MIT); original code and art. Subagent role ideas adapted from the open-source template directory at `aitmpl.com`. Three.js (MIT) ships with UltronView and with every export.
