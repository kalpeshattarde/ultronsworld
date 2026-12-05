# Prompt Guide (`PROMPT-GUIDE.md`)

Quick index for copy-paste AI prompts and URL launch options in UltronView (`ultronview`). All full ready-to-paste prompt blocks live in [PROMPTS.md](PROMPTS.md) (included directly in the npm package tarball).

---

## 1. Choose Your Workflow

| Use Case | Prompt / Section in `PROMPTS.md` | Result |
| :--- | :--- | :--- |
| **Single repository** (any AI tool) | [1A. Universal Single-Project Prompt](PROMPTS.md#1a-universal-single-project-prompt) | Boots one localhost server (`--port auto`) & emits live edits |
| **Always-on workspace rule** (`AGENTS.md` / `GEMINI.md`) | [1B. Persistent Workspace Rule](PROMPTS.md#1b-persistent-workspace-rule-agentsmd--geminimd) | Automatically runs `ultronview` on every new coding chat |
| **Claude Code native hooks** | [1C. Claude Code + Auto-Start Hooks Prompt](PROMPTS.md#1c-claude-code--auto-start-hooks-prompt) | Installs `.claude/settings.local.json` with `--autostart` |
| **Local LLMs (Ollama / scripts)** | [1D. Local LLM Prompt](PROMPTS.md#1d-local-llm--ollama--scripted-agent-prompt) | Reports local edits & completions via `--provider local` |
| **Multiple repos (separate URLs)** | [2A](PROMPTS.md#2a-separate-project-wise-auto-port-prompt) & [2B](PROMPTS.md#2b-separate-fixed-port-prompt) | Runs isolated servers on `:4319`, `:4320`, etc. |
| **Multiple repos (combined 3D neighbours)** | [3A](PROMPTS.md#3a-combined-neighbour-villages-hub-prompt), [3B](PROMPTS.md#3b-config-driven-neighborhood-prompt), [3C](PROMPTS.md#3c-multi-agent-squad--neighbour-prompt) | Renders all projects side-by-side on one `127.0.0.1:4319` map |

---

## 2. Generate Customized Prompts from CLI

Generate ready-to-paste prompts pointing to your exact project folders right from the terminal:

```bash
# Single project using npx
npx ultronview prompt --project ../my-app --npx

# Single project using a global install (npm install -g ultronview)
ultronview prompt --project ../my-app --global

# Combined neighbour-villages prompt across multiple folders
npx ultronview prompt --project ../frontend --project ../backend --project ../worker --npx

# Separate per-project prompts with isolated localhost ports
npx ultronview prompt --project ../frontend --project ../backend --separate --npx
```

---

## 3. Useful Viewer URL Parameters

Append these query flags to `http://127.0.0.1:4319`:
- `?cam=orbit|top|street|follow|cinematic` — Initial 3D camera mode
- `?view=village|agents|fleet` — Initial active tab
- `?render=2d` — Classic Canvas 2D mode
- `?theme=night` — Start immediately in Night mode
- `?fullscreen=1` — Distraction-free Village mode
- `?quality=low` / `?links=0` — Reduced post-processing or hidden 3D comm arcs
