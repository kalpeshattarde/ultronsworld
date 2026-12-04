// Privacy-preserving AI tool hook. Reads stdin JSON, keeps only harmless metadata, posts to 127.0.0.1,
// and exits 0 silently. Never forwards file contents, prompts, full commands, or tool output.
// The one thing it may print: a steering note you left for this lead agent from the village page
// (Command, Steer). It is handed over after a tool call or at the end of a turn, and only when the
// village signed it with the key in ~/.agent-village, so nothing else on this computer can pose as
// the village and give your agent instructions. AVW_SESSION (set on runs the village starts) names
// the session the events are reported under.
// Opt-in extras:
//   --guard        PreToolUse waits while the village holds the session (paused, over budget, loop or
//                  conflict) and exits 2 with a plain reason on stderr when you press Block.
//   --read-usage   Adds up token counts from the Claude Code transcript. Only `message.model`, a hash of
//                  `message.id`, and numeric `message.usage` fields are read; text is never sent.
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileCommandPattern, DEFAULT_GATES, loadConfigSafe } from "./config.mjs";
import { GUARD_TIMEOUT, USAGE_LIMITS } from "./contract.mjs";
import {
  findFreePort,
  findInstanceForProject,
  neighborTarget,
  probeServer,
  projectKey,
  registeredKeys,
} from "./instances.mjs";
import { cleanNote, loadSteerKey, NOTE_MAX, STEER_EVENTS, verifyNote } from "./steer.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(HERE, "..", "bin", "avw.mjs");

const GUARD_POST_TIMEOUT_MS = 1500;
/** Events that may bring back a steering note wait this long for the village's answer. */
const STEER_POST_TIMEOUT_MS = 800;
const GUARD_POLL_MS = 750;
const GUARD_POLL_TIMEOUT_MS = 1000;
const GUARD_MAX_MISSES = 5;
/** Leave the guard this long before Claude Code's own hook timeout so our answer always lands. */
const GUARD_SLACK_MS = 3000;
/** Events that may report transcript usage (never PreToolUse, which must stay fast). */
const USAGE_EVENTS = new Set([
  "UserPromptSubmit",
  "PostToolUse",
  "PostToolUseFailure",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "PreCompact",
  "SessionEnd",
]);
const MAX_USAGE_READ = 4 * 1024 * 1024;
const MAX_COUNTED_IDS = 64;
const USAGE_LOCK_STALE_MS = 15_000;
/** Keep each Usage event below the server's per-field sanity bound. */
const USAGE_CHUNK = Math.floor(USAGE_LIMITS.maxTokens * 0.8);

export const HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "SubagentStart",
  "SubagentStop",
  "Stop",
  "PreCompact",
  "SessionEnd",
];

const FILE_TOOLS = new Set(["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"]);
const MAX_STDIN = 1024 * 1024;
const AUTOSTART_COOLDOWN_MS = 10_000;

function compileGateMatchers(gates) {
  return (gates ?? DEFAULT_GATES).map((g) => ({
    id: g.id,
    matchers: (g.commandPatterns ?? []).flatMap((p) => {
      try {
        return [compileCommandPattern(p)];
      } catch {
        return [];
      }
    }),
  }));
}

/** Category of one command segment (no chaining). Git commands take priority over commit messages. */
function classifySegment(seg, compiledGates) {
  const s = seg.trim();
  if (/^git\s/.test(s)) {
    if (/^git\s+(?:-\S+\s+)*commit\b/.test(s)) return "git_commit";
    if (/^git\s+(?:-\S+\s+)*push\b/.test(s)) return "git_push";
    return "git_other";
  }
  for (const g of compiledGates) {
    if (g.matchers.some((re) => re.test(s))) return g.id;
  }
  if (/^(?:npm|npx|pnpm|yarn)\b/.test(s)) return "npm_other";
  return "other";
}

/**
 * Category of a shell command. With `&&`, `;`, `||`, `|` chains, gate / commit / push categories win.
 * @param {string} command
 * @param {Array<{ id: string, commandPatterns: string[] }>} [gates]
 * @returns {string}
 */
export function classifyBash(command, gates = DEFAULT_GATES) {
  const segs = String(command ?? "")
    .split(/&&|\|\||;|\||\r?\n/)
    .map((x) => x.replace(/^\s*(?:\w+=\S*\s+)+/, "").trim())
    .filter(Boolean);
  if (segs.length === 0) return "other";
  const compiledGates = compileGateMatchers(gates);
  const priority = new Set([...compiledGates.map((g) => g.id), "git_commit", "git_push"]);
  const cats = segs.map((seg) => classifySegment(seg, compiledGates));
  if (priority.has(cats[0])) return cats[0];
  const hit = cats.find((c) => priority.has(c));
  return hit ?? cats[0];
}

function programOf(command) {
  const tokens = String(command ?? "")
    .trim()
    .split(/\s+/);
  const t = tokens.find((x) => !/^\w+=/.test(x)) ?? "";
  const base =
    t
      .replace(/^["'(]+/, "")
      .split(/[\\/]/)
      .pop() ?? "";
  return base.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 20);
}

function relPath(p, repoRoot) {
  if (typeof p !== "string" || !p) return "(outside repo)";
  try {
    const abs = path.resolve(repoRoot, p);
    const rel = path.relative(repoRoot, abs);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return "(outside repo)";
    return rel.split(path.sep).join("/").slice(0, 200);
  } catch {
    return "(outside repo)";
  }
}

/**
 * Keep only harmless facts from a hook payload. A file inside a neighbour village the same server
 * shows (`neighbors`: their project keys) also gets a `target`: that village's key and the path
 * inside its root, so the robot flies over to work there. Never an absolute path.
 * @param {any} input parsed hook JSON
 * @param {string} repoRoot
 * @param {Array<{ id: string, commandPatterns: string[] }>} [gates]
 * @param {{ neighbors?: Iterable<string> }} [opts]
 * @returns {null | Record<string, any>}
 */
export function sanitizeHookInput(input, repoRoot, gates = DEFAULT_GATES, { neighbors = [] } = {}) {
  if (!input || typeof input !== "object") return null;
  const event = input.hook_event_name;
  if (!HOOK_EVENTS.includes(event)) return null;
  const sid = typeof input.session_id === "string" ? input.session_id : "";
  /** @type {Record<string, any>} */
  const out = {
    v: 1,
    ts: new Date().toISOString(),
    event,
    session: createHash("sha256").update(sid).digest("hex").slice(0, 12),
  };
  if (typeof input.provider === "string" && input.provider) {
    const p = input.provider
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "")
      .slice(0, 32);
    if (p) out.provider = p;
  }
  if (typeof input.agent_name === "string" && input.agent_name) {
    const n = input.agent_name
      .replace(/[^A-Za-z0-9 _.-]/g, "")
      .trim()
      .slice(0, 40);
    if (n) out.name = n;
  }
  if (typeof input.agent_id === "string" && input.agent_id)
    out.agentId = input.agent_id.slice(0, 80);
  if (typeof input.agent_type === "string" && input.agent_type) {
    const t = input.agent_type.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80);
    if (t) out.agentType = t;
  }
  if (typeof input.tool_name === "string" && input.tool_name) {
    const tool = input.tool_name.slice(0, 40);
    out.tool = tool;
    const ti = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
    if (FILE_TOOLS.has(tool)) {
      const file = ti.file_path ?? ti.notebook_path;
      out.path = relPath(file, repoRoot);
      const target = neighborTarget(file, {
        base: repoRoot,
        ownKey: projectKey(repoRoot),
        neighbors,
      });
      if (target) out.target = target;
    } else if (tool === "Bash") {
      const cmd = typeof ti.command === "string" ? ti.command : "";
      out.bash = { program: programOf(cmd), category: classifyBash(cmd, gates) };
    }
  }
  return out;
}

/**
 * Stable id for one tool call, derived from Claude Code's tool_use_id (hashed, never sent raw).
 * @param {unknown} toolUseId
 */
export function makeCallId(toolUseId) {
  const seed = typeof toolUseId === "string" && toolUseId ? toolUseId : randomUUID();
  return createHash("sha256").update(seed).digest("hex").slice(0, 16);
}

const count = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * Add up token usage in complete Claude Code transcript lines. Reads only `message.model`, a hash of
 * `message.id`, and numeric `message.usage` fields; message text and tool data are ignored.
 * Claude Code writes one line per content block with the same message id, so each id is counted once
 * (later lines only add what grew).
 * @param {string} text complete JSONL lines
 * @param {Array<[string, number, number, number, number]>} [counted] totals already reported, by hashed id
 * @returns {{ byModel: Map<string, { inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number }>, counted: Array<[string, number, number, number, number]> }}
 */
export function tallyTranscriptUsage(text, counted = []) {
  /** @type {Map<string, number[]>} */
  const seen = new Map();
  for (const row of Array.isArray(counted) ? counted : []) {
    if (Array.isArray(row) && typeof row[0] === "string")
      seen.set(row[0], row.slice(1, 5).map(count));
  }
  const byModel = new Map();
  for (const line of String(text ?? "").split("\n")) {
    if (!line.includes('"usage"')) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const msg = row?.message;
    if (!msg || typeof msg !== "object" || !msg.usage || typeof msg.usage !== "object") continue;
    if (row.type !== "assistant" && msg.role !== "assistant") continue;
    const model = typeof msg.model === "string" ? msg.model.slice(0, 64) : "";
    if (!model || model === "<synthetic>") continue;
    const u = msg.usage;
    const totals = [
      count(u.input_tokens),
      count(u.output_tokens),
      count(u.cache_read_input_tokens),
      count(u.cache_creation_input_tokens),
    ];
    const rawId = typeof msg.id === "string" && msg.id ? msg.id : String(row.uuid ?? line);
    const key = createHash("sha256").update(rawId).digest("hex").slice(0, 16);
    const prev = seen.get(key) ?? [0, 0, 0, 0];
    const delta = totals.map((v, i) => Math.max(0, v - prev[i]));
    seen.delete(key);
    seen.set(
      key,
      totals.map((v, i) => Math.max(v, prev[i])),
    );
    if (delta.every((d) => d === 0)) continue;
    const bucket = byModel.get(model) ?? {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    bucket.inputTokens += delta[0];
    bucket.outputTokens += delta[1];
    bucket.cacheReadTokens += delta[2];
    bucket.cacheWriteTokens += delta[3];
    byModel.set(model, bucket);
  }
  const keep = [...seen].slice(-MAX_COUNTED_IDS).map(([k, v]) => [k, ...v]);
  return { byModel, counted: /** @type {any} */ (keep) };
}

async function takeLock(lockPath) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fh = await open(lockPath, "wx");
      await fh.close();
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") return false;
      try {
        const st = await stat(lockPath);
        if (Date.now() - st.mtimeMs < USAGE_LOCK_STALE_MS) return false;
        await unlink(lockPath);
      } catch {
        return false;
      }
    }
  }
  return false;
}

/**
 * New token usage in a transcript since the last call, grouped by model. Keeps a byte offset and the
 * hashed ids of recent messages in `<stateDir>/avw-usage-<hash>.json` so each message counts once,
 * even with several hooks running at the same time.
 * @param {string} transcriptPath absolute path to a `.jsonl` transcript
 * @param {{ stateDir?: string, maxBytes?: number }} [opts]
 * @returns {Promise<Array<{ model: string, inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number }>>}
 */
export async function readTranscriptUsage(
  transcriptPath,
  { stateDir = os.tmpdir(), maxBytes = MAX_USAGE_READ } = {},
) {
  if (typeof transcriptPath !== "string" || !path.isAbsolute(transcriptPath)) return [];
  if (path.extname(transcriptPath).toLowerCase() !== ".jsonl") return [];
  const key = createHash("sha256").update(path.resolve(transcriptPath)).digest("hex").slice(0, 16);
  const statePath = path.join(stateDir, `avw-usage-${key}.json`);
  const lockPath = `${statePath}.lock`;
  if (!(await takeLock(lockPath))) return [];
  try {
    let offset = 0;
    let counted = [];
    try {
      const saved = JSON.parse(await readFile(statePath, "utf8"));
      if (Number.isSafeInteger(saved?.offset) && saved.offset >= 0) offset = saved.offset;
      if (Array.isArray(saved?.counted)) counted = saved.counted;
    } catch {
      /* first read of this transcript */
    }
    const info = await stat(transcriptPath);
    if (!info.isFile()) return [];
    if (info.size < offset) {
      offset = 0;
      counted = [];
    }
    if (info.size === offset) return [];
    const length = Math.min(maxBytes, info.size - offset);
    const buf = Buffer.alloc(length);
    const fh = await open(transcriptPath, "r");
    let bytesRead = 0;
    try {
      ({ bytesRead } = await fh.read(buf, 0, length, offset));
    } finally {
      await fh.close();
    }
    const chunk = buf.subarray(0, bytesRead);
    const lastNewline = chunk.lastIndexOf(0x0a);
    if (lastNewline < 0) {
      // One line longer than maxBytes (a huge tool result): skip past it rather than stall forever.
      if (bytesRead >= maxBytes) {
        await writeFile(statePath, JSON.stringify({ v: 1, offset: offset + bytesRead, counted }));
      }
      return [];
    }
    const tally = tallyTranscriptUsage(
      chunk.subarray(0, lastNewline + 1).toString("utf8"),
      counted,
    );
    await writeFile(
      statePath,
      JSON.stringify({ v: 1, offset: offset + lastNewline + 1, counted: tally.counted }),
    );
    return [...tally.byModel].map(([model, u]) => ({ model, ...u }));
  } catch {
    return [];
  } finally {
    await unlink(lockPath).catch(() => {});
  }
}

/** Split one model's totals into usage reports that each fit the server's per-field bound. */
function usageChunks(entry) {
  const left = { ...entry };
  const fields = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"];
  const out = [];
  do {
    const part = { model: entry.model };
    for (const f of fields) {
      part[f] = Math.min(left[f], USAGE_CHUNK);
      left[f] -= part[f];
    }
    out.push(part);
  } while (fields.some((f) => left[f] > 0) && out.length < 50);
  return out;
}

function readStdin() {
  return new Promise((resolve) => {
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    process.stdin.on("data", (c) => {
      size += c.length;
      if (size <= MAX_STDIN) chunks.push(c);
    });
    process.stdin.on("end", () =>
      resolve(size > MAX_STDIN ? "" : Buffer.concat(chunks).toString("utf8")),
    );
    process.stdin.on("error", () => resolve(""));
  });
}

function post(body, port) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/events",
        method: "POST",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
        timeout: 400,
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(true));
        res.on("error", () => resolve(false));
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
    req.end(body);
    setTimeout(() => resolve(false), 600).unref();
  });
}

/**
 * Small JSON request to the local village. Resolves `{ status, body }`, or null when it is unreachable.
 * @param {number} port
 * @param {"GET" | "POST"} method
 * @param {string} pathName
 * @param {unknown} [payload]
 * @param {number} [timeoutMs]
 * @param {Record<string, string>} [extraHeaders]
 */
function requestJson(port, method, pathName, payload, timeoutMs = 1000, extraHeaders = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: pathName,
        method,
        headers: {
          ...extraHeaders,
          ...(body
            ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) }
            : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => {
          if (text.length < 16_384) text += c;
        });
        res.on("end", () => {
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            /* not JSON */
          }
          done({ status: res.statusCode ?? 0, body: parsed });
        });
        res.on("error", () => done(null));
      },
    );
    req.on("timeout", () => {
      req.destroy();
      done(null);
    });
    req.on("error", () => done(null));
    req.end(body);
    setTimeout(() => done(null), timeoutMs + 250).unref();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Reasons come from our own server, but keep stderr to one short printable line anyway. */
const plainReason = (text, fallback) =>
  String(text ?? "")
    .replace(/[^\x20-\x7E]/g, "")
    .trim()
    .slice(0, 200) || fallback;

function flagValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function guardTimeoutSec() {
  const n = Number(flagValue("--guard-timeout") ?? process.env.AVW_GUARD_TIMEOUT);
  if (!Number.isFinite(n)) return GUARD_TIMEOUT.default;
  return Math.min(GUARD_TIMEOUT.max, Math.max(GUARD_TIMEOUT.min, Math.floor(n)));
}

/**
 * Guard one tool call: post it, and while the village holds the session poll for Approve / Block.
 * Fails open (allows) when the village is unreachable, so a stopped village never stalls your agent.
 * @returns {Promise<{ block: boolean, reason?: string }>}
 */
async function guardToolCall(ev, toolUseId, port, startedAt, timeoutSec) {
  const deadline = startedAt + timeoutSec * 1000 - GUARD_SLACK_MS;
  const callId = makeCallId(toolUseId);
  ev.control = { callId, gatePending: true, waitMs: Math.max(1000, deadline - Date.now()) };
  const first = await requestJson(port, "POST", "/events", ev, GUARD_POST_TIMEOUT_MS);
  if (!first || first.status !== 200 || first.body?.decision !== "hold") return { block: false };
  const heldFor = plainReason(first.body.reason, "the village is holding this session");
  const query = `/control/decision?session=${encodeURIComponent(ev.session)}&callId=${callId}`;
  let misses = 0;
  while (Date.now() < deadline) {
    await sleep(Math.min(GUARD_POLL_MS, Math.max(0, deadline - Date.now())));
    const r = await requestJson(port, "GET", query, undefined, GUARD_POLL_TIMEOUT_MS);
    if (!r || r.status >= 500) {
      misses += 1;
      if (misses >= GUARD_MAX_MISSES) return { block: false };
      continue;
    }
    misses = 0;
    if (r.status === 404) return { block: false };
    if (r.body?.decision === "approve") return { block: false };
    if (r.body?.decision === "block") {
      return { block: true, reason: plainReason(r.body.reason, "the user pressed Block") };
    }
  }
  if (process.env.AVW_GUARD_TIMEOUT_ACTION === "allow") return { block: false };
  return {
    block: true,
    reason: `it waited ${timeoutSec}s for approval after this alert: ${heldFor}`,
  };
}

/**
 * The village session a run started from the Command Composer reports under (AVW_SESSION), or null.
 * @param {Record<string, string | undefined>} [env]
 */
export function sessionFromEnv(env = process.env) {
  const s = String(env?.AVW_SESSION ?? "");
  return /^[A-Za-z0-9]{1,12}$/.test(s) ? s : null;
}

/** Only a lead agent (not a helper) of Claude Code takes notes: after a tool, or as its turn ends. */
export function canTakeNote(ev) {
  if (!ev || !STEER_EVENTS.includes(ev.event) || ev.agentId) return false;
  return !ev.provider || ev.provider === "claude" || ev.provider === "claude-code";
}

/**
 * What the hook prints for a note the village sent back: Claude Code's "keep going with this"
 * answer, or null when there is no note or its signature does not check out.
 * @param {any} directive the village's `directive` ({ text, proof })
 * @param {{ nonce: string, session: string, key: string | null }} check
 * @returns {{ decision: "block", reason: string } | null}
 */
export function noteReply(directive, { nonce, session, key }) {
  if (!directive || typeof directive !== "object" || !key) return null;
  const { text, proof } = directive;
  if (typeof text !== "string" || text.length > NOTE_MAX * 2) return null;
  if (!verifyNote(key, nonce, session, text, proof)) return null;
  const reason = cleanNote(text);
  return reason ? { decision: "block", reason } : null;
}

/** Post an event that may bring back a note, and print the note for the agent if there is one. */
async function postForNote(ev, port) {
  const nonce = randomBytes(16).toString("hex");
  const r = await requestJson(port, "POST", "/events", ev, STEER_POST_TIMEOUT_MS, {
    "x-avw-steer": nonce,
  });
  const directive = r?.status === 200 ? r.body?.directive : null;
  if (!directive) return false;
  const reply = noteReply(directive, {
    nonce,
    session: ev.session,
    key: await loadSteerKey(process.env),
  });
  if (!reply) return false;
  await new Promise((resolve) => process.stdout.write(`${JSON.stringify(reply)}\n`, resolve));
  return true;
}

function ownerFromEnv() {
  const name = String(process.env.AVW_OWNER ?? "")
    .replace(/[^A-Za-z0-9 _.'-]/g, "")
    .trim()
    .slice(0, 40);
  const id = String(process.env.AVW_OWNER_ID ?? "")
    .replace(/[^A-Za-z0-9_.-]/g, "")
    .slice(0, 64);
  if (!name && !id) return null;
  return { ...(id ? { id } : {}), name: name || id };
}

/** Post transcript usage (main agent, then a finished subagent) before the event itself. */
async function postTranscriptUsage(input, ev, port) {
  const base = {
    v: 1,
    event: "Usage",
    session: ev.session,
    project: ev.project,
    ...(ev.provider ? { provider: ev.provider } : {}),
    ...(ev.owner ? { owner: ev.owner } : {}),
  };
  const sources = [{ file: input?.transcript_path, extra: {} }];
  if (typeof input?.agent_transcript_path === "string" && ev.agentId) {
    sources.push({ file: input.agent_transcript_path, extra: { agentId: ev.agentId } });
  }
  for (const { file, extra } of sources) {
    for (const entry of await readTranscriptUsage(file)) {
      for (const usage of usageChunks(entry)) {
        await post(JSON.stringify({ ...base, ...extra, usage }), port);
      }
    }
  }
}

function finish(code, message) {
  if (!message) process.exit(code);
  process.stderr.write(message, () => process.exit(code));
  setTimeout(() => process.exit(code), 500).unref();
}

/**
 * True when this agent's Anthropic traffic goes through a local usage proxy (`avw proxy` or
 * `avw quickstart`), which already reports its spend: reading the transcript too would count it twice.
 * @param {Record<string, string | undefined>} env
 */
export function proxyCountsUsage(env = process.env) {
  const raw = env?.ANTHROPIC_BASE_URL;
  if (typeof raw !== "string" || !raw) return false;
  try {
    const u = new URL(raw);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    return u.protocol === "http:" && loopback && /^\/anthropic(\/|$)/.test(u.pathname);
  } catch {
    return false;
  }
}

async function tryAutostart(projectRoot, port) {
  const key = createHash("sha256").update(`${projectRoot}:${port}`).digest("hex").slice(0, 12);
  const lockFile = path.join(os.tmpdir(), `avw-autostart-${key}.lock`);
  try {
    const st = await stat(lockFile);
    if (Date.now() - st.mtimeMs < AUTOSTART_COOLDOWN_MS) return;
  } catch {
    /* not locked recently */
  }
  try {
    const fh = await open(lockFile, "w");
    await fh.close();
  } catch {
    return;
  }
  try {
    const child = spawn(
      process.execPath,
      [CLI_PATH, "serve", "--project", projectRoot, "--port", String(port)],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      },
    );
    child.unref();
  } catch {
    /* ignore spawn failure */
  }
}

async function main() {
  const startedAt = Date.now();
  try {
    const raw = await readStdin();
    const input = JSON.parse(raw);
    const root =
      process.env.CLAUDE_PROJECT_DIR ||
      (typeof input?.cwd === "string" ? input.cwd : process.cwd());
    const cfg = await loadConfigSafe(root);
    const explicitPort = Number(process.env.AVW_PORT) || Number(process.env.RF_VILLAGE_PORT);
    const discovered = explicitPort ? null : await findInstanceForProject(root);
    let port = explicitPort || discovered?.port || cfg.port || 4319;
    // Projects the same server shows next to this one: a file in one of them is a visit there.
    const neighbors = FILE_TOOLS.has(input?.tool_name)
      ? (discovered?.keys ?? (await registeredKeys(port)))
      : [];
    const ev = sanitizeHookInput(input, root, cfg.gates, { neighbors });
    if (!ev) process.exit(0);
    ev.project = projectKey(root);
    const forced = sessionFromEnv(process.env);
    if (forced) ev.session = forced;
    if (process.env.AVW_PROVIDER && !ev.provider) {
      ev.provider = process.env.AVW_PROVIDER.toLowerCase()
        .replace(/[^a-z0-9_-]/g, "")
        .slice(0, 32);
    }
    const owner = ownerFromEnv();
    if (owner) ev.owner = owner;

    const readUsage = process.argv.includes("--read-usage") || process.env.AVW_READ_USAGE === "1";
    if (readUsage && USAGE_EVENTS.has(ev.event) && !proxyCountsUsage(process.env)) {
      await postTranscriptUsage(input, ev, port);
    }

    const guard = process.argv.includes("--guard") || process.env.AVW_GUARD === "1";
    if (guard && ev.event === "PreToolUse") {
      const timeoutSec = guardTimeoutSec();
      const verdict = await guardToolCall(ev, input?.tool_use_id, port, startedAt, timeoutSec);
      if (verdict.block) {
        return finish(
          2,
          `Agent Village blocked this tool call: ${verdict.reason}. Stop and ask the user how to continue.\n`,
        );
      }
      return finish(0);
    }

    if (canTakeNote(ev)) {
      await postForNote(ev, port);
      return finish(0);
    }

    const delivered = await post(JSON.stringify(ev), port);
    const autostart = process.argv.includes("--autostart") || process.env.AVW_AUTOSTART === "1";
    if (!delivered && autostart && ev.event === "SessionStart") {
      if (!explicitPort && (await probeServer(port, 300))) {
        port = await findFreePort(port + 1);
      }
      await tryAutostart(root, port);
    }
  } catch {
    /* silent by design */
  }
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
