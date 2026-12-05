# User Guide — UltronView (`ultronview`)

Welcome to **UltronView**, a localhost-only 3D & 2D developer world that shows your AI coding assistants working across your codebase in real time. It is free and open source (MIT), and nothing it sees leaves your computer unless you export a showcase (section 7).

---

## 1. Quickest Ways to Try It

### Option 1: Zero-Server Offline Preview (No Node Needed)
Double-click [examples/village-preview.html](examples/village-preview.html) directly in Chrome, Edge, or Firefox (`file://` works out of the box):
- Explore sample **Prime** robot units walking, welding sparks, scanning shields, and drafting UI.
- Toggle **3 Neighbor Villages**, click **+ Grow Feature**, switch **Context** themes (`Software`, `Cold Email Engine`, `Video`, `AI`, `Game`), switch **Day / Night**, or open the scrollable **Agents** org chart.
- Drop into the **360° View** at street level. You can also click any robot or building to open its card, which has **360° from here**, **Follow**, **Zoom to** and emotes such as **Jet hop**.
- Watch a simulated agent control plane:
  - spend in the header and in the rings under the robots;
  - an edit **Conflict**, a runaway **Loop** and a **Budget** cap, each holding a call until you **Approve** or **Block** it.

  [examples/README.md](examples/README.md) has the timeline, URL options (such as `?cam=pano&theme=night`) and keys.

### Option 2: Live Local Server (`--demo` or Real Project)
Requires **Node.js 22+**:
```bash
# The 20-second demo: an edit conflict, a costly retry loop and the circuit breaker:
npx ultronview demo

# Watch the project in the current folder live (http://127.0.0.1:4319, or the next free port):
npx ultronview

# Set up a project in one step: config, hooks, village, usage proxy and browser:
npx ultronview quickstart --dir ../my-project

# Combine multiple projects as connected neighbour villages:
npx ultronview serve --project ../frontend --project ../backend --demo
```
*(After `npm install -g ultronview`, use `ultronview`, or the short `avw`, in place of `npx ultronview`. There is no license key.)*

---

## 2. Understanding the Village World
- **Buildings:** Represent repository areas (`workshop`, `engine_house`, `vault`, `archive`, `gatehouse`, `proving_ground`, `town_square`). Completed task counts raise building heights/storeys (`extraFloors`), and folder growth adds machinery pods & new `feat_*` buildings (`"growth": "auto"`).
- **Proving Ground:** Gate pedestals glow green on passing checks (`typecheck`, `lint`, `tests`, `build`) and red when a check fails.
- **A growing island:** A small project starts on a 9x9 clearing. As it grows (more tracked files or feature folders, or buildings filling the clearing), the island adds a ring at a time: 13x13, 17x17, then 21x21, with new avenues, fields and landmarks such as a wind turbine, a water tower and an observatory. Buildings already standing never move, and an open page never shrinks the village.
- **Robots:** Each active AI provider (`Claude Code`, `Antigravity`, `ChatGPT/Codex`, `Gemini`, `Cursor`, `Copilot`, `Aider`, `Local LLM`) appears as an articulated metallic robot carrying domain-matched tools.
- **Robot Animations:** A unit beams in behind a scan ring when its session starts and beams out when it ends. It strolls or runs along the streets for short trips and jet-hops over the roofs for long ones (foot-thruster flames, take-off smoke, landing dust). It powers up when it starts working, celebrates when it finishes, and turns toward its partner while messages are being sent. Idle units glance at the camera when you come close. With reduced motion turned on in your system settings, every animation snaps to its final pose.
- **Visiting neighbours:** With several projects on one map, a robot whose agent works on a file in a neighbour village lifts off, flies over to the building that owns that file, works there, and flies home when it is done. Its card and roster row say "visiting <village> / <building>".
- **Communication Arcs:** Glowing trajectories link senders and receivers for `handoff`, `question`, `answer`, `blocker`, `done`, and pairing links.

---

## 3. Navigation & Camera Controls

The camera buttons sit on the map (top left). **View options** (bottom left) switches between Realistic 3D and Classic 2D, sets quality and toggles agent links. **Controls** lists every gesture and key for the current view.

| Action / Key | Effect |
| :--- | :--- |
| **Drag / right-drag / scroll** | Orbit, pan, and zoom toward the cursor |
| **Double-click** | Fly in to the building or robot under the cursor |
| **Click a robot or building** | Open its inspector card (what it is doing, where, tool, level, tasks) |
| `V` / Camera buttons | Cycle **Orbit**, **Top-Down**, **Street**, **360° View**, **Follow Bot**, **Cinematic**. Follow Bot swings round on its own when a tree or building hides the robot |
| `C` | Toggle Cinematic tour |
| `R` / **Rotate** button | Rotate the camera 90° |
| `+` / `-` / `0` | Zoom in, zoom out, fit everything |
| `Left` / `Right` (map focused) | Step through buildings |
| `F` / **Full screen** | Map-only full screen |
| `Esc` | Close one layer at a time: popover, inspector, 360° view, then full screen |
| **Night mode** | Switch between a sunlit world and a starry night with lit windows and glow |

### Inspector card
Clicking a robot shows what it is doing, where, and which tool it holds. The buttons are **360° from here**, **Command** (type a command for this robot, see section 6), **Follow** / **Stop following**, **Zoom to**, and the emotes **Wave**, **Celebrate**, **Scan**, **Power up** and **Jet hop** (hidden when reduced motion is on). Clicking a building shows its level, tasks and recent activity, with **360° from here** and **Zoom to**.

### 360° View (`?cam=pano`)
A street-level view you can turn all the way around:

| Action / Key | Effect |
| :--- | :--- |
| **Drag** | Look around (it keeps turning a little when you let go) |
| **Scroll / pinch** or `+` / `-` | Zoom |
| **Click the ground or a street arrow** | Walk there. Long trips jump between spots |
| `W` / `Up`, `S` / `Down` | Walk forward or back |
| `A` / `D`, `Left` / `Right` | Turn |
| `Page Up` / `Page Down` | Look up or down |
| `Home` / `N` / compass | Face north |
| **Minimap** (bottom left) | Click anywhere to jump there; the wedge shows what is on screen |
| **Spin** button | Slow automatic turn |
| **Exit** / `Esc` | Back to the overview |

The card at the top right names where you stand (building, bridge, or street).

---

## 4. Watching Your Real Coding Sessions
1. **Claude Code:** Run `ultronview hooks install --project ../my-app --autostart` and restart Claude Code. Install UltronView globally first (`npm install -g ultronview`): hooks installed through `npx` point into npx's cache, which npm may clear.
2. **Any AI Tool (Antigravity, Codex, Gemini, Cursor, Ollama):** Use `npx ultronview ensure --project ../my-app --port auto` + `npx ultronview emit ...` (see [PROMPT-GUIDE.md](PROMPT-GUIDE.md) and [PROMPTS.md](PROMPTS.md)).

---

## 5. Tabs Overview
- **Village Tab:** Live 3D/2D map that fills the window, with the side panel (the **Command** box, Builders with a live count, Proving Ground, Buildings, Git commits, Activity Log, Agent Links, and the collapsible "Start the village from your AI builder" copy buttons). On phones the panel moves under the map and the inspector becomes a bottom sheet.
- **Agents Tab (`?view=agents`):** Company org chart (**You · Founder & CEO** → Project Teams → Lead Agents → Subagents) with animated message packets. **Fit** shows the whole company, stacking teams into rows when that makes them larger; `-` / `+` zoom and the chart scrolls. Click any unit to select it in the 3D village.
- **Fleet Tab (`?view=fleet`):** Squad districts, coverage progress bars, and message board stream.

---

## 6. Sending Commands (Command Composer)

The **Command** box at the top of the side panel sends work to your agents. The line under **Command** says who gets it.

1. **Pick who to talk to.** By default it is the village's lead agent. Click a robot in the 3D or 2D village, or its row under **Builders**, to talk to that robot instead. **Back to lead** goes back.
2. **Choose how to send it:**
   - **New run** starts a new agent in the project's folder. Pick **Claude Code** or **Codex** under **Agent**. For a helper or another agent, the new run is told it is taking over that robot's role, with its area and the file it is working on.
   - **Note** (Claude Code lead agents only) leaves a message for the running lead; for a helper, it goes to that helper's lead. The lead reads it after its next tool call or when its turn ends. The lead's row shows how many notes wait.
3. Tick **Let it edit files** only when the run may change files. Without it, Claude Code asks before editing, and Codex works read-only.
4. Type the command and press **Send** (or **Leave note**), or Ctrl+Enter. The line under the box says what happened; for a run, watch for its robot.

If the robot you picked leaves the village before you send, the box keeps it as the target, says it has left, and sends nothing until you pick another robot or press **Back to lead**. Your text stays in the box.

**What you need:**
- `claude` or `codex` installed on this computer. If the village cannot find it, set `AVW_CLAUDE_BIN` or `AVW_CODEX_BIN` to its full path before starting the village.
- For notes: the project's Claude Code hooks (`ultronview hooks install --project <folder>`).
- For Codex: the project must be a git repository.

**Limits:** up to 4 runs at once, each stopped after 60 minutes; up to 5 notes per lead, dropped after 15 minutes if not picked up. The village shows what a run does, not its replies: open the session in Claude Code or Codex to read them. Stopping the village does not stop runs already going.

---

## 7. Sharing a 3D Showcase (`ultronview export`)

`npx ultronview export --out dist` writes a static, read-only copy of the village for GitHub Pages, Vercel, Cloudflare Pages or any static host. The [README](README.md#share-a-3d-showcase-ultronview-export) has a ready-made GitHub Pages workflow.

- **What it shows:** one snapshot of the village as it was when you exported it: buildings, task levels, the git branch and recent commit subjects, and the robots and what they were doing. Add `--demo` to show the demo's robots at work.
- **What it never holds:** file contents, prompts, keys, or a folder path on your computer. Text that looks like a secret or names a local folder shows as `[hidden]`.
- **On the page:** the pill says **Snapshot** (or **Demo snapshot**), and a note says the page is read-only. There is no **Command** box (and no **Command** button on robot cards), no Pause, Approve or Block, and nothing on the page can reach an agent. You can still move the camera, open the 360° view, click robots and buildings, and switch tabs.
- **Opening it:** use a web server (`npx serve dist`), not a double-click: browsers do not load the page's modules from a file address. It works at a domain's root and under a sub-path such as `https://<user>.github.io/<repo>/`.
- **Where it writes:** `--out` must be a new or empty folder, or an earlier export. It refuses your home folder, a drive root, a project folder or a folder above one.

---

## 8. Troubleshooting

### "127.0.0.1 refused to connect" (`ERR_CONNECTION_REFUSED`)

`127.0.0.1` always means the computer the browser runs on, and the village page exists only while UltronView runs on that computer. The error means nothing is serving that address right now:

- **UltronView is not running.** Start it in your project folder and keep that window open: closing it, or pressing Ctrl+C, stops the village. It opens your browser by itself once the village is up.
  ```bash
  npx ultronview
  ```
- **It did not start.** Read the terminal. `npm error 404 ... 'ultronview@*' is not in this registry` means npm could not find the package (a typo, or a company registry without it); run it straight from GitHub instead, which needs Git: `npx github:kalpeshattarde/ultronview`. UltronView needs Node.js 22 or newer (`node --version`).
- **Another port.** When port 4319 is taken, UltronView uses the next free one (4320, 4321, ...). Open the address it printed, or run `npx ultronview list` to see the villages running on this computer.
- **A link on a website or in a chat.** A `http://127.0.0.1:...` link opens the reader's own computer, so it works only for someone already running UltronView there, and never on a phone. To show your village to other people, share an exported showcase (section 7), or point them to `npx ultronview demo`.

A village page that is already open keeps trying. While UltronView is stopped it shows sample data, with a note that the village server is not running, and it goes live again by itself when you start UltronView on the same port.
