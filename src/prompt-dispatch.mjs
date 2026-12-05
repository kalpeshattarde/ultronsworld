// Command Composer back end (POST /control/prompt). Checks a typed command, builds the agent CLI's
// fixed argument list, finds the CLI without a shell, and words what a scoped run or a steering note
// carries. The prompt travels on the CLI's standard input, never on its command line: it cannot be
// read as an option, it does not show up in process lists, and it is never logged or stored.
import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants as fsConstants, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Longest command, in characters (the request body itself is capped at 8 KB). */
export const PROMPT_MAX = 4000;
/** CLIs the village can start: Claude Code (`claude -p`) and Codex (`codex exec`). */
export const PROMPT_PROVIDERS = Object.freeze(["claude", "codex"]);
/** `run`: start a new agent in the project folder. `steer`: hand a note to a running lead agent. */
export const PROMPT_MODES = Object.freeze(["run", "steer"]);
export const PROVIDER_NAMES = Object.freeze({ claude: "Claude Code", codex: "Codex" });
/** `lead`, or a robot's id: `lead:S`, `agent:<provider>:S`, `sub:S:<agentId>`. */
export const PROMPT_TARGET_RE = /^(?:lead|(?:lead|agent|sub):[A-Za-z0-9_.:-]{1,120})$/;

/** Variables that tie a process to the Claude Code session that started it. */
const INHERITED_SESSION_VARS = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_PROJECT_DIR"];

const bad = (code, message) => ({ ok: false, error: { code, message } });

/** One line of label text for a prompt heading: no line breaks or control characters. */
function oneLine(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** The typed command: line breaks and tabs kept, other control characters dropped. */
function cleanPrompt(raw) {
  return String(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .trim();
}

/**
 * Check a Command Composer request and keep only known fields.
 * @param {any} body
 * @returns {{ ok: true, request: { project?: string, root?: string, target: string, mode: "run" | "steer", provider: "claude" | "codex", edits: boolean, prompt: string } } | { ok: false, error: { code: string, message: string } }}
 */
export function sanitizePromptRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return bad("bad_request", "Send a JSON object.");
  }
  if (typeof body.prompt !== "string") return bad("bad_prompt", '"prompt" must be text.');
  const prompt = cleanPrompt(body.prompt);
  if (!prompt) return bad("bad_prompt", "Type a command first.");
  if (prompt.length > PROMPT_MAX) {
    return bad("prompt_too_long", `Keep commands under ${PROMPT_MAX} characters.`);
  }
  /** @type {Record<string, any>} */
  const request = { prompt };
  if (body.project !== undefined) {
    const project =
      typeof body.project === "string" ? body.project.replace(/[^A-Za-z0-9_.:-]/g, "") : "";
    if (!project || project.length > 80 || project !== body.project) {
      return bad("bad_project", '"project" must be a village id or key.');
    }
    request.project = project;
  }
  if (body.root !== undefined) {
    const root = typeof body.root === "string" ? body.root : "";
    if (
      !root ||
      root.length > 1024 ||
      /[\u0000-\u001f]/.test(root) ||
      !(path.posix.isAbsolute(root) || path.win32.isAbsolute(root))
    ) {
      return bad("bad_root", '"root" must be the absolute path of a village folder.');
    }
    request.root = root;
  }
  if (!request.project && !request.root) {
    return bad("missing_project", 'Name the village: "project" (its id or key) or "root".');
  }
  const target = body.target === undefined ? "lead" : body.target;
  if (typeof target !== "string" || !PROMPT_TARGET_RE.test(target)) {
    return bad("bad_target", '"target" must be "lead" or a robot id.');
  }
  request.target = target;
  const mode = body.mode === undefined ? "run" : body.mode;
  if (!PROMPT_MODES.includes(mode)) return bad("bad_mode", '"mode" must be "run" or "steer".');
  request.mode = mode;
  const provider = body.provider === undefined ? "claude" : body.provider;
  if (!PROMPT_PROVIDERS.includes(provider)) {
    return bad("bad_provider", '"provider" must be "claude" or "codex".');
  }
  request.provider = provider;
  if (body.edits !== undefined && typeof body.edits !== "boolean") {
    return bad("bad_edits", '"edits" must be true or false.');
  }
  request.edits = body.edits === true;
  return { ok: true, request: /** @type {any} */ (request) };
}

/**
 * The CLI's arguments. Fixed lists only: the prompt is never one of them (it goes on stdin).
 * `edits` lets the agent change files in the project folder (Claude Code: accept file edits;
 * Codex: a workspace-write sandbox). Neither ever skips your permission rules.
 * @param {"claude" | "codex"} provider
 * @param {{ edits?: boolean }} [opts]
 * @returns {string[]}
 */
export function cliArgs(provider, { edits = false } = {}) {
  if (provider === "codex") {
    return ["exec", ...(edits ? ["--sandbox", "workspace-write"] : []), "-"];
  }
  return ["-p", ...(edits ? ["--permission-mode", "acceptEdits"] : [])];
}

/**
 * The environment for a dispatched agent: yours, minus the variables that would tie it to another
 * Claude Code session, plus its village session id (its hooks report under it) and the port.
 * @param {Record<string, string | undefined>} env
 * @param {{ session: string, port?: number }} opts
 */
export function childEnv(env, { session, port }) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [k, v] of Object.entries(env ?? {})) {
    if (typeof v === "string" && !INHERITED_SESSION_VARS.includes(k)) out[k] = v;
  }
  out.AVW_SESSION = session;
  // Both names, so a ULTRONVIEW_PORT in your own environment cannot send the run's pings elsewhere.
  if (Number.isInteger(port) && port > 0) {
    out.ULTRONVIEW_PORT = String(port);
    out.AVW_PORT = String(port);
  }
  return out;
}

/** A new 12-character village session id for a dispatched run. */
export function newRunSession(bytes = randomBytes) {
  return bytes(6).toString("hex");
}

/**
 * What a run started for one robot carries: the robot's role, label and the file it is on, then
 * the task. Used when you send a new task to a helper (subagent) or another agent's robot.
 * @param {string} prompt
 * @param {{ label?: string, role?: string, area?: string, file?: string, fileVillage?: string }} ctx
 */
export function scopedPrompt(prompt, ctx = {}) {
  const label = oneLine(ctx.label, 60) || "helper";
  const role = oneLine(ctx.role, 60);
  const area = oneLine(ctx.area, 60);
  const file = oneLine(ctx.file, 200);
  const fileVillage = oneLine(ctx.fileVillage, 60);
  const lines = [
    `You are picking up a task as the "${label}" agent in this project${role ? ` (${role})` : ""}.`,
  ];
  if (area) lines.push(`Its area: ${area}.`);
  if (file) lines.push(`Its active file: ${file}${fileVillage ? ` (in ${fileVillage})` : ""}.`);
  lines.push(
    "Stay within that role and area unless the task clearly needs more.",
    "",
    "Task from the user:",
    prompt,
  );
  return lines.join("\n");
}

/**
 * A steering note for a running lead agent, about itself or about one of its helpers.
 * @param {string} prompt
 * @param {{ label?: string, area?: string, file?: string, fileVillage?: string } | null} [about]
 */
export function steeringNote(prompt, about = null) {
  if (!about) return `Note from the user, sent from UltronView:\n${prompt}`;
  const label = oneLine(about.label, 60) || "helper";
  const where = [oneLine(about.area, 60), oneLine(about.file, 200)].filter(Boolean);
  const fileVillage = oneLine(about.fileVillage, 60);
  const context = where.length
    ? ` (${where.join(", ")}${fileVillage ? ` in ${fileVillage}` : ""})`
    : "";
  return `Note from the user, sent from UltronView, about your "${label}" helper${context}:\n${prompt}`;
}

// ---------------------------------------------------------------------------- finding the CLI

const defaultFs = {
  isFile(p) {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  },
  isExecutable(p) {
    try {
      accessSync(p, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  read(p) {
    try {
      return readFileSync(p, "utf8").slice(0, 16_384);
    } catch {
      return "";
    }
  },
};

/** The script an npm `.cmd` shim runs (`"%dp0%\node_modules\...\cli.js" %*`), relative to the shim. */
export function shimTarget(text) {
  const m = /"%~?dp0%?\\([^"%\r\n]+?\.[cm]?js)"/i.exec(String(text ?? ""));
  return m ? m[1] : null;
}

/**
 * Find an agent CLI without a shell. `AVW_CLAUDE_BIN` / `AVW_CODEX_BIN` name it outright; otherwise
 * PATH is searched. On Windows an `.exe` runs directly and an npm `.cmd` shim is unwrapped to
 * `node <script>`: Node refuses to start `.cmd` and `.bat` files without a shell, and this module
 * never uses one.
 * @param {"claude" | "codex"} provider
 * @param {{ env?: Record<string, string | undefined>, platform?: string, execPath?: string, fs?: typeof defaultFs }} [opts]
 * @returns {{ command: string, args: string[] } | null}
 */
export function resolveCli(
  provider,
  {
    env = process.env,
    platform = process.platform,
    execPath = process.execPath,
    fs = defaultFs,
  } = {},
) {
  if (!PROMPT_PROVIDERS.includes(provider)) return null;
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  const fromCmd = (file) => {
    const rel = shimTarget(fs.read(file));
    if (!rel) return null;
    const script = p.resolve(p.dirname(file), rel);
    return fs.isFile(script) ? { command: execPath, args: [script] } : null;
  };
  const usable = (file) => {
    if (!fs.isFile(file)) return null;
    if (!win) return fs.isExecutable(file) ? { command: file, args: [] } : null;
    const ext = p.extname(file).toLowerCase();
    if (ext === ".exe" || ext === ".com") return { command: file, args: [] };
    if (ext === ".cmd" || ext === ".bat") return fromCmd(file);
    return null;
  };
  const override = env[`AVW_${provider.toUpperCase()}_BIN`];
  if (typeof override === "string" && override.trim()) {
    const file = override.trim();
    return p.isAbsolute(file) ? usable(file) : null;
  }
  const rawPath = env.PATH ?? env.Path ?? env.path ?? "";
  const dirs = String(rawPath)
    .split(win ? ";" : ":")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter((d) => d && p.isAbsolute(d));
  const exts = win
    ? String(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .map((e) => e.trim().toLowerCase())
        .filter((e) => [".com", ".exe", ".bat", ".cmd"].includes(e))
    : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const found = usable(p.join(dir, `${provider}${ext}`));
      if (found) return found;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------- starting a run

/**
 * Start an agent CLI in `cwd` with an explicit argument list and no shell, write the prompt to its
 * standard input and close it. Its output is discarded: the village never reads what an agent
 * writes. Resolves once the process has started, or rejects with the spawn error.
 * @param {{ command: string, args: string[], cwd: string, env: Record<string, string>, input: string, spawnImpl?: typeof nodeSpawn }} opts
 * @returns {Promise<import("node:child_process").ChildProcess>}
 */
export function startRun({ command, args, cwd, env, input, spawnImpl = nodeSpawn }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(command, [...args], {
        cwd,
        env,
        shell: false,
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      });
    } catch (err) {
      reject(err);
      return;
    }
    let settled = false;
    // Kept for the run's whole life: a later error (a kill that fails, say) must not go unhandled.
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    child.once("spawn", () => {
      if (settled) return;
      settled = true;
      // A CLI that exits before reading everything closes the pipe; that is not our error.
      child.stdin?.on("error", () => {});
      child.stdin?.end(input);
      resolve(child);
    });
  });
}
