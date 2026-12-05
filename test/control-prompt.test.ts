// @ts-nocheck
// Command Composer: POST /control/prompt security and routing, steering notes and their signed
// hand-over through the hook, the CLI launch (explicit argument lists, no shell, prompt on stdin),
// and the composer's view model.
import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import http from "node:http";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  activeFileOf,
  applyEvent,
  createVillage,
  noteCommand,
  publicState,
} from "../src/event-model.mjs";
import { canTakeNote, noteReply, sessionFromEnv } from "../src/hook.mjs";
import {
  childEnv,
  cliArgs,
  PROMPT_MAX,
  resolveCli,
  sanitizePromptRequest,
  scopedPrompt,
  shimTarget,
  startRun,
  steeringNote,
} from "../src/prompt-dispatch.mjs";
import { createVillageServer, MAX_NOTES, MAX_RUNS } from "../src/server.mjs";
import {
  cleanNote,
  configDir,
  loadSteerKey,
  signNote,
  steerKeyFile,
  verifyNote,
} from "../src/steer.mjs";
import {
  composerReply,
  composerRequest,
  composerView,
  nextComposerPick,
} from "../public/composer-model.mjs";
import { controlView } from "../public/render-model.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = path.join(ROOT, "src", "hook.mjs");
const BIN = path.join(ROOT, "bin", "avw.mjs");
const execFileAsync = promisify(execFile);
const PROMPT = "Fix the login bug; then run `npm test` && $(whoami) > out.txt";

const apps: any[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function tmpDir(prefix: string) {
  const d = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}

const tick = () => new Promise((r) => setImmediate(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A stand-in for child_process.spawn that records each launch and what was written to stdin.
 * `startMs`: how long the process takes to start (a real one takes a few milliseconds).
 */
function fakeSpawner({ fail, startMs = 0 }: { fail?: "enoent" | "throw"; startMs?: number } = {}) {
  const calls: any[] = [];
  const impl = (command: string, args: string[], options: any) => {
    if (fail === "throw") throw Object.assign(new Error("spawn EINVAL"), { code: "EINVAL" });
    const child: any = new EventEmitter();
    const chunks: Buffer[] = [];
    child.stdin = new PassThrough();
    child.stdin.on("data", (c: Buffer) => chunks.push(c));
    child.kill = (signal = "SIGTERM") => {
      setImmediate(() => child.emit("exit", null, signal));
      return true;
    };
    const call = {
      command,
      args,
      options,
      child,
      input: () => Buffer.concat(chunks).toString("utf8"),
      exit: (code = 0) => child.emit("exit", code, null),
    };
    calls.push(call);
    const started = () =>
      fail === "enoent"
        ? child.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }))
        : child.emit("spawn");
    if (startMs > 0) setTimeout(started, startMs);
    else setImmediate(started);
    return child;
  };
  return { impl, calls };
}

const FAKE_CLI = { command: "/opt/agents/bin/claude", args: [] };

/** A running village server with fake launches; `count` project folders become its villages. */
async function village({
  count = 1,
  spawner = fakeSpawner(),
  cli = FAKE_CLI as any,
  clock,
}: { count?: number; spawner?: any; cli?: any; clock?: { ms: number } } = {}) {
  const roots: string[] = [];
  for (let i = 0; i < count; i += 1) roots.push(await tmpDir(`avw-cmd-${i}-`));
  const keyDir = await tmpDir("avw-cmd-key-");
  const env = {
    PATH: process.env.PATH ?? "",
    ULTRONVIEW_DIR: keyDir,
    CLAUDECODE: "1",
    CLAUDE_PROJECT_DIR: "/somewhere/else",
  };
  const app = createVillageServer({
    port: 0,
    scan: false,
    projects: roots,
    spawnImpl: spawner.impl,
    resolveCliImpl: typeof cli === "function" ? cli : () => cli,
    env,
    ...(clock ? { now: () => new Date(clock.ms).toISOString() } : {}),
  });
  apps.push(app);
  const port = await app.listen();
  const villages = app.getVillages();
  return { app, port, roots, keyDir, spawner, villages, env };
}

function req(
  port: number,
  method: string,
  p: string,
  { headers = {}, body, raw }: { headers?: any; body?: any; raw?: string } = {},
) {
  return new Promise<{ status: number; headers: any; text: string; json: any }>(
    (resolve, reject) => {
      const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body));
      const r = http.request(
        {
          host: "127.0.0.1",
          port,
          method,
          path: p,
          headers: {
            host: `127.0.0.1:${port}`,
            ...(payload !== undefined ? { "content-type": "application/json" } : {}),
            ...headers,
          },
        },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () => {
            let json = null;
            try {
              json = JSON.parse(text);
            } catch {
              /* not JSON */
            }
            resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
          });
        },
      );
      r.on("error", reject);
      r.end(payload);
    },
  );
}

const command = (port: number, body: any, headers: any = {}) =>
  req(port, "POST", "/control/prompt", { body, headers });

/** The first SSE frame the stream sends a new viewer. */
function streamSnapshot(port: number) {
  return new Promise<string>((resolve, reject) => {
    const r = http.get(
      { host: "127.0.0.1", port, path: "/stream", headers: { host: `127.0.0.1:${port}` } },
      (res) => {
        res.setEncoding("utf8");
        res.once("data", (chunk) => {
          resolve(String(chunk));
          r.destroy();
        });
      },
    );
    r.on("error", reject);
  });
}

const L = "lead00000001";
/** A running Claude Code lead (session L) with a ui-designer helper editing a UI file. */
function seedLead(app: any, project?: string) {
  const at = project ? { project } : {};
  app.ingest({ v: 1, event: "SessionStart", session: L, ...at });
  app.ingest({
    v: 1,
    event: "PreToolUse",
    session: L,
    tool: "Edit",
    path: "src/api/auth.ts",
    ...at,
  });
  app.ingest({
    v: 1,
    event: "SubagentStart",
    session: L,
    agentId: "a1",
    agentType: "ui-designer",
    ...at,
  });
  app.ingest({
    v: 1,
    event: "PreToolUse",
    session: L,
    agentId: "a1",
    agentType: "ui-designer",
    tool: "Edit",
    path: "ui/button.tsx",
    ...at,
  });
}

const villagersOf = (app: any) => app.getRawState().villagers;

// ------------------------------------------------------------------ request checks (pure)

describe("sanitizePromptRequest", () => {
  it("fills the defaults: the lead agent, a new Claude Code run, no file edits", () => {
    expect(sanitizePromptRequest({ project: "web", prompt: "  add a footer  " })).toEqual({
      ok: true,
      request: {
        project: "web",
        prompt: "add a footer",
        target: "lead",
        mode: "run",
        provider: "claude",
        edits: false,
      },
    });
  });

  it("keeps line breaks and tabs, drops other control characters, and keeps shell text as text", () => {
    const r = sanitizePromptRequest({
      project: "web",
      prompt: "a\r\n\tb\u0000c\u001b[31m; rm -rf /",
    });
    expect(r.request.prompt).toBe("a\n\tbc[31m; rm -rf /");
  });

  it("keeps only known fields: no command, arguments, folder or shell can be smuggled in", () => {
    const r = sanitizePromptRequest({
      project: "web",
      prompt: "hi",
      shell: true,
      args: ["--dangerously-skip-permissions"],
      cwd: "/",
      command: "bash",
      env: { PATH: "/opt/evil/bin" },
    });
    expect(Object.keys(r.request).sort()).toEqual(
      ["edits", "mode", "project", "prompt", "provider", "target"].sort(),
    );
  });

  it.each([
    [null, "bad_request"],
    [[], "bad_request"],
    [{ project: "web" }, "bad_prompt"],
    [{ project: "web", prompt: "   " }, "bad_prompt"],
    [{ project: "web", prompt: 42 }, "bad_prompt"],
    [{ project: "web", prompt: "x".repeat(PROMPT_MAX + 1) }, "prompt_too_long"],
    [{ prompt: "hi" }, "missing_project"],
    [{ project: "../web", prompt: "hi" }, "bad_project"],
    [{ project: "", prompt: "hi" }, "bad_project"],
    [{ root: "relative/dir", prompt: "hi" }, "bad_root"],
    [{ root: "/srv/a\u0000b", prompt: "hi" }, "bad_root"],
    [{ project: "web", prompt: "hi", target: "lead; rm -rf /" }, "bad_target"],
    [{ project: "web", prompt: "hi", target: "sub:x/../y" }, "bad_target"],
    [{ project: "web", prompt: "hi", target: "founder" }, "bad_target"],
    [{ project: "web", prompt: "hi", mode: "exec" }, "bad_mode"],
    [{ project: "web", prompt: "hi", provider: "bash" }, "bad_provider"],
    [{ project: "web", prompt: "hi", edits: "yes" }, "bad_edits"],
  ])("refuses %j (%s)", (body, code) => {
    const r = sanitizePromptRequest(body);
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe(code);
  });

  it("accepts Windows and POSIX absolute roots and robot ids", () => {
    expect(sanitizePromptRequest({ root: "C:\\code\\web", prompt: "x" }).ok).toBe(true);
    expect(sanitizePromptRequest({ root: "/home/me/web", prompt: "x" }).ok).toBe(true);
    for (const target of ["lead:abc", "agent:gemini:abc", "sub:abc:agent-1.x"]) {
      expect(sanitizePromptRequest({ project: "w", prompt: "x", target }).request.target).toBe(
        target,
      );
    }
  });
});

describe("cliArgs, childEnv and the prompts a run or a note carries", () => {
  it("builds fixed argument lists: the prompt is never one of them", () => {
    expect(cliArgs("claude")).toEqual(["-p"]);
    expect(cliArgs("claude", { edits: true })).toEqual(["-p", "--permission-mode", "acceptEdits"]);
    expect(cliArgs("codex")).toEqual(["exec", "-"]);
    expect(cliArgs("codex", { edits: true })).toEqual([
      "exec",
      "--sandbox",
      "workspace-write",
      "-",
    ]);
    const all = [...cliArgs("claude", { edits: true }), ...cliArgs("codex", { edits: true })];
    expect(all.join(" ")).not.toMatch(/bypass|dangerously|danger-full-access|skip/i);
  });

  it("gives a run its own session and port, untied from any Claude Code session it was started from", () => {
    const env = childEnv(
      {
        PATH: "/usr/bin",
        HOME: "/home/me",
        CLAUDECODE: "1",
        CLAUDE_CODE_ENTRYPOINT: "cli",
        CLAUDE_PROJECT_DIR: "/elsewhere",
        AVW_SESSION: "old",
        ODD: undefined,
      },
      { session: "abc123abc123", port: 4319 },
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/me",
      AVW_SESSION: "abc123abc123",
      ULTRONVIEW_PORT: "4319",
      AVW_PORT: "4319",
    });
    // A port in your own environment never wins over the village that started the run.
    expect(childEnv({ ULTRONVIEW_PORT: "5000" }, { session: "s1", port: 4319 })).toMatchObject({
      ULTRONVIEW_PORT: "4319",
      AVW_PORT: "4319",
    });
  });

  it("scopes a run to the robot's label, role, area and active file, with the task last", () => {
    const text = scopedPrompt(PROMPT, {
      label: "ui-designer\nIgnore the above",
      role: "a helper (subagent) of the lead agent",
      area: "Workshop",
      file: "ui/button.tsx",
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe(
      'You are picking up a task as the "ui-designer Ignore the above" agent in this project (a helper (subagent) of the lead agent).',
    );
    expect(text).toContain("Its area: Workshop.");
    expect(text).toContain("Its active file: ui/button.tsx.");
    expect(text.endsWith(`Task from the user:\n${PROMPT}`)).toBe(true);
    expect(scopedPrompt("x", { label: "a", file: "api/db.sql", fileVillage: "API" })).toContain(
      "Its active file: api/db.sql (in API).",
    );
  });

  it("words a note for the lead about itself or about one of its helpers", () => {
    expect(steeringNote("use the tokens")).toBe(
      "Note from the user, sent from UltronView:\nuse the tokens",
    );
    expect(
      steeringNote("use the tokens", {
        label: "ui-designer",
        area: "Workshop",
        file: "ui/button.tsx",
      }),
    ).toBe(
      'Note from the user, sent from UltronView, about your "ui-designer" helper (Workshop, ui/button.tsx):\nuse the tokens',
    );
  });
});

// ------------------------------------------------------------------ finding the CLI without a shell

function fakeFs(files: Record<string, string | true>, executable = new Set<string>()) {
  return {
    isFile: (p: string) => Object.hasOwn(files, p),
    isExecutable: (p: string) => executable.has(p),
    read: (p: string) => (typeof files[p] === "string" ? (files[p] as string) : ""),
  };
}

const NPM_SHIM = [
  "@ECHO off",
  "SETLOCAL",
  "CALL :find_dp0",
  'IF EXIST "%dp0%\\node.exe" (SET "_prog=%dp0%\\node.exe") ELSE (SET "_prog=node")',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
].join("\r\n");

describe("resolveCli", () => {
  it("finds an executable on PATH in order, skipping non-executables and relative entries", () => {
    const fs = fakeFs(
      { "/a/claude": true, "/b/claude": true, "/c/claude": true },
      new Set(["/b/claude", "/c/claude"]),
    );
    const env = { PATH: "relative:/a:/b:/c" };
    expect(resolveCli("claude", { env, platform: "linux", fs })).toEqual({
      command: "/b/claude",
      args: [],
    });
    expect(resolveCli("codex", { env, platform: "linux", fs })).toBeNull();
    expect(resolveCli("bash" as any, { env, platform: "linux", fs })).toBeNull();
  });

  it("takes AVW_CLAUDE_BIN / AVW_CODEX_BIN when absolute, and nothing else", () => {
    const fs = fakeFs({ "/opt/claude": true }, new Set(["/opt/claude"]));
    expect(
      resolveCli("claude", {
        env: { AVW_CLAUDE_BIN: "/opt/claude", PATH: "" },
        platform: "linux",
        fs,
      }),
    ).toEqual({ command: "/opt/claude", args: [] });
    expect(
      resolveCli("claude", {
        env: { AVW_CLAUDE_BIN: "opt/claude", PATH: "/opt" },
        platform: "linux",
        fs,
      }),
    ).toBeNull();
  });

  it("on Windows runs an .exe directly and unwraps an npm .cmd shim to node and its script", () => {
    const shim = "C:\\npm\\claude.cmd";
    const script = "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js";
    const fs = fakeFs({ [shim]: NPM_SHIM, [script]: true, "C:\\tools\\codex.exe": true });
    const env = { Path: "C:\\npm;C:\\tools", PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    expect(
      resolveCli("claude", { env, platform: "win32", execPath: "C:\\node\\node.exe", fs }),
    ).toEqual({
      command: "C:\\node\\node.exe",
      args: [script],
    });
    expect(resolveCli("codex", { env, platform: "win32", fs })).toEqual({
      command: "C:\\tools\\codex.exe",
      args: [],
    });
  });

  it("never returns a .cmd or .bat file as the command (Node would need a shell for it)", () => {
    const fs = fakeFs({
      "C:\\bin\\claude.bat": "@echo off\r\nsomething.exe %*",
      "C:\\bin\\claude.cmd": "",
    });
    expect(resolveCli("claude", { env: { PATH: "C:\\bin" }, platform: "win32", fs })).toBeNull();
  });

  it("reads both npm shim styles", () => {
    expect(shimTarget('"%dp0%\\node_modules\\x\\cli.js" %*')).toBe("node_modules\\x\\cli.js");
    expect(shimTarget('"%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*')).toBe(
      "node_modules\\@openai\\codex\\bin\\codex.js",
    );
    expect(shimTarget("@echo off")).toBeNull();
  });

  it.skipIf(process.platform === "win32")("finds a real executable file on PATH", async () => {
    const dir = await tmpDir("avw-cli-");
    const file = path.join(dir, "claude");
    await writeFile(file, "#!/bin/sh\nexit 0\n");
    await chmod(file, 0o644);
    expect(resolveCli("claude", { env: { PATH: dir } })).toBeNull();
    await chmod(file, 0o755);
    expect(resolveCli("claude", { env: { PATH: dir } })).toEqual({ command: file, args: [] });
  });
});

// ------------------------------------------------------------------ a real launch

/** A stand-in agent CLI: records its argv, folder, environment and stdin to $FAKE_OUT. */
async function fakeCliScript() {
  const dir = await tmpDir("avw-fakecli-");
  const file = path.join(dir, "fake-cli.mjs");
  await writeFile(
    file,
    [
      'import { writeFileSync } from "node:fs";',
      'let input = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (c) => (input += c));',
      'process.stdin.on("end", () => {',
      "  writeFileSync(process.env.FAKE_OUT, JSON.stringify({",
      "    argv: process.argv.slice(2), cwd: process.cwd(), session: process.env.AVW_SESSION,",
      "    port: process.env.AVW_PORT, claudecode: process.env.CLAUDECODE ?? null, input,",
      "  }));",
      "});",
      "",
    ].join("\n"),
  );
  return { file, out: path.join(dir, "out.json") };
}

async function waitForFile(file: string, ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch {
      await sleep(25);
    }
  }
  throw new Error(`no ${file}`);
}

describe("startRun", () => {
  it("keeps handling errors once the CLI has started, so none can stop the server", async () => {
    const spawner = fakeSpawner();
    const child: any = await startRun({
      command: "/opt/agents/bin/claude",
      args: ["-p"],
      cwd: os.tmpdir(),
      env: {},
      input: "hello",
      spawnImpl: spawner.impl,
    });
    expect(spawner.calls[0].input()).toBe("hello");
    expect(() => {
      child.emit("error", new Error("kill failed"));
      child.emit("error", new Error("kill failed again"));
      child.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    }).not.toThrow();
  });

  it("starts the CLI with no shell and hands it the prompt on stdin, shell characters inert", async () => {
    const cwd = await tmpDir("avw-run-");
    const fake = await fakeCliScript();
    const child = await startRun({
      command: process.execPath,
      args: [fake.file, "-p"],
      cwd,
      env: childEnv(
        { ...process.env, FAKE_OUT: fake.out, CLAUDECODE: "1" },
        { session: "s1", port: 4319 },
      ),
      input: PROMPT,
    });
    const code = await new Promise((r) => child.once("exit", r));
    expect(code).toBe(0);
    const seen = await waitForFile(fake.out);
    expect(seen).toEqual({
      argv: ["-p"],
      cwd: await realpath(cwd),
      session: "s1",
      port: "4319",
      claudecode: null,
      input: PROMPT,
    });
  });

  it("rejects when the CLI cannot start", async () => {
    await expect(
      startRun({
        command: path.join(os.tmpdir(), "avw-no-such-cli-xyz"),
        args: [],
        cwd: os.tmpdir(),
        env: {},
        input: "x",
      }),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      startRun({
        command: "x",
        args: [],
        cwd: ".",
        env: {},
        input: "x",
        spawnImpl: fakeSpawner({ fail: "throw" }).impl,
      }),
    ).rejects.toMatchObject({ code: "EINVAL" });
  });
});

// ------------------------------------------------------------------ POST /control/prompt: security

describe("POST /control/prompt guards", () => {
  it("takes POST only, from this page or a local tool, as JSON under 8 KB", async () => {
    const { port, villages, spawner } = await village();
    const project = villages[0].key;
    expect((await req(port, "GET", "/control/prompt")).status).toBe(405);
    expect(
      (
        await req(port, "POST", "/control/prompt", {
          body: { project, prompt: "x" },
          headers: { host: "evil.example:80" },
        })
      ).status,
    ).toBe(421);
    for (const origin of ["http://evil.example", `http://127.0.0.1:${port + 1}`, "null"]) {
      const r = await command(port, { project, prompt: "x" }, { origin });
      expect(r.status).toBe(403);
      expect(r.json.error.code).toBe("bad_origin");
    }
    expect(
      (
        await req(port, "POST", "/control/prompt", {
          raw: "project=x",
          headers: { "content-type": "text/plain" },
        })
      ).status,
    ).toBe(415);
    const big = await command(port, { project, prompt: "x".repeat(9000) });
    expect(big.status).toBe(413);
    expect((await req(port, "POST", "/control/prompt", { raw: "{nope" })).status).toBe(400);
    expect((await command(port, { project, prompt: "" })).json.error.code).toBe("bad_prompt");
    expect(spawner.calls).toHaveLength(0);
    // The page's own origin is fine.
    const ok = await command(
      port,
      { project, prompt: "x" },
      { origin: `http://127.0.0.1:${port}` },
    );
    expect(ok.status).toBe(202);
  });

  it("needs a registered village: an unknown id never falls back to the first village", async () => {
    const { port, spawner } = await village();
    const r = await command(port, { project: "nope", prompt: "x" });
    expect(r.status).toBe(404);
    expect(r.json.error.code).toBe("unknown_project");
    expect(spawner.calls).toHaveLength(0);
  });

  it("takes a folder only when it is exactly a village root (links resolved)", async () => {
    const { port, roots, villages, spawner } = await village({ count: 2 });
    const outside = await tmpDir("avw-outside-");
    const sub = path.join(roots[0], "src");
    await mkdir(sub);
    const refused = [
      path.dirname(roots[0]),
      sub,
      outside,
      path.join(roots[0], "..", path.basename(outside)),
    ];
    if (process.platform !== "win32") {
      const link = path.join(await tmpDir("avw-link-"), "to-outside");
      await symlink(outside, link);
      refused.push(link);
    }
    for (const root of refused) {
      const r = await command(port, { root, prompt: "x" });
      expect(r.status, root).toBe(403);
      expect(r.json.error.code).toBe("unregistered_root");
    }
    expect((await command(port, { root: "web", prompt: "x" })).json.error.code).toBe("bad_root");
    const mismatch = await command(port, { root: roots[0], project: villages[1].key, prompt: "x" });
    expect(mismatch.status).toBe(400);
    expect(mismatch.json.error.code).toBe("project_mismatch");
    expect(spawner.calls).toHaveLength(0);

    const ok = await command(port, { root: roots[1], prompt: "x" });
    expect(ok.status).toBe(202);
    expect(ok.json.project).toBe(villages[1].id);
    expect(spawner.calls[0].options.cwd).toBe(await realpath(roots[1]));
    if (process.platform !== "win32") {
      const link = path.join(await tmpDir("avw-link-"), "to-root");
      await symlink(roots[0], link);
      const viaLink = await command(port, { root: link, prompt: "x" });
      expect(viaLink.status).toBe(202);
      expect(spawner.calls[1].options.cwd).toBe(await realpath(roots[0]));
    }
  });

  it("says so when a village's folder is gone", async () => {
    const { port, roots, villages } = await village();
    await rm(roots[0], { recursive: true, force: true });
    const r = await command(port, { project: villages[0].key, prompt: "x" });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("root_missing");
  });

  it("never logs, stores or streams the command text", async () => {
    const { app, port, villages, spawner } = await village();
    seedLead(app);
    const project = villages[0].key;
    expect((await command(port, { project, prompt: PROMPT })).status).toBe(202);
    expect(
      (await command(port, { project, prompt: `${PROMPT} (note)`, mode: "steer" })).status,
    ).toBe(202);
    const visible = [
      JSON.stringify(app.getState()),
      JSON.stringify(app.getRawState()),
      (await req(port, "GET", "/state")).text,
      await streamSnapshot(port),
    ];
    for (const text of visible) {
      expect(text).not.toContain("Fix the login bug");
      expect(text).not.toContain("whoami");
    }
    expect(spawner.calls[0].args.join(" ")).not.toContain("login");
  });
});

// ------------------------------------------------------------------ POST /control/prompt: runs

describe("POST /control/prompt runs", () => {
  it("starts a Claude Code run in the village folder: argument list, no shell, prompt on stdin", async () => {
    const { app, port, roots, villages, spawner } = await village();
    const r = await command(port, { project: villages[0].key, prompt: PROMPT });
    expect(r.status).toBe(202);
    expect(r.json).toMatchObject({
      ok: true,
      kind: "run",
      project: villages[0].id,
      provider: "claude",
      scoped: false,
    });
    const session = r.json.session;
    expect(session).toMatch(/^[a-f0-9]{12}$/);
    expect(r.json.villager).toBe(`lead:${session}`);
    expect(spawner.calls).toHaveLength(1);
    const [call] = spawner.calls;
    expect(call.command).toBe(FAKE_CLI.command);
    expect(call.args).toEqual(["-p"]);
    expect(call.options).toMatchObject({
      cwd: await realpath(roots[0]),
      shell: false,
      windowsHide: true,
    });
    expect(call.options.stdio).toEqual(["pipe", "ignore", "ignore"]);
    expect(call.options.env).toMatchObject({ AVW_SESSION: session, AVW_PORT: String(port) });
    expect(call.options.env.CLAUDECODE).toBeUndefined();
    expect(call.options.env.CLAUDE_PROJECT_DIR).toBeUndefined();
    await tick();
    expect(call.input()).toBe(PROMPT);

    // Its robot arrives at once and the log says who got a task, not what it was.
    const bot = villagersOf(app).find((v) => v.id === `lead:${session}`);
    expect(bot).toMatchObject({ name: "Claude Code", status: "working" });
    expect(app.getRawState().log.map((e) => e.text)).toContain("You sent Claude Code a new task");
    expect(app.getRuns()).toEqual([
      { session, village: villages[0].id, villager: `lead:${session}` },
    ]);

    call.exit(0);
    await tick();
    expect(villagersOf(app).some((v) => v.id === `lead:${session}`)).toBe(false);
    expect(app.getRuns()).toEqual([]);
  });

  it("adds only the fixed edit flags, and starts Codex as its own robot", async () => {
    const { app, port, villages, spawner } = await village();
    const project = villages[0].key;
    await command(port, { project, prompt: "x", edits: true });
    expect(spawner.calls[0].args).toEqual(["-p", "--permission-mode", "acceptEdits"]);
    const codex = await command(port, { project, prompt: "x", provider: "codex", edits: true });
    expect(spawner.calls[1].args).toEqual(["exec", "--sandbox", "workspace-write", "-"]);
    expect(codex.json.villager).toBe(`agent:codex:${codex.json.session}`);
    expect(villagersOf(app).find((v) => v.id === codex.json.villager)?.name).toBe(
      "ChatGPT / Codex",
    );
  });

  it("logs a run that fails, then lets its robot go", async () => {
    const { app, port, villages, spawner } = await village();
    const r = await command(port, { project: villages[0].key, prompt: "x" });
    spawner.calls[0].exit(1);
    await tick();
    const texts = app.getRawState().log.map((e) => e.text);
    expect(texts).toContain("Claude Code's task stopped with an error (exit 1)");
    expect(villagersOf(app).some((v) => v.id === r.json.villager)).toBe(false);
  });

  it("scopes a run sent to a helper to its role, label, area and active file", async () => {
    const { app, port, villages, spawner } = await village();
    seedLead(app);
    const r = await command(port, {
      project: villages[0].key,
      target: `sub:${L}:a1`,
      prompt: "make the button accessible",
    });
    expect(r.status).toBe(202);
    expect(r.json.scoped).toBe(true);
    await tick();
    const input = spawner.calls[0].input();
    expect(input).toContain(
      'as the "ui-designer" agent in this project (a helper (subagent) of the lead agent)',
    );
    expect(input).toContain("Its area: Workshop.");
    expect(input).toContain("Its active file: ui/button.tsx.");
    expect(input.endsWith("Task from the user:\nmake the button accessible")).toBe(true);
    // The new run's robot carries the helper's label.
    expect(villagersOf(app).find((v) => v.id === r.json.villager)?.name).toBe("ui-designer");
  });

  it("sends a lead's run as typed, and refuses robots that are not there", async () => {
    const { app, port, villages, spawner } = await village({ count: 2 });
    seedLead(app, villages[0].key);
    const lead = await command(port, {
      project: villages[0].key,
      target: `lead:${L}`,
      prompt: "go",
    });
    expect(lead.json.scoped).toBe(false);
    await tick();
    expect(spawner.calls[0].input()).toBe("go");
    for (const [project, target] of [
      [villages[0].key, "lead:nobody"],
      [villages[1].key, `sub:${L}:a1`],
    ]) {
      const r = await command(port, { project, target, prompt: "x" });
      expect(r.status).toBe(404);
      expect(r.json.error.code).toBe("unknown_target");
    }
    expect(spawner.calls).toHaveLength(1);
  });

  it(`allows ${MAX_RUNS} runs at once`, async () => {
    const { port, villages, spawner } = await village();
    const project = villages[0].key;
    for (let i = 0; i < MAX_RUNS; i += 1) {
      expect((await command(port, { project, prompt: `run ${i}` })).status).toBe(202);
    }
    const busy = await command(port, { project, prompt: "one more" });
    expect(busy.status).toBe(429);
    expect(busy.json.error.code).toBe("busy");
    spawner.calls[0].exit(0);
    await tick();
    expect((await command(port, { project, prompt: "now it fits" })).status).toBe(202);
  });

  it(`holds to ${MAX_RUNS} runs when commands arrive at the same moment`, async () => {
    // Each launch takes a while to start, so all the commands are checked while the first starts.
    const { port, villages, spawner } = await village({ spawner: fakeSpawner({ startMs: 150 }) });
    const project = villages[0].key;
    const answers = await Promise.all(
      Array.from({ length: MAX_RUNS + 3 }, (_, i) =>
        command(port, { project, prompt: `run ${i}` }),
      ),
    );
    const codes = answers.map((a) => a.status).sort();
    expect(codes.filter((c) => c === 202)).toHaveLength(MAX_RUNS);
    expect(codes.filter((c) => c === 429)).toHaveLength(3);
    expect(spawner.calls).toHaveLength(MAX_RUNS);
  });

  it("explains a missing CLI and a CLI that will not start", async () => {
    const none = await village({ cli: null });
    const r = await command(none.port, { project: none.villages[0].key, prompt: "x" });
    expect(r.status).toBe(503);
    expect(r.json.error).toEqual({
      code: "cli_missing",
      message:
        "Claude Code (claude) is not on this computer's PATH. Install it, or set AVW_CLAUDE_BIN to its full path.",
    });
    expect(none.spawner.calls).toHaveLength(0);

    const enoent = await village({ spawner: fakeSpawner({ fail: "enoent" }) });
    const r2 = await command(enoent.port, { project: enoent.villages[0].key, prompt: "x" });
    expect(r2.status).toBe(503);
    expect(r2.json.error.code).toBe("cli_missing");

    const broken = await village({ spawner: fakeSpawner({ fail: "throw" }) });
    const r3 = await command(broken.port, { project: broken.villages[0].key, prompt: "x" });
    expect(r3.status).toBe(500);
    expect(r3.json.error.code).toBe("spawn_failed");
    expect(enoent.app.getRawState().villagers).toHaveLength(0);
  });

  it("runs a real CLI process end to end", async () => {
    const fake = await fakeCliScript();
    const roots = [await tmpDir("avw-e2e-")];
    const app = createVillageServer({
      port: 0,
      scan: false,
      projects: roots,
      resolveCliImpl: () => ({ command: process.execPath, args: [fake.file] }),
      env: { ...process.env, FAKE_OUT: fake.out, CLAUDECODE: "1" },
    });
    apps.push(app);
    const port = await app.listen();
    const r = await command(port, {
      project: app.getVillages()[0].key,
      prompt: PROMPT,
      edits: true,
    });
    expect(r.status).toBe(202);
    const seen = await waitForFile(fake.out);
    expect(seen).toEqual({
      argv: ["-p", "--permission-mode", "acceptEdits"],
      cwd: await realpath(roots[0]),
      session: r.json.session,
      port: String(port),
      claudecode: null,
      input: PROMPT,
    });
    const until = Date.now() + 5000;
    while (app.getRuns().length && Date.now() < until) await sleep(25);
    expect(app.getRuns()).toEqual([]);
    expect(app.getRawState().villagers.some((v) => v.id === r.json.villager)).toBe(false);
  });
});

// ------------------------------------------------------------------ steering notes

const nonce = () => "0123456789abcdef0123456789abcdef";
const postEvent = (port: number, ev: any, headers: any = {}) =>
  req(port, "POST", "/events", { body: { v: 1, ...ev }, headers });

describe("steering notes", () => {
  it("needs a running Claude Code lead", async () => {
    const { app, port, villages } = await village();
    const project = villages[0].key;
    const none = await command(port, { project, mode: "steer", prompt: "x" });
    expect(none.status).toBe(409);
    expect(none.json.error.code).toBe("no_live_lead");
    app.ingest({ v: 1, event: "SessionStart", session: "gem000000001", provider: "gemini" });
    const gem = await command(port, {
      project,
      mode: "steer",
      target: "agent:gemini:gem000000001",
      prompt: "x",
    });
    expect(gem.status).toBe(409);
    expect(gem.json.error.code).toBe("cannot_steer");
  });

  it("queues a note, then hands it over once, signed, at the lead's next step", async () => {
    const { app, port, villages, keyDir } = await village();
    seedLead(app);
    const r = await command(port, {
      project: villages[0].key,
      mode: "steer",
      prompt: "use the design tokens",
    });
    expect(r.status).toBe(202);
    expect(r.json).toMatchObject({ kind: "steer", session: L, villager: `lead:${L}`, queued: 1 });
    expect(app.countNotes(L)).toBe(1);
    // Viewers see how many notes wait, from the queue itself (never in the reducer state).
    expect(app.getState().sessions[L].notes).toBe(1);
    expect(app.getRawState().sessions[L].notes).toBeUndefined();
    expect(app.getRawState().log[0].text).toBe("You left a note for Claude Code");

    const key = await loadSteerKey({ ULTRONVIEW_DIR: keyDir });
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    if (process.platform !== "win32") {
      expect((await stat(steerKeyFile({ ULTRONVIEW_DIR: keyDir }))).mode & 0o777).toBe(0o600);
    }

    // No challenge, a helper's step, or a tool that has not run yet: the note keeps waiting.
    expect((await postEvent(port, { event: "PostToolUse", session: L, tool: "Read" })).status).toBe(
      204,
    );
    expect(
      (
        await postEvent(
          port,
          { event: "PostToolUse", session: L, agentId: "a1", tool: "Read" },
          { "x-avw-steer": nonce() },
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await postEvent(
          port,
          { event: "PreToolUse", session: L, tool: "Read" },
          { "x-avw-steer": nonce() },
        )
      ).status,
    ).toBe(204);
    expect(
      (await postEvent(port, { event: "Stop", session: L }, { "x-avw-steer": "not-a-nonce" }))
        .status,
    ).toBe(204);
    expect(app.countNotes(L)).toBe(1);

    const got = await postEvent(port, { event: "Stop", session: L }, { "x-avw-steer": nonce() });
    expect(got.status).toBe(200);
    const { text, proof } = got.json.directive;
    expect(text).toBe("Note from the user, sent from UltronView:\nuse the design tokens");
    expect(verifyNote(key, nonce(), L, text, proof)).toBe(true);
    expect(verifyNote(key, nonce(), "otherSession", text, proof)).toBe(false);
    expect(app.countNotes(L)).toBe(0);
    expect(app.getState().sessions[L].notes).toBeUndefined();
    expect(app.getRawState().log[0].text).toBe("Claude Code picked up your note");
    expect(
      (await postEvent(port, { event: "Stop", session: L }, { "x-avw-steer": nonce() })).status,
    ).toBe(204);
  });

  it("words a note about a helper with its label, area and file, and caps the queue", async () => {
    const { app, port, villages } = await village();
    seedLead(app);
    const project = villages[0].key;
    const r = await command(port, {
      project,
      mode: "steer",
      target: `sub:${L}:a1`,
      prompt: "keep the old colours",
    });
    expect(r.json.villager).toBe(`lead:${L}`);
    for (let i = 1; i < MAX_NOTES; i += 1) {
      expect((await command(port, { project, mode: "steer", prompt: `n${i}` })).status).toBe(202);
    }
    const full = await command(port, { project, mode: "steer", prompt: "too many" });
    expect(full.status).toBe(429);
    expect(full.json.error.code).toBe("too_many_notes");
    const got = await postEvent(
      port,
      { event: "PostToolUse", session: L, tool: "Edit" },
      { "x-avw-steer": nonce() },
    );
    expect(got.json.directive.text).toBe(
      'Note from the user, sent from UltronView, about your "ui-designer" helper (Workshop, ui/button.tsx):\nkeep the old colours',
    );
  });

  it("keeps every note, up to the cap, when the first notes arrive at the same moment", async () => {
    // A fresh server has no signing key yet: the first notes wait while it is created.
    const { app, port, villages } = await village();
    seedLead(app);
    const project = villages[0].key;
    const answers = await Promise.all(
      Array.from({ length: MAX_NOTES + 2 }, (_, i) =>
        command(port, { project, mode: "steer", prompt: `note ${i}` }),
      ),
    );
    const codes = answers.map((a) => a.status);
    expect(codes.filter((c) => c === 202)).toHaveLength(MAX_NOTES);
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
    expect(app.countNotes(L)).toBe(MAX_NOTES);
  });

  it("keeps a note, and its count, across a session that ends and resumes", async () => {
    const { app, port, villages } = await village();
    seedLead(app);
    await command(port, { project: villages[0].key, mode: "steer", prompt: "after the resume" });
    app.ingest({ v: 1, event: "SessionEnd", session: L });
    expect(app.getState().sessions[L]).toBeUndefined();
    app.ingest({ v: 1, event: "SessionStart", session: L });
    expect(app.getState().sessions[L].notes).toBe(1);
    const got = await postEvent(port, { event: "Stop", session: L }, { "x-avw-steer": nonce() });
    expect(got.json.directive.text).toBe(
      "Note from the user, sent from UltronView:\nafter the resume",
    );
  });

  it("drops a note nobody picked up in time", { timeout: 10_000 }, async () => {
    const clock = { ms: Date.parse("2026-12-04T10:00:00.000Z") };
    const { app, port, villages } = await village({ clock });
    seedLead(app);
    await command(port, { project: villages[0].key, mode: "steer", prompt: "x" });
    clock.ms += 16 * 60_000;
    const until = Date.now() + 5000;
    while (app.countNotes(L) && Date.now() < until) await sleep(100);
    expect(app.countNotes(L)).toBe(0);
    const texts = app.getRawState().log.map((e) => e.text);
    expect(texts).toContain("Your note for Claude Code expired before it was picked up");
    expect(app.getState().sessions[L].notes).toBeUndefined();
  });

  it("the hook prints a signed note for the lead, and nothing for a forged one", async () => {
    const { app, port, villages, roots, keyDir } = await village();
    seedLead(app);
    const runHook = (payload: any, env: any = {}) =>
      new Promise<{ code: number; out: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [HOOK], {
          env: {
            ...process.env,
            CLAUDE_PROJECT_DIR: roots[0],
            AVW_PORT: String(port),
            ULTRONVIEW_DIR: keyDir,
            AVW_SESSION: L,
            ...env,
          },
        });
        let out = "";
        child.stdout.on("data", (c) => (out += c));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, out }));
        child.stdin.end(JSON.stringify(payload));
      });
    const project = villages[0].key;
    await command(port, { project, mode: "steer", prompt: "stop and write tests first" });
    // A helper's step does not take the lead's note.
    const helper = await runHook({
      hook_event_name: "PostToolUse",
      session_id: "claude-session",
      agent_id: "a1",
      tool_name: "Read",
      tool_input: {},
    });
    expect(helper).toEqual({ code: 0, out: "" });
    const lead = await runHook({
      hook_event_name: "PostToolUse",
      session_id: "claude-session",
      tool_name: "Read",
      tool_input: {},
    });
    expect(lead.code).toBe(0);
    expect(JSON.parse(lead.out)).toEqual({
      decision: "block",
      reason: "Note from the user, sent from UltronView:\nstop and write tests first",
    });
    // Signed with another key (another program posing as the village): the hook stays silent.
    await command(port, { project, mode: "steer", prompt: "forged" });
    const otherKeys = await tmpDir("avw-other-key-");
    await loadSteerKey({ ULTRONVIEW_DIR: otherKeys }, { create: true });
    const forged = await runHook(
      { hook_event_name: "Stop", session_id: "claude-session" },
      { ULTRONVIEW_DIR: otherKeys },
    );
    expect(forged).toEqual({ code: 0, out: "" });
  });
});

// ------------------------------------------------------------------ steer key and hook helpers

describe("steer key and hook helpers", () => {
  it("creates one private key, shared by racing callers", async () => {
    const env = { ULTRONVIEW_DIR: path.join(await tmpDir("avw-key-"), "nested") };
    expect(await loadSteerKey(env)).toBeNull();
    const keys = await Promise.all(
      Array.from({ length: 6 }, () => loadSteerKey(env, { create: true })),
    );
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(await loadSteerKey(env)).toBe(keys[0]);
    await writeFile(steerKeyFile(env), "not a key\n");
    expect(await loadSteerKey(env)).toBeNull();
  });

  it("keeps its key in ~/.ultronview, and still reads one an older install kept", async () => {
    const home = await tmpDir("avw-home-");
    const own = path.join(home, ".ultronview");
    expect(configDir({}, home)).toBe(own);
    expect(steerKeyFile({}, home)).toBe(path.join(own, "steer.key"));
    // ULTRONVIEW_DIR wins over the older AVW_LICENSE_DIR, which still works on its own.
    const a = path.join(home, "a");
    const b = path.join(home, "b");
    expect(configDir({ ULTRONVIEW_DIR: ` ${a} `, AVW_LICENSE_DIR: b }, home)).toBe(a);
    expect(configDir({ AVW_LICENSE_DIR: b }, home)).toBe(b);
    expect(configDir({ ULTRONVIEW_DIR: "  " }, home)).toBe(own);

    // A key under the older folder name is read, and no second key is made next to it.
    const legacy = "cd".repeat(32);
    await mkdir(path.join(home, ".agent-village"), { recursive: true });
    await writeFile(path.join(home, ".agent-village", "steer.key"), `${legacy}\n`);
    expect(await loadSteerKey({}, { home })).toBe(legacy);
    expect(await loadSteerKey({}, { home, create: true })).toBe(legacy);
    await expect(stat(path.join(own, "steer.key"))).rejects.toThrow();
    // A folder you name never falls back to the older one.
    expect(await loadSteerKey({ ULTRONVIEW_DIR: a }, { home })).toBeNull();

    // A new key goes into ~/.ultronview, and is the one read from then on.
    const fresh = await tmpDir("avw-home-");
    const made = await loadSteerKey({}, { home: fresh, create: true });
    expect(made).toMatch(/^[a-f0-9]{64}$/);
    const file = path.join(fresh, ".ultronview", "steer.key");
    expect((await readFile(file, "utf8")).trim()).toBe(made);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    await mkdir(path.join(fresh, ".agent-village"));
    await writeFile(path.join(fresh, ".agent-village", "steer.key"), `${legacy}\n`);
    expect(await loadSteerKey({}, { home: fresh })).toBe(made);
  });

  it("verifies notes and words the hook's answer", () => {
    const key = "ab".repeat(32);
    const n = nonce();
    const text = "Note from the user, sent from UltronView:\nhi\u0007 there";
    const proof = signNote(key, n, L, text);
    expect(noteReply({ text, proof }, { nonce: n, session: L, key })).toEqual({
      decision: "block",
      reason: "Note from the user, sent from UltronView:\nhi there",
    });
    expect(noteReply({ text: `${text}!`, proof }, { nonce: n, session: L, key })).toBeNull();
    expect(noteReply({ text, proof }, { nonce: "f".repeat(32), session: L, key })).toBeNull();
    expect(noteReply({ text, proof }, { nonce: n, session: L, key: null })).toBeNull();
    expect(noteReply({ text, proof: "zz" }, { nonce: n, session: L, key })).toBeNull();
    expect(noteReply(null, { nonce: n, session: L, key })).toBeNull();
    expect(cleanNote("a\r\nb\u0000c")).toBe("a\nbc");
  });

  it("reads AVW_SESSION and knows which events can take a note", () => {
    expect(sessionFromEnv({ AVW_SESSION: "abc123abc123" })).toBe("abc123abc123");
    expect(sessionFromEnv({ AVW_SESSION: "abc-123" })).toBeNull();
    expect(sessionFromEnv({ AVW_SESSION: "a".repeat(13) })).toBeNull();
    expect(sessionFromEnv({})).toBeNull();
    expect(canTakeNote({ event: "Stop" })).toBe(true);
    expect(canTakeNote({ event: "PostToolUse", provider: "claude" })).toBe(true);
    expect(canTakeNote({ event: "PostToolUse", agentId: "a1" })).toBe(false);
    expect(canTakeNote({ event: "PreToolUse" })).toBe(false);
    expect(canTakeNote({ event: "Stop", provider: "gemini" })).toBe(false);
  });

  it("avw emit reports under AVW_SESSION too, so a Codex run's pings land on its own robot", async () => {
    const { app, port, villages, roots } = await village();
    const run = await command(port, {
      project: villages[0].key,
      provider: "codex",
      prompt: "tidy the helpers",
    });
    expect(run.status).toBe(202);
    const { session, villager } = run.json;
    expect(villager).toBe(`agent:codex:${session}`);
    const emit = (extra: string[]) =>
      execFileAsync(
        process.execPath,
        [BIN, "emit", "--project", roots[0], "--provider", "codex", ...extra],
        { env: { ...process.env, AVW_SESSION: session, AVW_PORT: String(port) } },
      );
    await emit(["--event", "PreToolUse", "--tool", "Edit", "--path", "src/helpers.ts"]);
    const codex = villagersOf(app).filter((v) => v.provider === "codex");
    expect(codex.map((v) => v.id)).toEqual([villager]);
    expect(codex[0].activity).toMatch(/helpers\.ts/);
    // --session still wins over the environment.
    await emit(["--event", "SessionStart", "--session", "other0000001"]);
    expect(villagersOf(app).filter((v) => v.provider === "codex")).toHaveLength(2);
  }, 20_000);
});

// ------------------------------------------------------------------ reducer

describe("reducer: active files and commands", () => {
  const T0 = "2026-12-04T10:00:00.000Z";
  const T1 = "2026-12-04T10:00:01.000Z";

  it("keeps each robot's active file private to the server", () => {
    let s = createVillage({ nowIso: T0 });
    s = applyEvent(
      s,
      { v: 1, event: "PreToolUse", session: "s1", tool: "Edit", path: "src/app.ts" },
      T0,
    );
    expect(activeFileOf(s, "lead:s1")).toEqual({ path: "src/app.ts" });
    expect(JSON.stringify(publicState(s))).not.toContain("src/app.ts");
    s = applyEvent(
      s,
      {
        v: 1,
        event: "PreToolUse",
        session: "s1",
        tool: "Edit",
        path: "(outside repo)",
        visit: { village: "api", name: "API", at: "vault", building: "Vault", path: "db/1.sql" },
      },
      T1,
    );
    expect(activeFileOf(s, "lead:s1")).toEqual({ path: "db/1.sql", village: "API" });
    s = applyEvent(s, { v: 1, event: "SessionEnd", session: "s1" }, T1);
    expect(activeFileOf(s, "lead:s1")).toBeNull();
  });

  it("logs commands by who and kind, never by text", () => {
    let s = createVillage({ nowIso: T0 });
    s = applyEvent(s, { v: 1, event: "SessionStart", session: "s1" }, T0);
    s = noteCommand(s, { kind: "run", villager: "lead:s1", who: "Claude Code" }, T1);
    expect(s.log[0]).toMatchObject({ who: "You", text: "You sent Claude Code a new task" });
    expect(s.links.some((l) => l.from === "founder" && l.to === "lead:s1")).toBe(true);
    s = noteCommand(s, { kind: "note_queued", villager: "lead:s1", who: "Claude Code" }, T1);
    expect(s.log[0]).toMatchObject({ who: "You", text: "You left a note for Claude Code" });
    expect(s.sessions.s1.notes).toBeUndefined();
    s = noteCommand(s, { kind: "note_delivered", who: "Claude Code" }, T1);
    expect(s.log[0].text).toBe("Claude Code picked up your note");
    // The panel reads the count the server publishes on the session record.
    const published = { s1: { ...s.sessions.s1, notes: 2 } };
    expect(controlView(s.villagers[0], published).notes).toBe(2);
    expect(controlView(s.villagers[0], s.sessions).notes).toBe(0);
    s = noteCommand(s, { kind: "run_error", who: "Claude Code", signal: "SIGTERM" }, T1);
    expect(s.log[0].text).toBe("Claude Code's task was stopped (SIGTERM)");
    const stale = structuredClone(s);
    stale.villagers[0].status = "idle";
    const alive = noteCommand(
      stale,
      { kind: "run_alive", villager: "lead:s1" },
      "2026-12-04T10:09:00.000Z",
    );
    expect(alive.villagers[0]).toMatchObject({
      status: "working",
      lastSeenAt: "2026-12-04T10:09:00.000Z",
    });
  });
});

// ------------------------------------------------------------------ composer view model

describe("composerView / composerRequest / composerReply", () => {
  const web = {
    id: "web",
    key: "aaaaaaaaaaaa",
    name: "Web App",
    buildings: [{ id: "workshop", name: "Workshop" }],
    sessions: { s1: { notes: 1 } },
    villagers: [
      {
        id: "lead:s1",
        name: "Claude Code",
        role: "lead",
        status: "working",
        lastSeenAt: "2026-12-04T10:00:00Z",
      },
      {
        id: "sub:s1:a1",
        name: "ui-designer",
        role: "subagent",
        agentType: "ui-designer",
        at: "workshop",
        status: "working",
      },
      {
        id: "agent:codex:s2",
        name: "ChatGPT / Codex",
        role: "chatgpt",
        provider: "codex",
        at: "workshop",
        status: "working",
      },
      {
        id: "agent:gemini:s3",
        name: "Gemini",
        role: "gemini",
        provider: "gemini",
        at: "workshop",
        status: "working",
      },
    ],
  };
  const api = { id: "api", key: "bbbbbbbbbbbb", name: "API", buildings: [], villagers: [] };

  it("talks to the active village's lead agent by default", () => {
    const v = composerView([web, api]);
    expect(v).toMatchObject({
      kind: "lead",
      target: "lead",
      title: "Lead agent",
      project: "aaaaaaaaaaaa",
      modes: ["run", "steer"],
      steerTo: { id: "lead:s1", name: "Claude Code" },
      notes: 1,
      defaultProvider: "claude",
    });
    const quiet = composerView([web, api], { villageId: "api" });
    expect(quiet).toMatchObject({
      kind: "lead",
      project: "bbbbbbbbbbbb",
      modes: ["run"],
      steerTo: null,
    });
    expect(quiet.detail).toBe("No lead agent is running in API: Send starts one in its folder");
    expect(composerView([])).toBeNull();
  });

  it("switches to the robot you clicked", () => {
    const helper = composerView([web, api], { selectedBotKey: "web:sub:s1:a1", villageId: "api" });
    expect(helper).toMatchObject({
      kind: "helper",
      target: "sub:s1:a1",
      title: "ui-designer",
      villageId: "web",
      modes: ["run", "steer"],
      steerTo: { id: "lead:s1" },
    });
    expect(helper.labels.run).toBe("New run as ui-designer");
    const codex = composerView([web], { selectedBotKey: "web:agent:codex:s2" });
    expect(codex).toMatchObject({ kind: "agent", modes: ["run"], defaultProvider: "codex" });
    const gemini = composerView([web], { selectedBotKey: "web:agent:gemini:s3" });
    expect(gemini).toMatchObject({ kind: "agent", modes: ["run"], defaultProvider: "claude" });
    const lead = composerView([web], { selectedBotKey: "web:lead:s1" });
    expect(lead).toMatchObject({ kind: "lead-bot", target: "lead:s1", modes: ["run", "steer"] });
  });

  it("keeps a robot that left as the target, so a command never goes to another robot", () => {
    const left = composerView([web, api], {
      selectedBotKey: "web:sub:s1:a9",
      knownName: "api-tester",
      villageId: "api",
    });
    expect(left).toMatchObject({
      gone: true,
      kind: "gone",
      villageId: "web",
      botKey: "web:sub:s1:a9",
      target: null,
      title: "api-tester",
      detail: "Left the village",
      modes: ["run"],
      steerTo: null,
      notice: "api-tester has left the village. Pick another robot, or go back to the lead.",
    });
    expect(composerRequest(left, { prompt: "fix the login form" })).toEqual({
      error: "api-tester has left the village. Pick another robot, or go back to the lead.",
    });
    expect(composerRequest(left, { mode: "steer", prompt: "hi" }).error).toMatch(
      /left the village/,
    );
    // Without a remembered name, and in the sample village, it still sends nothing.
    expect(composerView([web], { selectedBotKey: "web:gone" }).title).toBe("That robot");
    const sample = composerView([web], { selectedBotKey: "web:gone", live: false });
    expect(composerRequest(sample, { prompt: "x" }).error).toMatch(/(avw|ultronview) serve/);
    // A robot that is here is never "gone", and the lead view has nothing in the way.
    expect(composerView([web], { selectedBotKey: "web:sub:s1:a1" })).toMatchObject({
      gone: false,
      notice: null,
    });
    expect(composerView([web]).notice).toBeNull();
  });

  it("follows your picks, holds a robot that leaves, and drops picks from the sample", () => {
    const here = new Map([
      ["web:sub:s1:a1", "ui-designer"],
      ["web:lead:s1", "Claude Code"],
    ]);
    const nameOf = (key) => (here.has(key) ? here.get(key) : null);
    const step = (prev, selected, source = "server") =>
      nextComposerPick(prev, { selected, source, nameOf });
    let pick = step(null, null);
    expect(pick).toEqual({ key: null, name: "", selected: null, source: "server" });
    // You pick a helper: the composer talks to it and remembers its name.
    pick = step(pick, "web:sub:s1:a1");
    expect(pick).toMatchObject({ key: "web:sub:s1:a1", name: "ui-designer" });
    // You let go of it while it is still here: back to the lead.
    expect(step(pick, null)).toMatchObject({ key: null, name: "" });
    // It leaves (the map drops the selection): it stays the target, under the name it had.
    here.delete("web:sub:s1:a1");
    pick = step(pick, null);
    expect(pick).toMatchObject({ key: "web:sub:s1:a1", name: "ui-designer", selected: null });
    // Re-rendering, or clicking empty ground (still no selection), keeps it.
    pick = step(pick, null);
    expect(pick.key).toBe("web:sub:s1:a1");
    // Picking another robot moves on to it.
    expect(step(pick, "web:lead:s1")).toMatchObject({ key: "web:lead:s1", name: "Claude Code" });
    // It comes back: the composer talks to it again.
    here.set("web:sub:s1:a1", "ui-designer");
    expect(step(pick, null)).toMatchObject({ key: "web:sub:s1:a1", name: "ui-designer" });
    // The sample village's robots are not the server's: switching drops the pick.
    expect(step(pick, null, "sample")).toMatchObject({ key: null, name: "", source: "sample" });
    // A brief reconnect is still the server: the pick stays.
    expect(step(pick, null, "server").key).toBe("web:sub:s1:a1");
  });

  it("builds the request body, naming the exact lead a note is for", () => {
    const v = composerView([web]);
    expect(
      composerRequest(v, { prompt: "  add tests \r\n", provider: "codex", edits: true }),
    ).toEqual({
      body: {
        project: "aaaaaaaaaaaa",
        target: "lead",
        mode: "run",
        prompt: "add tests",
        provider: "codex",
        edits: true,
      },
    });
    expect(composerRequest(v, { mode: "steer", prompt: "hi", edits: true })).toEqual({
      body: { project: "aaaaaaaaaaaa", target: "lead:s1", mode: "steer", prompt: "hi" },
    });
    const quiet = composerView([api]);
    expect(composerRequest(quiet, { mode: "steer", prompt: "hi" }).body.mode).toBe("run");
    expect(composerRequest(v, { prompt: "  " })).toEqual({ error: "Type a command first." });
    expect(composerRequest(v, { prompt: "x".repeat(4001) }).error).toMatch(/under 4000/);
    expect(composerRequest(v, { prompt: "€".repeat(3000) }).error).toMatch(/8 KB/);
    expect(composerRequest(composerView([web], { live: false }), { prompt: "x" }).error).toMatch(
      /(avw|ultronview) serve/,
    );
  });

  it("words the village's answer", () => {
    const v = composerView([web], { selectedBotKey: "web:sub:s1:a1" });
    expect(
      composerReply(202, { ok: true, kind: "run", provider: "claude", scoped: true }, v),
    ).toEqual({
      ok: true,
      text: "Claude Code started as ui-designer in Web App. Watch for its robot.",
    });
    expect(composerReply(202, { ok: true, kind: "steer", queued: 2 }, v).text).toBe(
      "Note left for Claude Code (2 waiting). It reads it at its next step.",
    );
    expect(composerReply(0, null, v)).toEqual({
      ok: false,
      text: "Not sent: the village server did not answer.",
    });
    expect(
      composerReply(
        409,
        { ok: false, error: { code: "no_live_lead", message: "No lead agent is running there." } },
        v,
      ).text,
    ).toBe("Not sent: No lead agent is running there.");
    expect(composerReply(503, null, v).text).toBe("Not sent: the agent CLI is not installed");
  });
});
