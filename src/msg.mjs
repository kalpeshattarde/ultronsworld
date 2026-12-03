// Fleet message board CLI. Works with the Agent Village server up (posts over 127.0.0.1) or down
// (validates and appends directly to the configured messageLog).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigOrThrow } from "./config.mjs";
import { MESSAGE_KINDS } from "./contract.mjs";
import { findInstanceForProject, projectKey } from "./instances.mjs";
import {
  appendToLog,
  filterMessages,
  makeMessageId,
  readLog,
  threadOf,
  validateMessage,
} from "./board.mjs";

const SERVER_TIMEOUT_MS = 2000;

export const HELP = `Fleet message board: plain-text messaging for AI agents and squads.

Send a message:
  avw msg send --project <path> --from <your-id> --to <id|squad|coordinator|founder|all> \\
    --kind <${MESSAGE_KINDS.join("|")}> --subject "short title" --body "details" \\
    [--ref TASK-01]... [--ref path/in/repo]... [--reply <message-id>]

Read your messages:
  avw msg inbox --project <path> --to <your-id> [--since <iso time>] [--limit 20] [--members] [--json]

Read a conversation:
  avw msg thread <message-id> --project <path> [--json]

Messages are saved to the project's messageLog (default fleet/messages.jsonl) and shown in Agent Village.
Never put secrets, tokens, customer data, or file contents in a message.
`;

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {{ _: string[], flags: Record<string, string | true>, refs: string[] }} */
  const out = { _: [], flags: {}, refs: [] };
  const boolFlags = new Set(["json", "members", "help"]);
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "-h") {
      out.flags.help = true;
      continue;
    }
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (boolFlags.has(name)) {
      out.flags[name] = true;
      continue;
    }
    let value;
    if (eq > 0) value = a.slice(eq + 1);
    else {
      value = argv[i + 1];
      if (value === undefined) throw new Error(`--${name} needs a value.`);
      i += 1;
    }
    if (name === "ref") out.refs.push(value);
    else out.flags[name] = value;
  }
  return out;
}

const shortTime = (iso) => String(iso).replace("T", " ").slice(0, 16);

export function formatMessage(m) {
  const lines = [`[${shortTime(m.at)}] ${m.kind} ${m.from} → ${m.to}: ${m.subject}`];
  lines.push(`  id ${m.id}${m.replyTo ? ` (reply to ${m.replyTo})` : ""}`);
  if (m.refs?.length) lines.push(`  refs: ${m.refs.join(", ")}`);
  if (m.body) for (const l of m.body.split("\n")) lines.push(`  ${l}`);
  return lines.join("\n");
}

async function viaServer(port, pathAndQuery, init) {
  try {
    return await fetch(`http://127.0.0.1:${port}${pathAndQuery}`, {
      ...init,
      signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

async function readError(res) {
  try {
    const j = JSON.parse(await res.text());
    if (j?.error?.message) return j.error.message;
  } catch {
    /* fall through */
  }
  const reasons = { 413: "message too large", 415: "wrong content type", 421: "wrong host" };
  return reasons[res.status] ?? `the village server answered ${res.status}`;
}

async function cmdSend(args, ctx) {
  const f = args.flags;
  const input = {
    from: f.from,
    to: f.to,
    kind: f.kind,
    subject: f.subject,
    body: f.body ?? "",
    refs: args.refs,
    ...(f.reply ? { replyTo: f.reply } : {}),
  };
  const checked = validateMessage(input);
  if (!checked.ok) {
    ctx.err(`Not sent: ${checked.error.message}`);
    return 1;
  }
  const res = await viaServer(ctx.port, "/fleet/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...checked.message, project: ctx.projectKey }),
  });
  if (res) {
    if (res.status === 201) {
      ctx.out((await res.json()).id);
      return 0;
    }
    ctx.err(`Not sent: ${await readError(res)}`);
    return 1;
  }
  const msg = { id: makeMessageId(), at: new Date().toISOString(), ...checked.message };
  try {
    await appendToLog(ctx.root, msg, ctx.config.messageLog);
  } catch (e) {
    ctx.err(`Not sent: could not write the log (${e?.code ?? "error"}).`);
    return 1;
  }
  ctx.out(msg.id);
  return 0;
}

async function loadAll(ctx) {
  const q = ctx.projectKey ? `&project=${encodeURIComponent(ctx.projectKey)}` : "";
  const res = await viaServer(ctx.port, `/fleet/messages?limit=500${q}`);
  if (res?.ok) return await res.json();
  return readLog(ctx.root, { limit: 0, messageLog: ctx.config.messageLog });
}

async function cmdInbox(args, ctx) {
  const f = args.flags;
  if (typeof f.to !== "string" || !f.to) {
    ctx.err("inbox needs --to <id|squad|coordinator|founder|all>.");
    return 1;
  }
  const limit = f.limit === undefined ? 20 : Number(f.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    ctx.err("--limit must be a whole number from 1 to 500.");
    return 1;
  }
  if (f.since !== undefined && Number.isNaN(Date.parse(String(f.since)))) {
    ctx.err("--since must be a time like 2026-12-02T09:00:00Z.");
    return 1;
  }
  const opts = {
    to: f.to,
    since: f.since,
    limit,
    members: f.members === true,
    squads: ctx.config.squads,
  };
  const all = await loadAll(ctx);
  const list = filterMessages(all, opts);
  if (f.json) ctx.out(JSON.stringify(list, null, 2));
  else if (list.length === 0) ctx.out("No messages.");
  else ctx.out(list.map(formatMessage).join("\n"));
  return 0;
}

async function cmdThread(args, ctx) {
  const id = args._[1];
  if (!id) {
    ctx.err("thread needs a message id.");
    return 1;
  }
  const list = threadOf(await loadAll(ctx), id);
  if (list.length === 0) {
    ctx.err(`No message with id ${id}.`);
    return 1;
  }
  ctx.out(args.flags.json ? JSON.stringify(list, null, 2) : list.map(formatMessage).join("\n"));
  return 0;
}

/**
 * Run the message CLI. Returns exit code 0 or 1.
 * @param {string[]} argv
 * @param {{ env?: Record<string, string | undefined>, root?: string, out?: (s: string) => void, err?: (s: string) => void }} [io]
 */
export async function run(argv, io = {}) {
  const env = io.env ?? process.env;
  const out = io.out ?? ((s) => console.log(s));
  const err = io.err ?? ((s) => console.error(s));

  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(e.message);
    return 1;
  }
  const cmd = args._[0];
  if (!cmd || cmd === "help" || args.flags.help) {
    out(HELP);
    return 0;
  }

  const projectRoot = path.resolve(
    String(args.flags.project ?? io.root ?? env.AVW_PROJECT ?? env.RF_FLEET_ROOT ?? process.cwd()),
  );

  let config;
  try {
    config = await loadConfigOrThrow(projectRoot);
  } catch (e) {
    err(e.message);
    return 1;
  }

  const rawPort = args.flags.port ?? env.AVW_PORT ?? env.RF_VILLAGE_PORT;
  let port;
  if (rawPort !== undefined && String(rawPort).toLowerCase() !== "auto") {
    port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      err("port must be a whole number from 1 to 65535.");
      return 1;
    }
  } else {
    const found = await findInstanceForProject(projectRoot);
    port = found?.port ?? config.port;
  }

  const ctx = {
    env,
    root: projectRoot,
    projectKey: projectKey(projectRoot),
    port,
    config,
    out,
    err,
  };
  if (cmd === "send") return cmdSend(args, ctx);
  if (cmd === "inbox") return cmdInbox(args, ctx);
  if (cmd === "thread") return cmdThread(args, ctx);
  err(`Unknown command "${cmd}". Run "avw msg --help" for usage.`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`Failed: ${e?.message ?? e}`);
      process.exitCode = 1;
    },
  );
}
