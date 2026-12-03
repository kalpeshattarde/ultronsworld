// Privacy-preserving AI tool hook. Reads stdin JSON, keeps only harmless metadata, posts to 127.0.0.1,
// and always exits 0 silently. Never forwards file contents, prompts, full commands, or tool output.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileCommandPattern, DEFAULT_GATES, loadConfigSafe } from "./config.mjs";
import { findFreePort, findInstanceForProject, probeServer, projectKey } from "./instances.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(HERE, "..", "bin", "avw.mjs");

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
 * Keep only harmless facts from a hook payload.
 * @param {any} input parsed hook JSON
 * @param {string} repoRoot
 * @param {Array<{ id: string, commandPatterns: string[] }>} [gates]
 * @returns {null | Record<string, any>}
 */
export function sanitizeHookInput(input, repoRoot, gates = DEFAULT_GATES) {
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
      out.path = relPath(ti.file_path ?? ti.notebook_path, repoRoot);
    } else if (tool === "Bash") {
      const cmd = typeof ti.command === "string" ? ti.command : "";
      out.bash = { program: programOf(cmd), category: classifyBash(cmd, gates) };
    }
  }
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
    const ev = sanitizeHookInput(input, root, cfg.gates);
    if (!ev) process.exit(0);
    ev.project = projectKey(root);
    if (process.env.AVW_PROVIDER && !ev.provider) {
      ev.provider = process.env.AVW_PROVIDER.toLowerCase()
        .replace(/[^a-z0-9_-]/g, "")
        .slice(0, 32);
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
