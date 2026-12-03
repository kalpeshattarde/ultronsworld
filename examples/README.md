# Example Project & Standalone Preview

This folder contains:

- **[village-preview.html](village-preview.html)** — 100% independent, zero-server HTML preview with dummy Ultron Prime robot agents, 3D Iso / Top-Down / Street / Follow Bot / Cinematic views, 90° rotation, zoom/pan, Day/Night mode, Full screen, adaptive Context themes (Software / Video / Email / AI / Game), interactive `+ Grow Feature` machinery, inline SVG tool icons, in-world agent links & Founder beacon, scrollable **Agents** hierarchy org chart tab, and a 3-neighbour-villages toggle (double-click directly from `file://`).
- **[village-preview.svg](village-preview.svg)** & **[village-neighbors-night.svg](village-neighbors-night.svg)** — Vector previews embedded in the root README.
- `agents-village.config.json` & `TASKS.md` — Minimal sample project (including `"growth": "auto"`) for `avw serve --project examples --demo`.

Try running the full local server (with **Realistic 3D** Ultron Prime WebGL units and **Classic 2D** canvas mode) against this folder:

```bash
node bin/avw.mjs serve --project examples --demo
```

Then open `http://127.0.0.1:4319` in your browser and switch between the **Village** and **Fleet** tabs.
