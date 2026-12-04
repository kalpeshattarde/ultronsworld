#!/usr/bin/env node
// Agent Village CLI (`avw`). Supports single-project or combined neighbour-village servers,
// separate per-project localhost auto-ports, hooks, live emit, instance listing, and message board.
import { spawn } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { CONFIG_FILENAME, loadConfigOrThrow } from "../src/config.mjs";
import { GUARD_TIMEOUT, USAGE_LIMITS } from "../src/contract.mjs";
import { sessionFromEnv } from "../src/hook.mjs";
import { checkGuardTimeout, installHooks } from "../src/install-hooks.mjs";
import {
  findFreePort,
  findInstanceForProject,
  findInstanceForProjects,
  isPortFree,
  listLiveInstances,
  neighborTarget,
  probeServer,
  projectKey,
  registeredKeys,
  stateMatchesExactProjects,
} from "../src/instances.mjs";
import {
  activateLicense,
  deactivateLicense,
  getLicenseStatus,
  inactiveReason,
  LICENSE_NAME,
  unlicensedMessage,
  validateLicense,
} from "../src/license.mjs";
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

const HELP = `Agent Village (avw) — watch any project's AI builders locally.

Usage:
  avw quickstart [--dir <path>] [--port <number|auto>] [--proxy-port <n>] [--budget <usd>] [--no-open]
  avw serve  [--project <path> ...] [--projects <p1,p2>] [--demo] [--port <number|auto>] [--background] [--open]
  avw ensure [--project <path> ...] [--projects <p1,p2>] [--port <number|auto>]
  avw demo   [--project <path>] [--port <number|auto>] [--no-open]
  avw list
  avw hooks  install|remove [--project <path>] [--autostart] [--guard [--guard-timeout <sec>]] [--read-usage]
  avw proxy  [--port 4320] [--budget <usd>] [--daily-budget <usd>] [--max-rpm <n>] [--project <path>]
  avw emit   --project <path> --provider <name> --event <PreToolUse|...> [--tool <tool>] [--path <file>] [--session <id>]
  avw msg    send|inbox|thread [--project <path>] ...
  avw prompt [--project <path> ...] [--projects <p1,p2>] [--separate] [--global]
  avw activate <license-key>    avw deactivate [--local]    avw status [--check]
  avw help

License: ${LICENSE_NAME}. Every command except help, list, activate, deactivate, status and
"hooks remove" needs it. After "avw activate <key>" Agent Village runs fully offline.

Examples:
  avw activate ACME-XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX
  avw quickstart --dir ../my-app
  avw serve --project ../my-app --demo
  avw serve --project ../api --project ../web --demo
  avw ensure --project ../api --port auto
  avw ensure --project ../api --project ../web
  avw list
  avw hooks install --project ../my-app --autostart
  avw hooks install --project ../my-app --guard --read-usage
  avw proxy --project ../my-app --budget 5 --daily-budget 25 --max-rpm 60
  avw emit --project ../my-app --provider chatgpt --event PreToolUse --tool Edit --path src/app.ts
  avw emit --project ../web --provider chatgpt --event PreToolUse --tool Edit --path ../api/src/auth.ts
  avw prompt --project ../api --project ../web

Options:
  --project <path>    Watched project folder; pass multiple times to combine neighbour villages
  --projects <list>   Comma-separated project folders to combine as neighbour villages
  --demo              Loop a scripted demo session (never writes your message log)
  --port <num|auto>   Port number or "auto" to pick the next free localhost port (default: 4319)
  --background        Start serve detached in the background and exit
  --autostart         With hooks install, start Agent Village automatically on SessionStart
  --guard             With hooks install, make PreToolUse wait while a session is paused, over its
                      budget, or held for a loop / conflict, until you press Approve or Block
  --guard-timeout <s> Seconds a held tool call waits before it is blocked (default 600, 10-3600)
  --read-usage        With hooks install, add up token usage from the Claude Code transcript
                      (numbers and model names only)
  --separate          With prompt, generate separate per-project localhost prompts
  --global            With prompt, use the installed "avw" command instead of this file's path
                      (--npx is an older name for the same thing)
  --open              With serve, open the village in your browser once it is up
  --path <file>       With emit, the file being worked on. A file in a neighbour village that the
                      same server shows makes the robot fly over to work there
  --session <id>      With emit, the session (default: AVW_SESSION in a run the village started,
                      else one per provider and project). The same session reporting from a
                      neighbour village flies its robot over there

Run "avw proxy --help" for the usage proxy options.
`;

const PROXY_HELP = `avw proxy — opt-in local usage proxy for model APIs (127.0.0.1 only).

Requests and responses pass through unchanged. The proxy reads only the numeric usage and model of
each response, sends those numbers to Agent Village, and answers HTTP 429 when a cap is reached.
Prompts, completions, headers and API keys are never stored, logged, or sent to the village.

Usage:
  avw proxy [--port 4320] [--budget <usd>] [--daily-budget <usd>] [--max-rpm <n>]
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
  const rawPort = readFlag(argv, "port") ?? process.env.AVW_PORT ?? process.env.RF_VILLAGE_PORT;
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
        ? `Agent Village (${primaryConfig.projectName}) started in background on http://127.0.0.1:${targetPort}`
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
      `Agent Village could not start on port ${targetPort}: ${err?.code ?? err}. Pass --port <number>, --port auto, or set AVW_PORT.`,
    );
    return 1;
  }

  const label = app.getState().projectName;
  const url = `http://127.0.0.1:${actualPort}`;
  console.log(`Agent Village (${label}) on ${url} (Ctrl+C to stop)${demo ? " [demo]" : ""}`);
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
        `Agent Village (${existing.state.projectName}) is already running on http://127.0.0.1:${existing.port}`,
      );
      return 0;
    }
  }

  const preferredPort = portSpec.port ?? primaryConfig.port ?? 4319;
  const atPreferred = await probeServer(preferredPort, 600);
  if (atPreferred) {
    if (stateMatchesExactProjects(atPreferred, dirs)) {
      console.log(
        `Agent Village (${atPreferred.projectName}) is already running on http://127.0.0.1:${preferredPort}`,
      );
      return 0;
    }
    if (portSpec.mode === "fixed") {
      console.error(
        `Port ${preferredPort} is already serving a different Agent Village (${atPreferred.projectName ?? "unknown"}). Pass --port auto or another --port.`,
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
    console.error(`Could not confirm Agent Village started on http://127.0.0.1:${port}.`);
    return 1;
  }
  const title =
    dirs.length > 1
      ? `${primaryConfig.projectName} + ${dirs.length - 1} ${dirs.length === 2 ? "neighbor" : "neighbors"}`
      : primaryConfig.projectName;
  console.log(`Agent Village (${title}) started on http://127.0.0.1:${port}`);
  return 0;
}

async function cmdList() {
  const live = await listLiveInstances();
  if (live.length === 0) {
    console.log("No running Agent Village servers found.");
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
      "Usage:\n  avw hooks install --project <path> [--autostart] [--guard [--guard-timeout <sec>]] [--read-usage]\n  avw hooks remove --project <path>",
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
    console.log("Restart Claude Code to load hooks, then run: avw serve --project " + projectRoot);
  }
  return 0;
}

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
      `Agent Village usage proxy could not start on port ${port}: ${err?.code ?? err}. Pass --port <number>.`,
    );
    return 1;
  }
  const limits = [
    budgetUsd ? `$${budgetUsd.toFixed(2)} per session` : null,
    dailyBudgetUsd ? `$${dailyBudgetUsd.toFixed(2)} per day` : null,
    maxCallsPerMin ? `${maxCallsPerMin} calls per minute per session` : null,
  ].filter(Boolean);
  console.log(`Agent Village usage proxy on http://127.0.0.1:${actual} (Ctrl+C to stop)
Point your tools at it (prompts, completions and keys pass straight through and are never sent to the village):
  ANTHROPIC_BASE_URL=http://127.0.0.1:${actual}/anthropic
  OPENAI_BASE_URL=http://127.0.0.1:${actual}/openai/v1
Limits: ${limits.length ? limits.join(" · ") : "none (pass --budget, --daily-budget or --max-rpm)"}
Reporting usage to Agent Village on http://127.0.0.1:${villagePort} (${config.projectName}). Prices as of ${PRICING_AS_OF}.`);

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
  // The product is installed from its private repository, never fetched from a public registry.
  const useGlobal = argv.includes("--global") || argv.includes("--npx");
  const runner = useGlobal ? "avw" : `node "${NORMALIZED_SELF}"`;
  const { primaryConfig, dirs } = await loadPrimaryAndExpand(rawDirs, portSpec.port);
  const basePort = portSpec.port ?? primaryConfig.port ?? 4319;

  if (dirs.length === 1) {
    const projPath = dirs[0].split(path.sep).join("/");
    console.log(`Auto-start prompt (paste into Claude Code, ChatGPT/Codex, Gemini, Cursor, or Antigravity):

Before starting work on ${primaryConfig.projectName}, ensure Agent Village is running locally:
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
      "Start a dedicated localhost Agent Village server for each project:",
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

Before starting work across [${names}], ensure the combined Agent Village neighborhood is running locally:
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

const QUICKSTART_HELP = `avw quickstart — set up Agent Village for one project in one step.

Usage:
  avw quickstart [--dir <path>] [--port <number|auto>] [--proxy-port <n>] [--budget <usd>]
                 [--daily-budget <usd>] [--max-rpm <n>] [--no-open]

It checks your license, writes ${CONFIG_FILENAME} if the folder has none, installs the Claude Code
hooks (--guard --read-usage), starts the village on 127.0.0.1 and the usage proxy, opens the
browser, and prints the base URL settings for PowerShell and bash. Ctrl+C stops both.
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
        `Agent Village could not start on port ${wanted}: ${err?.code ?? err}. Pass --port <number> or --port auto.`,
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
  console.log(`Agent Village is running for ${config.projectName}.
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

async function readKeyFromStdin() {
  if (process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await new Promise((resolve) => rl.question("Paste your license key: ", resolve));
    } finally {
      rl.close();
    }
  }
  let data = "";
  for await (const chunk of process.stdin) {
    data += chunk;
    if (data.length > 4096) break;
  }
  return data.split(/\r?\n/)[0] ?? "";
}

async function cmdActivate(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: avw activate <license-key>   (or pipe the key in on stdin)");
    return 0;
  }
  const keyArg = argv.find((a) => !a.startsWith("--"));
  const result = await activateLicense(keyArg ?? (await readKeyFromStdin()));
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  if (result.already) {
    console.log(`${LICENSE_NAME} is already active on this machine (${result.maskedKey}).`);
    return 0;
  }
  console.log(`Activated ${LICENSE_NAME} (${result.maskedKey}) on ${result.label}.
Saved in ${result.file}. Agent Village now runs fully offline.
Next: avw quickstart --dir <your-project>`);
  return 0;
}

async function cmdDeactivate(argv) {
  const result = await deactivateLicense({ localOnly: argv.includes("--local") });
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  if (!result.removed) console.log("No license is activated on this machine. Nothing changed.");
  else if (!result.maskedKey) console.log("Removed an unreadable license file.");
  else if (result.local) {
    console.log(
      `Forgot the license (${result.maskedKey}) on this machine. Free its activation in your Polar customer portal.`,
    );
  } else {
    console.log(
      `Deactivated this machine (${result.maskedKey}). You can activate the key on another machine now.`,
    );
  }
  return 0;
}

const day = (iso) => (typeof iso === "string" ? iso.slice(0, 10) : "unknown");

async function cmdStatus(argv) {
  let status;
  if (argv.includes("--check")) {
    const result = await validateLicense();
    if (!result.ok) {
      console.error(result.error);
      return 1;
    }
    if (result.offline) console.log("Polar could not be reached; showing the saved license.");
    status = result.status;
  } else {
    status = await getLicenseStatus();
  }
  if (!status.active) {
    console.log(unlicensedMessage(status));
    return 1;
  }
  if (status.source === "env") {
    console.log(`${LICENSE_NAME}: active (AVW_PRO=1 developer override).`);
    return 0;
  }
  console.log(`${LICENSE_NAME}: active on this machine${status.sandbox ? " (Polar sandbox)" : ""}.
  Key:        ${status.maskedKey}
  Activated:  ${day(status.activatedAt)}${status.label ? ` on ${status.label}` : ""}
  Checked:    ${day(status.validatedAt)} with Polar
  Saved in:   ${status.file}
It works offline. Run "avw status --check" to confirm it with Polar.`);
  return 0;
}

/** Commands that need an activated license (help for each still prints without one). */
const LICENSED = {
  quickstart: cmdQuickstart,
  serve: cmdServe,
  ensure: cmdEnsure,
  demo: cmdDemo,
  hooks: cmdHooks,
  proxy: cmdProxy,
  emit: cmdEmit,
  msg: runMsg,
  prompt: cmdPrompt,
};

async function licensed(cmd, rest) {
  if (rest.includes("--help") || rest.includes("-h")) return true;
  // Removing hooks always works, so you can uninstall without a license.
  if (cmd === "hooks" && rest[0] !== "install") return true;
  const status = await getLicenseStatus();
  if (status.active) return true;
  console.error(unlicensedMessage(status));
  return false;
}

export async function main(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  const rest = argv.slice(1);
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(HELP);
    return 0;
  }
  if (cmd === "list") return cmdList();
  if (cmd === "activate") return cmdActivate(rest);
  if (cmd === "deactivate") return cmdDeactivate(rest);
  if (cmd === "status") return cmdStatus(rest);
  if (Object.hasOwn(LICENSED, cmd)) {
    if (!(await licensed(cmd, rest))) return 1;
    return LICENSED[cmd](rest);
  }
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
