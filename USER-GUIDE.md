# User Guide — `ultronsworld` (Agent Village)

Welcome to **ultronsworld** (Agent Village)—a private, localhost-only 3D & 2D developer world that shows your AI coding assistants working across your codebase in real time.

---

## 1. Quickest Ways to Try It

### Option 1: Zero-Server Offline Preview (No Node Needed)
Double-click [examples/village-preview.html](examples/village-preview.html) directly in Chrome, Edge, or Firefox (`file://` works out of the box):
- Explore dummy **Ultron Prime** units walking, welding sparks, scanning shields, and drafting UI.
- Toggle **3 Neighbor Villages**, click **+ Grow Feature**, switch **Context** themes (`Software`, `Cold Email Engine`, `Video`, `AI`, `Game`), switch **Day / Night**, or open the scrollable **Agents** org chart.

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
*(Once published to npm, replace `node bin/avw.mjs` with `npx -y ultronsworld` or install globally via `npm install -g ultronsworld` and use `avw`.)*

---

## 2. Understanding the Village World
- **Buildings:** Represent repository areas (`workshop`, `engine_house`, `vault`, `archive`, `gatehouse`, `proving_ground`, `town_square`). Completed task counts raise building heights/storeys (`extraFloors`), and folder growth adds machinery pods & new `feat_*` buildings (`"growth": "auto"`).
- **Proving Ground:** Gate pedestals glow green on passing checks (`typecheck`, `lint`, `tests`, `build`) and red when a check fails.
- **Ultron Prime Robots:** Each active AI provider (`Claude Code`, `Antigravity`, `ChatGPT/Codex`, `Gemini`, `Cursor`, `Copilot`, `Aider`, `Local LLM`) appears as an articulated metallic Ultron unit carrying domain-matched tools.
- **Communication Arcs:** Glowing trajectories link senders and receivers for `handoff`, `question`, `answer`, `blocker`, `done`, and pairing links.

---

## 3. Navigation & Camera Controls

| Action / Key | Effect |
| :--- | :--- |
| **Mouse Drag / Scroll** | Orbit/pan smoothly and zoom toward cursor |
| **Double-click** | Zoom closer / inspect hovered building or robot |
| `V` / Camera buttons | Cycle **3D Orbit**, **Top-Down**, **Street**, **Follow Bot**, **Cinematic** |
| `C` | Toggle Cinematic tour |
| `R` / **Rotate 90°** | Rotate camera through all 4 cardinal angles |
| `+` / `-` / `0` | Zoom in, zoom out, reset framing (`100%`) |
| `F` / **Full screen** | Village-only fullscreen view (`Esc` exits) |
| **Day / Night mode** | Switch sunlit world vs starry night with warm lit windows & bloom |
| **Renderer toggle** | Switch anytime between **Realistic 3D** and **Classic 2D** |

---

## 4. Watching Your Real Coding Sessions
1. **Claude Code:** Run `avw hooks install --project ../my-app --autostart` and restart Claude Code.
2. **Any AI Tool (Antigravity, Codex, Gemini, Cursor, Ollama):** Use `avw ensure --project ../my-app --port auto` + `avw emit ...` (see [PROMPT-GUIDE.md](PROMPT-GUIDE.md) and [PROMPTS.md](PROMPTS.md)).

---

## 5. Tabs Overview
- **Village Tab:** Live 3D/2D spatial map + Inspector side panel (Builders, Proving Ground, Buildings, Git commits, Activity Log, Agent Links, Multi-Project setup copy buttons).
- **Agents Tab (`?view=agents`):** Scrollable company org chart (**You · Founder & CEO** → Project Teams → Lead Agents → Subagents) with animated message packets. Click any unit to jump straight to `Follow Bot` in 3D.
- **Fleet Tab (`?view=fleet`):** Squad districts, coverage progress bars, and message board stream.
