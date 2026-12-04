# User Guide — `ultronsworld` (Agent Village)

Welcome to **ultronsworld** (Agent Village)—a private, localhost-only 3D & 2D developer world that shows your AI coding assistants working across your codebase in real time.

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
# Try the included sample project in demo mode:
node bin/avw.mjs serve --project examples --demo

# Watch your own project live (default http://127.0.0.1:4319):
node bin/avw.mjs serve --project ../my-project

# Combine multiple projects as connected neighbour villages:
node bin/avw.mjs serve --project ../frontend --project ../backend --demo
```
*(After `npm install -g .` in your clone of the private repository, use `avw` in place of `node bin/avw.mjs`. Every command except `help`, `list`, `activate`, `deactivate` and `status` needs an activated license: run `avw activate <your-license-key>` once.)*

---

## 2. Understanding the Village World
- **Buildings:** Represent repository areas (`workshop`, `engine_house`, `vault`, `archive`, `gatehouse`, `proving_ground`, `town_square`). Completed task counts raise building heights/storeys (`extraFloors`), and folder growth adds machinery pods & new `feat_*` buildings (`"growth": "auto"`).
- **Proving Ground:** Gate pedestals glow green on passing checks (`typecheck`, `lint`, `tests`, `build`) and red when a check fails.
- **Robots:** Each active AI provider (`Claude Code`, `Antigravity`, `ChatGPT/Codex`, `Gemini`, `Cursor`, `Copilot`, `Aider`, `Local LLM`) appears as an articulated metallic robot carrying domain-matched tools.
- **Robot Animations:** A unit beams in behind a scan ring when its session starts and beams out when it ends. It strolls or runs along the streets for short trips and jet-hops over the roofs for long ones (foot-thruster flames, take-off smoke, landing dust). It powers up when it starts working, celebrates when it finishes, and turns toward its partner while messages are being sent. Idle units glance at the camera when you come close. With reduced motion turned on in your system settings, every animation snaps to its final pose.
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
Clicking a robot shows what it is doing, where, and which tool it holds. The buttons are **360° from here**, **Follow** / **Stop following**, **Zoom to**, and the emotes **Wave**, **Celebrate**, **Scan**, **Power up** and **Jet hop** (hidden when reduced motion is on). Clicking a building shows its level, tasks and recent activity, with **360° from here** and **Zoom to**.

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
1. **Claude Code:** Run `avw hooks install --project ../my-app --autostart` and restart Claude Code.
2. **Any AI Tool (Antigravity, Codex, Gemini, Cursor, Ollama):** Use `avw ensure --project ../my-app --port auto` + `avw emit ...` (see [PROMPT-GUIDE.md](PROMPT-GUIDE.md) and [PROMPTS.md](PROMPTS.md)).

---

## 5. Tabs Overview
- **Village Tab:** Live 3D/2D map that fills the window, with the side panel (Builders with a live count, Proving Ground, Buildings, Git commits, Activity Log, Agent Links, and the collapsible "Start the village from your AI builder" copy buttons). On phones the panel moves under the map and the inspector becomes a bottom sheet.
- **Agents Tab (`?view=agents`):** Company org chart (**You · Founder & CEO** → Project Teams → Lead Agents → Subagents) with animated message packets. **Fit** shows the whole company, stacking teams into rows when that makes them larger; `-` / `+` zoom and the chart scrolls. Click any unit to select it in the 3D village.
- **Fleet Tab (`?view=fleet`):** Squad districts, coverage progress bars, and message board stream.
