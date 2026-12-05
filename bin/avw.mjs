#!/usr/bin/env node
// UltronView CLI (`ultronview`, and the short `avw`). Watches one project or neighbour villages on
// 127.0.0.1, installs hooks, sends live events, lists running villages, runs the message board and
// the usage proxy, and exports a static 3D showcase for any static host.
import { spawn } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_FILENAME, loadConfigOrThrow } from "../src/config.mjs";
import { GUARD_TIMEOUT, USAGE_LIMITS } from "../src/contract.mjs";
import { isEntryPoint } from "../src/entry.mjs";
import { exportStaticSite, packageVersion } from "../src/export.mjs";
import { sessionFromEnv } from "../src/hook.mjs";
import { checkGuardTimeout, inNpxCache, installHooks } from "../src/install-hooks.mjs";
import {
  findFreePort,
  findInstanceForProject,
  findInstanceForProjects,
  isPortFree,
  listLiveInstances,
  neighborTarget,
  portFromEnv,
  probeServer,
  projectKey,
  registeredKeys,
  stateMatchesExactProjects,
} from "../src/instances.mjs";
import { run as runMsg } from "../src/msg.mjs";
import { MODEL_PRICING, mergePricing, PRICING_AS_OF } from "../src/pricing.mjs";
import {
  createUsageProxy,
  createVillageClient,
  DEFAULT_PROXY_PORT,
  DEFAULT_UPSTREAMS,
} from "../src/proxy.mjs";
import { createVillageServer } from "../src/server.mjs";

const SELF_PATH = fileURLToPath(import.meta.url);
const NORMALIZED_SELF = SELF_PATH.split(path.sep).join("/");
const EXAMPLES_DIR = path.resolve(path.dirname(SELF_PATH), "..", "examples");
/** How printed hints call this CLI: through npx when it runs from npx's download cache. */
const CLI = inNpxCache(SELF_PATH) ? "npx ultronview" : "ultronview";

const HELP = `UltronView: watch your AI coding agents build your project in a local 3D village, and
export a static 3D showcase of it. "avw" is a short name for the same command.

Usage:
  ultronview             Watch this folder (serve --project . --port auto --open); --no-open keeps
                         the browser closed
  ultronview demo        [--project <path>] [--port <number|auto>] [--no-open]
  ultronview quickstart  [--dir <path>] [--port <number|auto>] [--proxy-port <n>] [--budget <usd>] [--no-open]
  ultronview serve       [--project <path> ...] [--projects <p1,p2>] [--demo] [--port <number|auto>] [--background] [--open]
  ultronview export      [--project <path> ...] [--projects <p1,p2>] [--out <dir>] [--demo]
  ultronview ensure      [--project <path> ...] [--projects <p1,p2>] [--port <number|auto>]
  ultronview list
  ultronview hooks       install|remove [--project <path>] [--autostart] [--guard [--guard-timeout <sec>]] [--read-usage]
  ultronview proxy       [--port 4320] [--budget <usd>] [--daily-budget <usd>] [--max-rpm <n>] [--project <path>]
  ultronview emit        --project <path> --provider <name> --event <PreToolUse|...> [--tool <tool>] [--path <file>] [--session <id>]
  ultronview msg         send|inbox|thread [--project <path>] ...
  ultronview prompt      [--project <path> ...] [--projects <p1,p2>] [--separate] [--global | --npx]
  ultronview help | --version

Examples:
  npx ultronview demo
  npx ultronview
  npx ultronview export --out dist
  ultronview quickstart --dir ../my-app
  ultronview serve --project ../my-app --demo
  ultronview serve --project ../api --project ../web --demo
  ultronview export --project ../my-app --demo --out ../my-app/dist
  ultronview ensure --project ../api --port auto
  ultronview list
  ultronview hooks install --project ../my-app --autostart
  ultronview hooks install --project ../my-app --guard --read-usage
  ultronview proxy --project ../my-app --budget 5 --daily-budget 25 --max-rpm 60
  ultronview emit --project ../my-app --provider chatgpt --event PreToolUse --tool Edit --path src/app.ts
  ultronview emit --project ../web --provider chatgpt --event PreToolUse --tool Edit --path ../api/src/auth.ts
  ultronview prompt --project ../api --project ../web

Options:
  --project <path>    Watched project folder; pass multiple times to combine neighbour villages
  --projects <list>   Comma-separated project folders to combine as neighbour villages
  --demo              Loop a scripted demo session (never writes your message log). With export,
                      the snapshot shows the demo's robots at work
  --port <num|auto>   Port number or "auto" to pick the next free localhost port (default: 4319,
                      or ULTRONVIEW_PORT / AVW_PORT when set)
  --out <dir>         With export, the folder to write (default: dist): new, empty, or an earlier export
  --background        Start serve detached in the background and exit
  --autostart         With hooks install, start UltronView automatically on SessionStart
  --guard             With hooks install, make PreToolUse wait while a session is paused, over its
                      budget, or held for a loop / conflict, until you press Approve or Block
  --guard-timeout <s> Seconds a held tool call waits before it is blocked (default 600, 10-3600)
  --read-usage        With hooks install, add up token usage from the Claude Code transcript
                      (numbers and model names only)
  --separate          With prompt, generate separate per-project localhost prompts
  --global            With prompt, use the installed "ultronview" command instead of this file's path
  --npx               With prompt, use "npx ultronview"
  --open              With serve, open the village in your browser once it is up
  --path <file>       With emit, the file being worked on. A file in a neighbour village that the
                      same server shows makes the robot fly over to work there
  --session <id>      With emit, the session (default: AVW_SESSION in a run the village started,
                      else one per provider and project). The same session reporting from a
                      neighbour village flies its robot over there

Run "ultronview proxy --help" for the usage proxy options, and "ultronview export --help" for
static showcase exports.
`;

const PROXY_HELP = `ultronview proxy: opt-in local usage proxy for model APIs (127.0.0.1 only).

Requests and responses pass through unchanged. The proxy reads only the numeric usage and model of
each response, sends those numbers to UltronView, and answers HTTP 429 when a cap is reached.
Prompts, completions, headers and API keys are never stored, logged, or sent to the village.

Usage:
  ultronview proxy [--port 4320] [--budget <usd>] [--daily-budget <usd>] [--max-rpm <n>]
                   [--project <path>] [--village-port <n>] [--pricing <file.json>]
                   [--anthropic-upstream <url>] [--openai-upstream <url>]

Then point your tools at it:
  ANTHROPIC_BASE_URL=http://127.0.0.1:4320/anthropic
  OPENAI_BASE_URL=http://127.0.0.1:4320/openai/v1

Options:
  --budget <usd>        Stop a session's API calls once it has spent this much
  --daily-budget <usd>  Stop all API calls once this much is spent today (local time)
  --max-rpm <n>         Runaway-loop kill switch: at most n calls per session per minute
  --project <path>      Project whose village receives usage (default: current folder)
  --village-port <n>    Village port (default: the running village for --project, else its config)
  --pricing <file>      JSON price overrides: { "<model>": { "input": 3, "output": 15 } } (USD per 1M tokens)
  --anthropic-upstream  Anthropic API base (default ${DEFAULT_UPSTREAMS.anthropic})
  --openai-upstream     OpenAI API base (default ${DEFAULT_UPSTREAMS.openai})

Sessions: send the header "x-avw-session: <id>" to label a session (Claude Code:
ANTHROPIC_CUSTOM_HEADERS="x-avw-session: myrun1"). Use either the proxy or "hooks install
--read-usage" for a given agent, not both, or its spend is counted twice.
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

function readFlagAll(argv, name) {
  const values = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === `--${name}`) {
      const val = argv[i + 1];
      if (val === undefined) throw new Error(`--${name} needs a value.`);
      values.push(val);
      i += 1;
    } else if (a.startsWith(`--${name}=`)) {
      values.push(a.slice(name.length + 3));
    }
  }
  return values;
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

async function resolveProjectDirs(argv) {
  const rawList = [];
  for (const p of readFlagAll(argv, "project")) rawList.push(p);
  for (const csv of readFlagAll(argv, "projects")) {
    for (const part of csv.split(",")) {
      const trimmed = part.trim();
      if (trimmed) rawList.push(trimmed);
    }
  }
  if (rawList.length === 0) return [await assertProjectDir(undefined)];
  const dirs = [];
  const seen = new Set();
  for (const item of rawList) {
    const dir = await assertProjectDir(item);
    const key = projectKey(dir);
    if (!seen.has(key)) {
      seen.add(key);
      dirs.push(dir);
    }
  }
  return dirs;
}

function parsePortOverride(argv) {
  const rawPort = readFlag(argv, "port") ?? portFromEnv(process.env);
  if (rawPort === undefined) return { mode: "unset", port: undefined };
  if (String(rawPort).toLowerCase() === "auto") return { mode: "auto", port: undefined };
  const p = Number(rawPort);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    throw new Error('--port must be a whole number from 1 to 65535, or "auto".');
  }
  return { mode: "fixed", port: p };
}

async function isServerAlive(port) {
  return Boolean(await probeServer(port, 800));
}

async function spawnBackgroundServe(projectDirs, port, demo = false) {
  const args = [SELF_PATH, "serve"];
  for (const dir of projectDirs) args.push("--project", dir);
  args.push("--port", String(port));
  if (demo) args.push("--demo");
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    if (await isServerAlive(port)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function loadPrimaryAndExpand(projectDirs, fixedPort) {
  const primaryConfig = await loadConfigOrThrow(projectDirs[0], { port: fixedPort });
  if (projectDirs.length === 1 && primaryConfig.neighbors?.length) {
    const expanded = [projectDirs[0]];
    const seen = new Set([projectKey(projectDirs[0])]);
    for (const n of primaryConfig.neighbors) {
      const dir = await assertProjectDir(n.root);
      const k = projectKey(dir);
      if (!seen.has(k)) {
        seen.add(k);
        expanded.push(dir);
      }
    }
    return { primaryConfig, dirs: expanded };
  }
  return { primaryConfig, dirs: projectDirs };
}

async function cmdServe(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const rawDirs = await resolveProjectDirs(argv);
  const demo = argv.includes("--demo");
  const portSpec = parsePortOverride(argv);
  const { primaryConfig, dirs } = await loadPrimaryAndExpand(rawDirs, portSpec.port);

  const targetPort =
    portSpec.mode === "auto"
      ? await findFreePort(primaryConfig.port || 4319)
      : (portSpec.port ?? primaryConfig.port);

  if (argv.includes("--background")) {
    const ok = await spawnBackgroundServe(dirs, targetPort, demo);
    console.log(
      ok
        ? `UltronView (${primaryConfig.projectName}) started in background on http://127.0.0.1:${targetPort}`
        : `Started background process for http://127.0.0.1:${targetPort} (warming up).`,
    );
    return 0;
  }

  const app = createVillageServer({
    port: targetPort,
    projectRoot: dirs[0],
    projects: dirs.length > 1 ? dirs : undefined,
    demo,
    config: dirs.length === 1 ? primaryConfig : undefined,
    register: true,
  });

  let actualPort;
  try {
    actualPort = await app.listen();
  } catch (err) {
    console.error(
      `UltronView could not start on port ${targetPort}: ${err?.code ?? err}. Pass --port <number>, --port auto, or set ULTRONVIEW_PORT.`,
    );
    return 1;
  }

  const label = app.getState().projectName;
  const url = `http://127.0.0.1:${actualPort}`;
  // One write, so the reminder always arrives with the address.
  console.log(
    `UltronView (${label}) on ${url} (Ctrl+C to stop)${demo ? " [demo]" : ""}\n` +
      "Keep this window open: the village runs only while this command does.",
  );
  if (argv.includes("--open")) openUrl(url);
  if (dirs.length > 1) {
    console.log(
      `Combined neighbour villages (${dirs.length}): ${app
        .getVillages()
        .map((v) => v.name)
        .join(", ")}`,
    );
  }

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
  const rawDirs = await resolveProjectDirs(argv);
  const portSpec = parsePortOverride(argv);
  const { primaryConfig, dirs } = await loadPrimaryAndExpand(rawDirs, portSpec.port);

  if (portSpec.mode !== "fixed") {
    const existing = await findInstanceForProjects(dirs);
    if (existing) {
      console.log(
        `UltronView (${existing.state.projectName}) is already running on http://127.0.0.1:${existing.port}`,
      );
      return 0;
    }
  }

  const preferredPort = portSpec.port ?? primaryConfig.port ?? 4319;
  const atPreferred = await probeServer(preferredPort, 600);
  if (atPreferred) {
    if (stateMatchesExactProjects(atPreferred, dirs)) {
      console.log(
        `UltronView (${atPreferred.projectName}) is already running on http://127.0.0.1:${preferredPort}`,
      );
      return 0;
    }
    if (portSpec.mode === "fixed") {
      console.error(
        `Port ${preferredPort} is already serving a different UltronView (${atPreferred.projectName ?? "unknown"}). Pass --port auto or another --port.`,
      );
      return 1;
    }
  }

  let port = preferredPort;
  if (portSpec.mode === "auto" || atPreferred || !(await isPortFree(preferredPort))) {
    if (portSpec.mode === "fixed") {
      console.error(`Port ${preferredPort} is already in use by another process.`);
      return 1;
    }
    port = await findFreePort(preferredPort + 1);
  }

  const ok = await spawnBackgroundServe(dirs, port, argv.includes("--demo"));
  if (!ok) {
    console.error(`Could not confirm UltronView started on http://127.0.0.1:${port}.`);
    return 1;
  }
  const title =
    dirs.length > 1
      ? `${primaryConfig.projectName} + ${dirs.length - 1} ${dirs.length === 2 ? "neighbor" : "neighbors"}`
      : primaryConfig.projectName;
  console.log(`UltronView (${title}) started on http://127.0.0.1:${port}`);
  return 0;
}

async function cmdList() {
  const live = await listLiveInstances();
  if (live.length === 0) {
    console.log("No running UltronView servers found.");
    return 0;
  }
  for (const item of live) {
    const names = (item.projects ?? []).map((p) => p.name).join(", ") || item.state.projectName;
    console.log(`http://127.0.0.1:${item.port}  [${names}]`);
  }
  return 0;
}

async function cmdHooks(argv) {
  const action = argv[0];
  if (!action || action === "--help" || action === "-h") {
    console.log(
      `Usage:\n  ${CLI} hooks install --project <path> [--autostart] [--guard [--guard-timeout <sec>]] [--read-usage]\n  ${CLI} hooks remove --project <path>`,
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
  const guard = rest.includes("--guard");
  const rawTimeout = readFlag(rest, "guard-timeout");
  if (rawTimeout !== undefined && !guard) {
    throw new Error("--guard-timeout only applies with --guard.");
  }
  const guardTimeout =
    rawTimeout === undefined ? GUARD_TIMEOUT.default : checkGuardTimeout(rawTimeout);
  const readUsage = rest.includes("--read-usage");
  const r = await installHooks(projectRoot, { remove, autostart, guard, guardTimeout, readUsage });
  if (remove) {
    console.log(
      r.removed.length
        ? `Removed UltronView hooks for ${r.removed.length} events from ${r.file}.`
        : "No UltronView hooks were found. Nothing changed.",
    );
    console.log("Restart Claude Code to stop sending events.");
  } else {
    if (r.added.length) {
      console.log(`Added UltronView hooks for ${r.added.length} events to ${r.file}.`);
      if (r.unchanged.length) console.log(`${r.unchanged.length} were already there.`);
    } else {
      console.log("UltronView hooks were already set up. Nothing changed.");
    }
    console.log(`Hook target: ${r.hookCommand}`);
    if (r.guard) {
      console.log(
        `Guard mode: PreToolUse now waits (up to ${r.guardTimeout}s) while a session is paused, over budget, or held for a loop or conflict. Approve or Block it in the village.`,
      );
    }
    if (r.readUsage) {
      console.log(
        "Usage reading: token counts and model names are read from the Claude Code transcript (never its text).",
      );
    }
    console.log("Your other settings were kept. .claude/settings.json was not touched.");
    if (inNpxCache()) console.log(NPX_HOOKS_NOTE);
    console.log(
      `Restart Claude Code to load hooks, then run: ${CLI} serve --project ${projectRoot}`,
    );
  }
  return 0;
}

/** Printed when the hooks just written run UltronView from npx's download cache. */
const NPX_HOOKS_NOTE = `Note: these hooks run UltronView from npx's download cache, which npm can clear at any time.
For hooks that keep working, install it once with "npm install -g ultronview", then run this
command again as "ultronview" instead of "npx ultronview".`;

function parseUsdFlag(argv, name) {
  const raw = readFlag(argv, name);
  if (raw === undefined) return null;
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0 || v > USAGE_LIMITS.maxBudgetUsd) {
    throw new Error(
      `--${name} must be a dollar amount above 0 and up to ${USAGE_LIMITS.maxBudgetUsd}.`,
    );
  }
  return v;
}

function parseWholeFlag(argv, name, { min, max, fallback }) {
  const raw = readFlag(argv, name);
  if (raw === undefined) return fallback;
  const v = Number(raw);
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new Error(`--${name} must be a whole number from ${min} to ${max}.`);
  }
  return v;
}

async function cmdProxy(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(PROXY_HELP);
    return 0;
  }
  const projectRoot = await assertProjectDir(readFlag(argv, "project"));
  const config = await loadConfigOrThrow(projectRoot);
  const port = parseWholeFlag(argv, "port", { min: 1, max: 65535, fallback: DEFAULT_PROXY_PORT });
  const budgetUsd = parseUsdFlag(argv, "budget");
  const dailyBudgetUsd = parseUsdFlag(argv, "daily-budget");
  const maxCallsPerMin = parseWholeFlag(argv, "max-rpm", { min: 1, max: 100_000, fallback: 0 });
  let villagePort = parseWholeFlag(argv, "village-port", { min: 1, max: 65535, fallback: 0 });
  if (!villagePort) {
    const found = await findInstanceForProject(projectRoot);
    villagePort = found?.port ?? config.port ?? 4319;
  }
  let pricing = MODEL_PRICING;
  const pricingFile = readFlag(argv, "pricing");
  if (pricingFile) {
    let raw;
    try {
      raw = JSON.parse(await readFile(path.resolve(pricingFile), "utf8"));
    } catch {
      throw new Error(`Could not read ${pricingFile} as JSON pricing.`);
    }
    const merged = mergePricing(raw);
    for (const e of merged.errors) console.warn(`Pricing: ${e}`);
    pricing = merged.table;
  }
  const upstreams = {
    anthropic: readFlag(argv, "anthropic-upstream") ?? DEFAULT_UPSTREAMS.anthropic,
    openai: readFlag(argv, "openai-upstream") ?? DEFAULT_UPSTREAMS.openai,
  };
  const client = createVillageClient({ port: villagePort, project: projectKey(projectRoot) });
  const proxy = createUsageProxy({
    port,
    budgetUsd,
    dailyBudgetUsd,
    maxCallsPerMin,
    upstreams,
    pricing,
    emit: client.emit,
    holdCheck: client.holdCheck,
  });
  let actual;
  try {
    actual = await proxy.listen();
  } catch (err) {
    console.error(
      `UltronView usage proxy could not start on port ${port}: ${err?.code ?? err}. Pass --port <number>.`,
    );
    return 1;
  }
  const limits = [
    budgetUsd ? `$${budgetUsd.toFixed(2)} per session` : null,
    dailyBudgetUsd ? `$${dailyBudgetUsd.toFixed(2)} per day` : null,
    maxCallsPerMin ? `${maxCallsPerMin} calls per minute per session` : null,
  ].filter(Boolean);
  console.log(`UltronView usage proxy on http://127.0.0.1:${actual} (Ctrl+C to stop)
Point your tools at it (prompts, completions and keys pass straight through and are never sent to the village):
  ANTHROPIC_BASE_URL=http://127.0.0.1:${actual}/anthropic
  OPENAI_BASE_URL=http://127.0.0.1:${actual}/openai/v1
Limits: ${limits.length ? limits.join(" · ") : "none (pass --budget, --daily-budget or --max-rpm)"}
Reporting usage to UltronView on http://127.0.0.1:${villagePort} (${config.projectName}). Prices as of ${PRICING_AS_OF}.`);

  await new Promise((resolve) => {
    const shutdown = () => {
      proxy.close().then(resolve);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
  return 0;
}

async function cmdEmit(argv) {
  const projectRoot = await assertProjectDir(readFlag(argv, "project"));
  const portSpec = parsePortOverride(argv);
  const config = await loadConfigOrThrow(projectRoot, { port: portSpec.port });
  let port = portSpec.port;
  let found = null;
  if (!port) {
    found = await findInstanceForProject(projectRoot);
    port = found?.port ?? config.port;
  }
  const key = projectKey(projectRoot);
  const provider = readFlag(argv, "provider") ?? "custom";
  const event = readFlag(argv, "event") ?? "PreToolUse";
  // Without --session, a run started from the Command Composer reports as the robot the village
  // made for it (AVW_SESSION). Otherwise each project gets its own session per provider: agents
  // in two villages never look like one session working in both (which would fly one robot
  // between them).
  const session =
    readFlag(argv, "session") ??
    sessionFromEnv(process.env) ??
    `${provider.replace(/[^A-Za-z0-9]/g, "").slice(0, 6)}${key.slice(0, 6)}`;
  const tool = readFlag(argv, "tool");
  const file = readFlag(argv, "path");
  const name = readFlag(argv, "name");
  const agentType = readFlag(argv, "agent-type");

  // Only a path inside the project is sent. A file in a neighbour village the same server shows
  // is sent as that village's key and the path inside its root, so the robot flies over there.
  let where = {};
  if (file) {
    const abs = path.resolve(projectRoot, file);
    const rel = path.relative(projectRoot, abs);
    const inside = Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
    const neighbors = found?.keys ?? (await registeredKeys(port));
    const target = neighborTarget(abs, { ownKey: key, neighbors });
    where = {
      path: inside ? rel.split(path.sep).join("/") : "(outside repo)",
      ...(target ? { target } : {}),
    };
  }

  const payload = {
    v: 1,
    event,
    project: key,
    session: session.replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "agent0001",
    provider,
    ...(name ? { name } : {}),
    ...(agentType ? { agentType } : {}),
    ...(tool ? { tool } : {}),
    ...where,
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
  const rawDirs = await resolveProjectDirs(argv);
  const portSpec = parsePortOverride(argv);
  const separate = argv.includes("--separate");
  // --npx and --global name the command the agent runs. Without either, the prompt runs UltronView
  // the way it runs now: through npx from npx's cache, or by this file's path.
  const runner = argv.includes("--npx")
    ? "npx ultronview"
    : argv.includes("--global")
      ? "ultronview"
      : inNpxCache(SELF_PATH)
        ? "npx ultronview"
        : `node "${NORMALIZED_SELF}"`;
  const { primaryConfig, dirs } = await loadPrimaryAndExpand(rawDirs, portSpec.port);
  const basePort = portSpec.port ?? primaryConfig.port ?? 4319;

  if (dirs.length === 1) {
    const projPath = dirs[0].split(path.sep).join("/");
    console.log(`Auto-start prompt (paste into Claude Code, ChatGPT/Codex, Gemini, Cursor, or Antigravity):

Before starting work on ${primaryConfig.projectName}, ensure UltronView is running locally:
1. Check http://127.0.0.1:${basePort}/state; if it is not responding, run in the background:
   ${runner} ensure --project "${projPath}" --port ${portSpec.mode === "fixed" ? basePort : "auto"}
2. As you edit files or run checks, send live status pings when helpful:
   ${runner} emit --project "${projPath}" --provider <your-tool-name> --event PreToolUse --tool Edit --path <relative-file>
3. Keep http://127.0.0.1:${basePort} open in the browser to watch the live 3D village.`);
    return 0;
  }

  const configs = await Promise.all(dirs.map((d) => loadConfigOrThrow(d)));
  if (separate) {
    const lines = [
      `Multi-project separate localhost auto-start prompt (${dirs.length} independent villages):`,
      "",
      "Start a dedicated localhost UltronView server for each project:",
    ];
    dirs.forEach((d, idx) => {
      const p = d.split(path.sep).join("/");
      const port = basePort + idx;
      lines.push(
        `- ${configs[idx].projectName} (http://127.0.0.1:${port}): ${runner} ensure --project "${p}" --port ${port}`,
      );
    });
    lines.push("", "When editing files in a project, emit events to that project's folder:");
    dirs.forEach((d, idx) => {
      const p = d.split(path.sep).join("/");
      const port = basePort + idx;
      lines.push(
        `- ${configs[idx].projectName}: ${runner} emit --project "${p}" --port ${port} --provider <your-tool-name> --event PreToolUse --tool Edit --path <relative-file>`,
      );
    });
    console.log(lines.join("\n"));
    return 0;
  }

  const projectFlags = dirs.map((d) => `--project "${d.split(path.sep).join("/")}"`).join(" ");
  const names = configs.map((c) => c.projectName).join(", ");
  console.log(`Combined neighbour-villages auto-start prompt (${names}):

Before starting work across [${names}], ensure the combined UltronView neighborhood is running locally:
1. Check http://127.0.0.1:${basePort}/state; if down or missing projects, run:
   ${runner} ensure ${projectFlags} --port ${basePort}
2. Whenever you edit files or run checks in any project, emit events targeting that project folder:
   ${runner} emit --project "<project-folder-path>" --port ${basePort} --provider <your-tool-name> --event PreToolUse --tool Edit --path <relative-file>
3. Open http://127.0.0.1:${basePort} in the browser to watch all neighbour villages live in 3D.`);
  return 0;
}

/** Open a local village URL in the default browser. Best effort: the URL is always printed too. */
function openUrl(url) {
  // Only ever a loopback village URL, so nothing in it can reach a shell command line.
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(url)) return;
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd.exe", ["/d", "/c", "start", "", url]]
      : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* no browser launcher: the printed URL is enough */
  }
}

async function cmdDemo(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const args = ["--project", readFlag(argv, "project") ?? EXAMPLES_DIR, "--demo"];
  args.push("--port", readFlag(argv, "port") ?? "auto");
  if (!argv.includes("--no-open")) args.push("--open");
  return cmdServe(args);
}

const QUICKSTART_HELP = `ultronview quickstart: set up UltronView for one project in one step.

Usage:
  ultronview quickstart [--dir <path>] [--port <number|auto>] [--proxy-port <n>] [--budget <usd>]
                        [--daily-budget <usd>] [--max-rpm <n>] [--no-open]

It writes ${CONFIG_FILENAME} if the folder has none, installs the Claude Code hooks
(--guard --read-usage), starts the village on 127.0.0.1 and the usage proxy, opens the browser,
and prints the base URL settings for PowerShell and bash. Ctrl+C stops both.
`;

async function fileExists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function cmdQuickstart(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(QUICKSTART_HELP);
    return 0;
  }
  const projectRoot = await assertProjectDir(readFlag(argv, "dir") ?? readFlag(argv, "project"));
  const budgetUsd = parseUsdFlag(argv, "budget");
  const dailyBudgetUsd = parseUsdFlag(argv, "daily-budget");
  const maxCallsPerMin = parseWholeFlag(argv, "max-rpm", { min: 1, max: 100_000, fallback: 0 });
  const proxyPortFlag = parseWholeFlag(argv, "proxy-port", { min: 1, max: 65535, fallback: 0 });
  const portSpec = parsePortOverride(argv);

  // 1. A starter config, only when the project has none.
  const configFile = path.join(projectRoot, CONFIG_FILENAME);
  let createdConfig = false;
  if (!(await fileExists(configFile))) {
    const defaults = await loadConfigOrThrow(projectRoot);
    const starter = { projectName: defaults.projectName, growth: "auto" };
    await writeFile(configFile, `${JSON.stringify(starter, null, 2)}\n`, { flag: "wx" });
    createdConfig = true;
  }
  const config = await loadConfigOrThrow(projectRoot, { port: portSpec.port });

  // 2. Claude Code hooks: guarded tool calls and transcript usage.
  const hooks = await installHooks(projectRoot, {
    guard: true,
    guardTimeout: GUARD_TIMEOUT.default,
    readUsage: true,
  });

  // 3. The village: reuse one already serving this project, or start it here.
  let app = null;
  let villagePort;
  const running = portSpec.mode === "fixed" ? null : await findInstanceForProject(projectRoot);
  if (running) {
    villagePort = running.port;
  } else {
    const wanted =
      portSpec.mode === "fixed" ? portSpec.port : await findFreePort(config.port || 4319);
    app = createVillageServer({ port: wanted, projectRoot, config, register: true });
    try {
      villagePort = await app.listen();
    } catch (err) {
      console.error(
        `UltronView could not start on port ${wanted}: ${err?.code ?? err}. Pass --port <number> or --port auto.`,
      );
      return 1;
    }
  }

  // 4. The usage proxy, reporting to that village.
  const client = createVillageClient({ port: villagePort, project: projectKey(projectRoot) });
  const proxy = createUsageProxy({
    port: proxyPortFlag || (await findFreePort(DEFAULT_PROXY_PORT)),
    budgetUsd,
    dailyBudgetUsd,
    maxCallsPerMin,
    upstreams: DEFAULT_UPSTREAMS,
    pricing: MODEL_PRICING,
    emit: client.emit,
    holdCheck: client.holdCheck,
  });
  let proxyPort;
  try {
    proxyPort = await proxy.listen();
  } catch (err) {
    await app?.close();
    console.error(
      `The usage proxy could not start: ${err?.code ?? err}. Pass --proxy-port <number>.`,
    );
    return 1;
  }

  const url = `http://127.0.0.1:${villagePort}`;
  const base = `http://127.0.0.1:${proxyPort}`;
  const limits = [
    budgetUsd ? `$${budgetUsd.toFixed(2)} per session` : null,
    dailyBudgetUsd ? `$${dailyBudgetUsd.toFixed(2)} per day` : null,
    maxCallsPerMin ? `${maxCallsPerMin} calls per minute per session` : null,
  ].filter(Boolean);
  console.log(`UltronView is running for ${config.projectName}.
  Village:      ${url}${running ? " (already running)" : ""}
  Usage proxy:  ${base}  (limits: ${limits.length ? limits.join(" · ") : "none; add --budget, --daily-budget or --max-rpm"})
  Hooks:        ${hooks.added.length ? `guard + usage added to ${hooks.file}` : `already set up in ${hooks.file}`}
  Config:       ${createdConfig ? `created ${configFile}` : `using ${configFile}`}

Point your agents at the proxy (prompts, completions and API keys pass straight through; only usage
numbers reach the village):

  PowerShell:
    $env:ANTHROPIC_BASE_URL = "${base}/anthropic"
    $env:OPENAI_BASE_URL = "${base}/openai/v1"

  bash / zsh:
    export ANTHROPIC_BASE_URL=${base}/anthropic
    export OPENAI_BASE_URL=${base}/openai/v1

Then restart Claude Code (or your agent) in ${projectRoot} from that shell. When Claude Code goes
through the proxy, its hooks stop reading transcript usage, so spend is never counted twice.
Keep this window open: Ctrl+C stops the village and the proxy.`);
  if (inNpxCache()) console.log(`\n${NPX_HOOKS_NOTE}`);
  if (!argv.includes("--no-open")) openUrl(url);

  await new Promise((resolve) => {
    const shutdown = () => {
      Promise.all([proxy.close(), app?.close()]).then(resolve, resolve);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
  return 0;
}

const EXPORT_HELP = `ultronview export: write a static 3D showcase of your project, for any static host.

Usage:
  ultronview export [--project <path> ...] [--projects <p1,p2>] [--out <dir>] [--demo]

It scans the project the way the live village does, takes one snapshot of the village, and writes
a folder that GitHub Pages, Vercel, Cloudflare Pages or any static host serves as it is: the
village page, the three.js modules it needs (vendor/three/), contract.mjs and state.json.

Options:
  --project <path>   Project folder (default: the current folder). Pass it more than once, or use
                     --projects, to show neighbour villages
  --projects <list>  Comma-separated project folders
  --out <dir>        Folder to write (default: dist). It must be new, empty, or an earlier export
  --demo             Show the demo's robots at work in the snapshot

The showcase is read-only: it has no server, so nothing in it can reach an agent. state.json holds
what the village shows (building names, task counts, the git branch, recent commit subjects and
relative file names), never file contents, prompts, keys or a folder path on your computer. Every
URL in it is relative, so it works at a domain's root or under a sub-path such as
https://<user>.github.io/<repo>/. Open it through a web server (npx serve dist), not as a file.
`;

/** export's options that take a value; every other option it knows is a plain switch. */
const EXPORT_VALUE_FLAGS = ["project", "projects", "out"];
const EXPORT_SWITCHES = new Set(["--demo"]);

/** Refuse any option export does not know, and a value option without its value. */
function checkExportArgs(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (EXPORT_SWITCHES.has(a)) continue;
    const name = EXPORT_VALUE_FLAGS.find((n) => a === `--${n}` || a.startsWith(`--${n}=`));
    if (!name) {
      throw new Error(`Unknown option "${a}" for export. Run "${CLI} export --help" for usage.`);
    }
    if (a === `--${name}`) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`--${name} needs a value.`);
      }
      i += 1;
    } else if (!a.slice(name.length + 3).trim()) {
      throw new Error(`--${name} needs a value.`);
    }
  }
}

function megabytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function cmdExport(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(EXPORT_HELP);
    return 0;
  }
  checkExportArgs(argv);
  const rawDirs = await resolveProjectDirs(argv);
  const { primaryConfig, dirs } = await loadPrimaryAndExpand(rawDirs);
  const out = readFlag(argv, "out") ?? "dist";
  const result = await exportStaticSite({
    dirs,
    config: dirs.length === 1 ? primaryConfig : undefined,
    demo: argv.includes("--demo"),
    out,
  });
  // The folder as you named it, so the hints below work from this same shell.
  const where = `"${out.split(path.sep).join("/")}"`;
  const villages =
    result.villages.length > 1
      ? `${result.villages.length} neighbour villages (${result.villages.join(", ")})`
      : `the ${result.projectName} village`;
  console.log(`Exported a static 3D showcase of ${result.projectName} to ${result.out}
  ${result.files.length} files, ${megabytes(result.bytes)}. state.json is one snapshot of ${villages}${result.demo ? ", with the demo's robots at work" : ""}.

Preview it:        npx serve ${where}
Publish it:
  GitHub Pages     upload the folder with actions/upload-pages-artifact, then actions/deploy-pages
  Vercel           npx vercel deploy ${where} --prod
  Cloudflare Pages npx wrangler pages deploy ${where}`);
  return 0;
}

/**
 * The serve arguments for a bare `ultronview` (no command, or only options): watch the current
 * folder on the next free port and open the browser. --no-open keeps the browser closed; a
 * --project, --projects or --port given (or ULTRONVIEW_PORT / AVW_PORT) is kept.
 * @param {string[]} [argv]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
export function defaultServeArgs(argv = [], env = process.env) {
  const args = argv.filter((a) => a !== "--no-open");
  const has = (name) => args.some((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!has("project") && !has("projects")) args.unshift("--project", ".");
  if (!has("port") && portFromEnv(env) === undefined) args.push("--port", "auto");
  if (!argv.includes("--no-open") && !args.includes("--open")) args.push("--open");
  return args;
}

const COMMANDS = {
  quickstart: cmdQuickstart,
  serve: cmdServe,
  ensure: cmdEnsure,
  demo: cmdDemo,
  export: cmdExport,
  list: cmdList,
  hooks: cmdHooks,
  proxy: cmdProxy,
  emit: cmdEmit,
  msg: runMsg,
  prompt: cmdPrompt,
};

/** License commands of the earlier, paid version: they only print a note now. */
const RETIRED = new Set(["activate", "deactivate", "status"]);

export async function main(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(HELP);
    return 0;
  }
  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    console.log(await packageVersion());
    return 0;
  }
  if (cmd === undefined || cmd.startsWith("-")) return cmdServe(defaultServeArgs(argv));
  if (RETIRED.has(cmd)) {
    console.log(
      `"${cmd}" is no longer needed: UltronView is free and open source (MIT), with no license key. Run "${CLI} help" for the commands.`,
    );
    return 0;
  }
  if (Object.hasOwn(COMMANDS, cmd)) return COMMANDS[cmd](argv.slice(1));
  console.error(`Unknown command "${cmd}". Run "${CLI} help" for usage.`);
  return 1;
}

if (isEntryPoint(import.meta.url)) {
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
