# Examples: offline preview and sample project

| File | What it is |
| :--- | :--- |
| [village-preview.html](village-preview.html) | A self-contained demo of UltronView. Double-click it to open it in Chrome, Edge or Firefox. You don't need Node, a server or an install. |
| [village-preview.svg](village-preview.svg), [village-neighbors-night.svg](village-neighbors-night.svg) | Still images used in the root [README](../README.md). |
| [agents-village.config.json](agents-village.config.json), [TASKS.md](TASKS.md) | A small sample project (with `"growth": "auto"`) for the live server's demo mode. |
| [prime-unit.jpg](prime-unit.jpg), [prime-village.jpg](prime-village.jpg) | The Prime unit robot (Blender renders) and Prime units at work in the live app's 3D village, shown in the root [README](../README.md). |

---

## Offline preview (`village-preview.html`)

The preview runs straight from `file://`. Its robots, spend and alerts are dummy data made up inside the page, and it makes no network requests.

### What to try

- **Views:** 3D Iso, Top-Down, Street, **360° View**, Follow Bot and Cinematic. Rotate, zoom, drag to pan, and double-click to fly in. You can also switch Day or Night and go Full screen.
- **360° View:** drop to street level and drag to look around. Click the ground or a street arrow to walk, or click the minimap to jump; clicking a building on the minimap takes you to stand beside it. The compass faces you north. The view spins slowly when you arrive and stops as soon as you take over.
- **Robot and building cards:** click any robot or building. The card shows what it is doing, where it is, its tool, its spend and its budget. From the card you can go **360° from here**, **Follow** the robot or **Zoom to** it.
- **Animations:** robots beam in (**+ Dummy Bot**) and beam out when their session ends. They stroll or run between buildings, or jet-hop over the roofs on long trips. They power up when they start work, celebrate finished tasks, and send out signal arcs when they pass a message. The card's **Wave**, **Celebrate**, **Scan**, **Power up** and **Jet hop** buttons play these on demand.
- **Agent control (simulated):**
  - The header pill shows total spend and the burn rate over the last minute. It turns amber above $0.50/min.
  - A ring under each robot shows its spend: teal while spending, amber for a fast burn or a budget hold, flashing crimson for a loop or an edit conflict.
  - A held call appears in the alert banner. Its **Show** button takes you to the robot.
  - Builder rows and robot cards have **Pause** / **Resume**, plus **Approve** and **Block** for a held call. Cards also let you set or clear a budget cap.
- **Growth and teams:** **+ Grow Feature** raises new machinery. **Context** re-themes the tools and landmark. **3 Neighbor Villages** adds two more projects. The **Agents** tab shows the company org chart and live messages, including conflicts.

### What happens on its own

The robots move every 2.6 seconds, and **Step Bots** moves them one step at a time. After a few moments:

1. **About 10 s in:** Prime-Claude and Prime-Antigravity both edit `session.ts`. A crimson dashed link joins them, and Antigravity's edit is held as a **Conflict**.
2. **About 30 s in:** Prime-Codex starts retrying an edit in a loop. Its spend jumps, so its ring and the header turn amber. After five tries its next call is held as a **Loop**.
3. **After about a minute:** Prime-Claude reaches its $1.80 budget cap, and its next model call is held as **Budget**. On a budget hold, **Approve** lets one call through. To keep the robot working, raise or clear the cap on its card.

A hold you don't answer is blocked after about 45 seconds. The live guard does the same after `--guard-timeout`, which is 600 seconds by default. The conflict and the loop come back about a minute after they clear.

### URL options and keys

Add these to the file URL, joined with `&` (for example `village-preview.html?cam=pano&theme=night`):

| Option | Effect |
| :--- | :--- |
| `?theme=night` | Start in Night mode |
| `?villages=3` | Start with three neighbour villages |
| `?cam=top`, `street`, `pano`, `follow` or `cinematic` | Start in that view (`pano` is the 360° View) |
| `?view=agents` | Open the Agents tab |

| Keys | Action |
| :--- | :--- |
| `V` / `C` / `R` / `F` | Next view / Cinematic / Rotate (Turn 90° in the 360° View) / Full screen |
| `+` `-` `0` | Zoom in, zoom out, reset |
| `Esc` | Closes the card, then the 360° View, then full screen |
| `W` `S`, `A` `D`, `Page Up` `Page Down`, `N` | In the 360° View: walk, turn, tilt, face north |

If your system asks for reduced motion, robots snap into place, the emotes are hidden and nothing spins.

### How this compares with the live app

The preview simulates agent controls that the live app (`ultronview serve`) has for real:
- spend tracking, through the opt-in `--read-usage` hook or the usage proxy, with the burn pill and heat rings;
- loop and conflict detection, with the alert banner and conflict beams;
- Pause / Resume / Approve / Block and budget caps on builder rows and the card, and the opt-in guard hook that holds calls until you decide;
- the `POST /control/session` actions.

The live app also has features the preview does not show yet: villages that grow from a 9x9 clearing to 21x21, robots that fly to neighbour villages, the Command Composer, and the static 3D showcase (`ultronview export`). See [Cost, loops and conflicts](../README.md#cost-loops-and-conflicts-opt-in-agent-control) and [Command your agents](../README.md#command-your-agents-command-composer).

The preview prices calls with the same per-million-token input and output rates as [`src/pricing.mjs`](../src/pricing.mjs), without cache discounts. Local models cost $0.

### Editing the preview

Keep it to one inline `<script>`: no `type="module"` and no `src`. Build DOM with `createElement` and `textContent` (never `innerHTML`), and write colours as `hsl()` custom properties. Keep the classic robot design in `drawUltronRobot`. [`test/preview.test.ts`](../test/preview.test.ts) checks these rules and compiles the script with `new Function()`.

---

## Sample project with the live server

```bash
npx ultronview demo
```

`ultronview demo` serves this folder in demo mode and opens `http://127.0.0.1:4319` (or the next free port). From a clone of the repository, `node bin/avw.mjs serve --project examples --demo` does the same on port 4319. The live app draws the village in **Realistic 3D** (WebGL) with a **Classic 2D** fallback, and has **Village**, **Agents** and **Fleet** tabs. In demo mode, a scripted session walks the buildings, runs checks and sends sample messages, while reading this folder's tasks and git history.

## Prime unit robots

In the server's Realistic 3D view, every builder is a **Prime unit**: an original heavy android modelled in Blender by [`tools/blender/`](../tools/blender/README.md) and loaded from `public/models/prime_unit.glb`. Its chest core glows in the provider's colour, and its eyes and seams pulse as it works.

![Prime unit robot from the front, three-quarter and back](prime-unit.jpg)

![Prime units at work in the 3D village](prime-village.jpg)

- Open `http://127.0.0.1:4319/?bot=classic` to compare with the earlier procedural robot. That robot is also the fallback if the model cannot load.
- `village-preview.html` keeps drawing its own 2D robots. A browser will not let a page opened from `file://` load the 3D model.
