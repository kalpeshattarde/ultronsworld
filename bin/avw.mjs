#!/usr/bin/env node
// Agent Village CLI (`avw`). One entry point for serving the village, hooks, live emit, auto-start, and message board.
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigOrThrow } from "../src/config.mjs";
import { installHooks } from "../src/install-hooks.mjs";
import { run as runMsg } from "../src/msg.mjs";
import { createVillageServer } from "../src/server.mjs";

const SELF_PATH = fileURLToPath(import.meta.url);
const NORMALIZED_SELF = SELF_PATH.split(path.sep).join("/");

const HELP = `Agent Village (avw) — watch any project's AI builders locally.

Usage:
  avw serve  [--project <path>] [--demo] [--port <number>] [--background]
  avw ensure [--project <path>] [--port <number>]
  avw hooks  install|remove [--project <path>] [--autostart]
  avw emit   --project <path> --provider <name> --event <PreToolUse|...> [--tool <tool>] [--path <rel>]
  avw msg    send|inbox|thread [--project <path>] ...
  avw prompt [--project <path>]
  avw help

Examples:
  avw serve --project ../my-app --demo
  avw ensure --project ../my-app
  avw hooks install --project ../my-app --autostart
  avw emit --project ../my-app --provider chatgpt --event PreToolUse --tool Edit --path src/app.ts
  avw prompt --project ../my-app

Options:
  --project <path>   Watched project folder (default: current directory)
  --demo             Loop a scripted demo session (never writes your message log)
  --port <number>    Override port (default: config port, AVW_PORT, or 4319)
  --background       Start serve detached in the background and exit
  --autostart        With hooks install, start Agent Village automatically on SessionStart
`;

function readFlag(argv, name) {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === `--${name}`) {
      const val = argv[i + 1];
      if (val === undefined) throw new Error(`--${name} needs a value.`);
      return val;
    }
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}

async function assertProjectDir(projectArg) {
  const dir = path.resolve(projectArg ?? process.cwd());
  let info;
  try {
    info = await stat(dir);
  } catch {
    throw new Error(`Project folder does not exist: ${dir}`);
  }
  if (!info.isDirectory()) {
    throw new Error(`Project path is not a folder: ${dir}`);
  }
  return dir;
}

function parsePortOverride(argv) {
  const rawPort = readFlag(argv, "port") ?? process.env.AVW_PORT ?? process.env.RF_VILLAGE_PORT;
  if (rawPort === undefined) return undefined;
  const p = Number(rawPort);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    throw new Error("--port must be a whole number from 1 to 65535.");
  }
  return p;
}

async function isServerAlive(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/state`, {
      signal: AbortSignal.timeout(800),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function spawnBackgroundServe(projectRoot, port, demo = false) {
  const args = [SELF_PATH, "serve", "--project", projectRoot, "--port", String(port)];
  if (demo) args.push("--demo");
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (await isServerAlive(port)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function cmdServe(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const projectRoot = await assertProjectDir(readFlag(argv, "project"));
  const demo = argv.includes("--demo");
  const portOverride = parsePortOverride(argv);
  const config = await loadConfigOrThrow(projectRoot, { port: portOverride });
  const targetPort = portOverride ?? config.port;

  if (argv.includes("--background")) {
    const ok = await spawnBackgroundServe(projectRoot, targetPort, demo);
    console.log(
      ok
        ? `Agent Village (${config.projectName}) started in background on http://127.0.0.1:${targetPort}`
        : `Started background process for http://127.0.0.1:${targetPort} (warming up).`,
    );
    return 0;
  }

  const app = createVillageServer({
    port: targetPort,
    projectRoot,
    demo,
    config,
  });

  let actualPort;
  try {
    actualPort = await app.listen();
  } catch (err) {
    console.error(
      `Agent Village could not start on port ${targetPort}: ${err?.code ?? err}. Pass --port <number> or set AVW_PORT.`,
    );
    return 1;
  }

  console.log(
    `Agent Village (${config.projectName}) on http://127.0.0.1:${actualPort} (Ctrl+C to stop)${demo ? " [demo]" : ""}`,
  );

  await new Promise((resolve) => {
    const shutdown = () => {
      app.close().then(resolve);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
  return 0;
}

async function cmdEnsure(argv) {
  const projectRoot = await assertProjectDir(readFlag(argv, "project"));
  const portOverride = parsePortOverride(argv);
  const config = await loadConfigOrThrow(projectRoot, { port: portOverride });
  const port = portOverride ?? config.port;

  if (await isServerAlive(port)) {
    console.log(
      `Agent Village (${config.projectName}) is already running on http://127.0.0.1:${port}`,
    );
    return 0;
  }
  const ok = await spawnBackgroundServe(projectRoot, port, argv.includes("--demo"));
  if (!ok) {
    console.error(`Could not confirm Agent Village started on http://127.0.0.1:${port}.`);
    return 1;
  }
  console.log(`Agent Village (${config.projectName}) started on http://127.0.0.1:${port}`);
  return 0;
}

async function cmdHooks(argv) {
  const action = argv[0];
  if (!action || action === "--help" || action === "-h") {
    console.log(
      "Usage:\n  avw hooks install --project <path> [--autostart]\n  avw hooks remove --project <path>",
    );
    return action ? 0 : 1;
  }
  if (action !== "install" && action !== "remove") {
    throw new Error(`Unknown hooks subcommand "${action}". Use "install" or "remove".`);
  }
  const rest = argv.slice(1);
  const projectRoot = await assertProjectDir(readFlag(rest, "project"));
  const remove = action === "remove";
  const autostart = rest.includes("--autostart");
  const r = await installHooks(projectRoot, { remove, autostart });
  if (remove) {
    console.log(
      r.removed.length
        ? `Removed Agent Village hooks for ${r.removed.length} events from ${r.file}.`
        : "No Agent Village hooks were found. Nothing changed.",
    );
    console.log("Restart Claude Code to stop sending events.");
  } else {
    if (r.added.length) {
      console.log(`Added Agent Village hooks for ${r.added.length} events to ${r.file}.`);
      if (r.unchanged.length) console.log(`${r.unchanged.length} were already there.`);
    } else {
      console.log("Agent Village hooks were already set up. Nothing changed.");
    }
    console.log(`Hook target: ${r.hookCommand}`);
    console.log("Your other settings were kept. .claude/settings.json was not touched.");
    console.log("Restart Claude Code to load hooks, then run: avw serve --project " + projectRoot);
  }
  return 0;
}

async function cmdEmit(argv) {
  const projectRoot = await assertProjectDir(readFlag(argv, "project"));
  const portOverride = parsePortOverride(argv);
  const config = await loadConfigOrThrow(projectRoot, { port: portOverride });
  const port = portOverride ?? config.port;
  const provider = readFlag(argv, "provider") ?? "custom";
  const event = readFlag(argv, "event") ?? "PreToolUse";
  const session = readFlag(argv, "session") ?? `${provider}0001`;
  const tool = readFlag(argv, "tool");
  const relPath = readFlag(argv, "path");
  const name = readFlag(argv, "name");
  const agentType = readFlag(argv, "agent-type");

  const payload = {
    v: 1,
    event,
    session: session.replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "agent0001",
    provider,
    ...(name ? { name } : {}),
    ...(agentType ? { agentType } : {}),
    ...(tool ? { tool } : {}),
    ...(relPath ? { path: relPath } : {}),
  };
  const res = await fetch(`http://127.0.0.1:${port}/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) {
    console.error(`Failed to send event (${res.status}).`);
    return 1;
  }
  return 0;
}

async function cmdPrompt(argv) {
  const projectRoot = await assertProjectDir(readFlag(argv, "project"));
  const portOverride = parsePortOverride(argv);
  const config = await loadConfigOrThrow(projectRoot, { port: portOverride });
  const port = portOverride ?? config.port;
  const projPath = projectRoot.split(path.sep).join("/");
  console.log(`Auto-start prompt (paste into Claude Code, ChatGPT/Codex, Gemini, Cursor, or Antigravity):

Before starting work on ${config.projectName}, ensure Agent Village is running locally:
1. Check http://127.0.0.1:${port}/state; if it is not responding, run in the background:
   node "${NORMALIZED_SELF}" ensure --project "${projPath}" --port ${port}
2. As you edit files or run checks, send live status pings when helpful:
   node "${NORMALIZED_SELF}" emit --project "${projPath}" --provider <your-tool-name> --event PreToolUse --tool Edit --path <relative-file>
3. Keep http://127.0.0.1:${port} open in the browser to watch the live village.`);
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(HELP);
    return 0;
  }
  if (cmd === "serve") return cmdServe(argv.slice(1));
  if (cmd === "ensure") return cmdEnsure(argv.slice(1));
  if (cmd === "hooks") return cmdHooks(argv.slice(1));
  if (cmd === "emit") return cmdEmit(argv.slice(1));
  if (cmd === "msg") return runMsg(argv.slice(1));
  if (cmd === "prompt") return cmdPrompt(argv.slice(1));
  console.error(`Unknown command "${cmd}". Run "avw help" for usage.`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(err?.message ?? String(err));
      process.exitCode = 1;
    },
  );
}
