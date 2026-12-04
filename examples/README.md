# Example Project & Standalone Preview

This folder contains:

- **[village-preview.html](village-preview.html)** — 100% independent, zero-server HTML preview with dummy Ultron Prime robot agents, 3D Iso / Top-Down / Street / Follow Bot / Cinematic views, 90° rotation, zoom/pan, Day/Night mode, Full screen, adaptive Context themes (Software / Video / Email / AI / Game), interactive `+ Grow Feature` machinery, inline SVG tool icons, in-world agent links & Founder beacon, scrollable **Agents** hierarchy org chart tab, and a 3-neighbour-villages toggle (double-click directly from `file://`).
- **[village-preview.svg](village-preview.svg)** & **[village-neighbors-night.svg](village-neighbors-night.svg)** — Vector previews embedded in the root README.
- **[prime-unit.jpg](prime-unit.jpg)** & **[prime-village.jpg](prime-village.jpg)** — The Prime unit robot (Blender renders) and Prime units at work in the 3D village, shown in the root README.
- `agents-village.config.json` & `TASKS.md` — Minimal sample project (including `"growth": "auto"`) for `avw serve --project examples --demo`.

Try running the full local server (with **Realistic 3D** Prime unit robots and **Classic 2D** canvas mode) against this folder:

```bash
node bin/avw.mjs serve --project examples --demo
```

Then open `http://127.0.0.1:4319` in your browser and switch between the **Village** and **Fleet** tabs.

## Prime unit robots

In the server's Realistic 3D view, every builder is a **Prime unit**: an original heavy android modelled in Blender by [`tools/blender/`](../tools/blender/README.md) and loaded from `public/models/prime_unit.glb`. Its chest core glows in the provider's colour, and its eyes and seams pulse as it works.

![Prime unit robot from the front, three-quarter and back](prime-unit.jpg)

![Prime units at work in the 3D village](prime-village.jpg)

- Open `http://127.0.0.1:4319/?bot=classic` to compare with the earlier procedural robot. That robot is also the fallback if the model cannot load.
- `village-preview.html` keeps drawing its own 2D robots. A browser will not let a page opened from `file://` load the 3D model.
