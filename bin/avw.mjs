#!/usr/bin/env node
// Agent Village CLI (`avw`). One entry point for serving the village, managing hooks, and the message board.
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigOrThrow } from "../src/config.mjs";
import { installHooks } from "../src/install-hooks.mjs";
import { run as runMsg } from "../src/msg.mjs";
import { createVillageServer } from "../src/server.mjs";

const HELP = `Agent Village (avw) — watch any project's AI builders locally.

Usage:
  avw serve  [--project <path>] [--demo] [--port <number>]
  avw hooks  install|remove [--project <path>]
  avw msg    send|inbox|thread [--project <path>] ...
  avw help

Examples:
  avw serve --project ../my-app --demo
  avw hooks install --project ../my-app
  avw hooks remove --project ../my-app
  avw msg inbox --project ../my-app --to coordinator

Options:
  --project <path>   Watched project folder (default: current directory)
  --demo             Loop a scripted demo session (never writes your message log)
  --port <number>    Override port (default: config port, AVW_PORT, or 4319)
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

async function cmdServe(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const projectRoot = await assertProjectDir(readFlag(argv, "project"));
  const demo = argv.includes("--demo");
  const rawPort = readFlag(argv, "port") ?? process.env.AVW_PORT ?? process.env.RF_VILLAGE_PORT;
  let portOverride;
  if (rawPort !== undefined) {
    portOverride = Number(rawPort);
    if (!Number.isInteger(portOverride) || portOverride < 1 || portOverride > 65535) {
      throw new Error("--port must be a whole number from 1 to 65535.");
    }
  }

  const config = await loadConfigOrThrow(projectRoot, { port: portOverride });
  const app = createVillageServer({
    port: portOverride ?? config.port,
    projectRoot,
    demo,
    config,
  });

  let actualPort;
  try {
    actualPort = await app.listen();
  } catch (err) {
    const port = portOverride ?? config.port;
    console.error(
      `Agent Village could not start on port ${port}: ${err?.code ?? err}. Pass --port <number> or set AVW_PORT.`,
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

async function cmdHooks(argv) {
  const action = argv[0];
  if (!action || action === "--help" || action === "-h") {
    console.log(
      "Usage:\n  avw hooks install --project <path>\n  avw hooks remove --project <path>",
    );
    return action ? 0 : 1;
  }
  if (action !== "install" && action !== "remove") {
    throw new Error(`Unknown hooks subcommand "${action}". Use "install" or "remove".`);
  }
  const projectRoot = await assertProjectDir(readFlag(argv.slice(1), "project"));
  const remove = action === "remove";
  const r = await installHooks(projectRoot, { remove });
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

export async function main(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(HELP);
    return 0;
  }
  if (cmd === "serve") return cmdServe(argv.slice(1));
  if (cmd === "hooks") return cmdHooks(argv.slice(1));
  if (cmd === "msg") return runMsg(argv.slice(1));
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
