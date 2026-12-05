// @ts-nocheck
import { execFile, spawn } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { defaultServeArgs } from "../bin/avw.mjs";
import { isEntryPoint } from "../src/entry.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "avw.mjs");
const EXAMPLES = path.join(ROOT, "examples");

const dirs: string[] = [];
const procs: Array<ReturnType<typeof spawn>> = [];

afterEach(async () => {
  while (procs.length) {
    const p = procs.pop()!;
    if (p.exitCode === null && !p.killed) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1500);
        p.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        p.kill("SIGINT");
      });
    }
  }
  while (dirs.length) {
    await rm(dirs.pop()!, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as any).port;
      s.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

describe("avw CLI end-to-end against a temp sample project", () => {
  it("runs serve --project --demo, reads tasks & git, installs & removes hooks", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "avw-e2e-"));
    dirs.push(dir);
    await cp(EXAMPLES, dir, { recursive: true });

    // Initialize a real git commit inside the temp project
    await execFileAsync("git", ["init"], { cwd: dir });
    await execFileAsync("git", ["config", "user.name", "tester"], { cwd: dir });
    await execFileAsync("git", ["config", "user.email", "tester@example.com"], { cwd: dir });
    await execFileAsync("git", ["add", "."], { cwd: dir });
    await execFileAsync("git", ["commit", "-m", "feat: initial sample app [antigravity]"], {
      cwd: dir,
    });

    // Install and verify hooks point to this tool's absolute hook path
    const ins = await execFileAsync(process.execPath, [BIN, "hooks", "install", "--project", dir]);
    expect(ins.stdout).toContain("Added UltronView hooks");
    // A hook file in this checkout is not in npx's download cache, so there is no note about it.
    expect(ins.stdout).not.toContain("download cache");
    expect(ins.stdout).toContain(`then run: ultronview serve --project ${dir}`);
    const settings = JSON.parse(
      await readFile(path.join(dir, ".claude", "settings.local.json"), "utf8"),
    );
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain("src/hook.mjs");

    // Start `avw serve --project <dir> --demo --port <port>`
    const port = await freePort();
    const child = spawn(
      process.execPath,
      [BIN, "serve", "--project", dir, "--demo", "--port", String(port)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    procs.push(child);

    let stdout = "";
    child.stdout.on("data", (d) => (stdout += String(d)));

    // Wait until server announces its listening URL
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !stdout.includes(`127.0.0.1:${port}`)) {
      await new Promise((r) => setTimeout(r, 80));
    }
    expect(stdout).toContain(`UltronView (Acme Web App) on http://127.0.0.1:${port}`);

    // Wait briefly for initial repo scan to populate git + tasks
    await new Promise((r) => setTimeout(r, 350));

    const res = await fetch(`http://127.0.0.1:${port}/state`);
    expect(res.status).toBe(200);
    const state: any = await res.json();
    expect(state.projectName).toBe("Acme Web App");
    expect(state.demo).toBe(true);
    expect(state.buildings.find((b: any) => b.id === "api")?.tasks).toEqual({
      done: 1,
      review: 1,
      inProgress: 0,
      todo: 0,
    });
    expect(state.git.recent[0].by).toBe("antigravity");
    expect(state.fleet.squads.map((s: any) => s.id)).toEqual(["api", "web", "qa", "ops"]);

    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    expect(html).toContain("tab-fleet");
    expect(html).toContain("btn-fullscreen");
    expect(html).toContain("btn-theme");

    // Send a live event from another AI tool via `avw emit`
    await execFileAsync(process.execPath, [
      BIN,
      "emit",
      "--project",
      dir,
      "--port",
      String(port),
      "--provider",
      "chatgpt",
      "--event",
      "PreToolUse",
      "--tool",
      "Edit",
      "--path",
      "src/api/auth.ts",
    ]);
    const afterEmit: any = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    expect(afterEmit.villagers.some((v: any) => v.role === "chatgpt" && v.at === "api")).toBe(true);

    // Verify `avw prompt` outputs an auto-start prompt
    const pr = await execFileAsync(process.execPath, [BIN, "prompt", "--project", dir]);
    expect(pr.stdout).toContain("Auto-start prompt");
    expect(pr.stdout).toContain("ensure");

    // Cleanly remove hooks
    const rem = await execFileAsync(process.execPath, [BIN, "hooks", "remove", "--project", dir]);
    expect(rem.stdout).toContain("Removed UltronView hooks");
  });

  it("exits 1 with a plain-words error when agents-village.config.json is invalid", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "avw-bad-cli-"));
    dirs.push(dir);
    await writeFile(path.join(dir, "agents-village.config.json"), '{"port": "nope"}', "utf8");
    let errText = "";
    let code = 0;
    try {
      await execFileAsync(process.execPath, [BIN, "serve", "--project", dir]);
    } catch (e: any) {
      code = e.code;
      errText = e.stderr;
    }
    expect(code).toBe(1);
    expect(errText).toMatch(/port/i);
  });
});

/** A throwaway copy of the files `avw help` loads, so no link made by these tests points into the repo. */
async function copyCli(into: string): Promise<string> {
  await cp(path.join(ROOT, "bin"), path.join(into, "bin"), { recursive: true });
  await cp(path.join(ROOT, "src"), path.join(into, "src"), { recursive: true });
  await mkdir(path.join(into, "public"), { recursive: true });
  await cp(
    path.join(ROOT, "public", "project-theme.mjs"),
    path.join(into, "public", "project-theme.mjs"),
  );
  return into;
}

describe("starting ultronview through the links an npm install makes", () => {
  it("tells the module Node started, also through a linked folder, from any other file", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "avw-entry-"));
    dirs.push(dir);
    const real = path.join(dir, "real");
    await mkdir(real);
    const file = path.join(real, "start.mjs");
    await writeFile(file, "");
    await writeFile(path.join(real, "other.mjs"), "");
    // A junction on Windows, which needs no extra rights; a folder link elsewhere.
    await symlink(real, path.join(dir, "linked"), "junction");
    const url = pathToFileURL(file).href;

    expect(isEntryPoint(url, file)).toBe(true);
    expect(isEntryPoint(url, path.join(dir, "linked", "start.mjs"))).toBe(true);
    expect(isEntryPoint(url, path.join(real, "other.mjs"))).toBe(false);
    expect(isEntryPoint(url, path.join(real, "missing.mjs"))).toBe(false);
    expect(isEntryPoint(url, "")).toBe(false);
  });

  it("runs avw through a linked package folder and through npm's avw link", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "avw-link-"));
    dirs.push(dir);
    const pkg = await copyCli(path.join(dir, "pkg"));

    // `npm install -g .` links the package folder (a junction on Windows).
    const linked = path.join(dir, "linked");
    await symlink(pkg, linked, "junction");
    const viaFolder = await execFileAsync(
      process.execPath,
      [path.join(linked, "bin", "avw.mjs"), "help"],
      { timeout: 20_000 },
    );
    expect(viaFolder.stdout).toContain("Usage:");

    // A global install on macOS and Linux starts `avw`, a link to bin/avw.mjs. Windows starts a .cmd shim.
    if (process.platform !== "win32") {
      for (const name of ["ultronview", "avw"]) {
        const bin = path.join(dir, name);
        await symlink(path.join(pkg, "bin", "avw.mjs"), bin);
        const viaLink = await execFileAsync(process.execPath, [bin, "help"], { timeout: 20_000 });
        expect(viaLink.stdout).toContain("Usage:");
      }
    }
  });
});

async function tmp(prefix = "avw-cli-") {
  const d = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}

/** A temp project with the sample config. */
async function sampleProject() {
  const dir = await tmp("avw-cli-proj-");
  await copyFile(
    path.join(EXAMPLES, "agents-village.config.json"),
    path.join(dir, "agents-village.config.json"),
  );
  return dir;
}

function runCli(args: string[], { cwd, env = {} }: { cwd?: string; env?: any } = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [BIN, ...args],
      { cwd, env: { ...process.env, ...env }, timeout: 20_000 },
      (err, stdout, stderr) => {
        resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
      },
    );
  });
}

function waitForOutput(child, text: string, ms = 10_000) {
  return new Promise<string>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for "${text}":\n${out}`)),
      ms,
    );
    const onData = (d) => {
      out += d.toString();
      if (out.includes(text)) {
        clearTimeout(timer);
        resolve(out);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", (d) => (out += d.toString()));
  });
}

describe("ultronview with no command", () => {
  it("watches the current folder on the next free port and opens the browser", () => {
    expect(defaultServeArgs([], {})).toEqual(["--project", ".", "--port", "auto", "--open"]);
    expect(defaultServeArgs(["--no-open"], {})).toEqual(["--project", ".", "--port", "auto"]);
    expect(defaultServeArgs(["--project", "../x", "--port", "5000"], {})).toEqual([
      "--project",
      "../x",
      "--port",
      "5000",
      "--open",
    ]);
    expect(defaultServeArgs(["--projects=a,b", "--demo"], {})).toEqual([
      "--projects=a,b",
      "--demo",
      "--port",
      "auto",
      "--open",
    ]);
    // A port from the environment is kept.
    expect(defaultServeArgs([], { ULTRONVIEW_PORT: "5001" })).toEqual(["--project", ".", "--open"]);
    expect(defaultServeArgs(["--open"], { AVW_PORT: "5002" })).toEqual([
      "--project",
      ".",
      "--open",
    ]);
  });

  it("starts the village for the folder it runs in", async () => {
    const dir = await sampleProject();
    const registry = path.join(await tmp("avw-reg-"), "instances.json");
    const port = await freePort();
    const child = spawn(process.execPath, [BIN, "--no-open", "--port", String(port)], {
      cwd: dir,
      env: { ...process.env, AVW_REGISTRY_FILE: registry },
      stdio: ["ignore", "pipe", "pipe"],
    });
    procs.push(child);
    // The village runs only while this command does, and the command says so under its address.
    const out = await waitForOutput(child, "Keep this window open");
    expect(out).toContain(`UltronView (Acme Web App) on http://127.0.0.1:${port}`);
    const state = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    expect(state.projectName).toBe("Acme Web App");
    expect(state.demo).toBe(false);
  });
});

describe("ultronview commands", () => {
  it("prints its version and help, and needs no license", async () => {
    const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
    for (const flag of ["--version", "-v", "version"]) {
      const r = await runCli([flag]);
      expect(r.code, flag).toBe(0);
      expect(r.stdout.trim()).toBe(pkg.version);
    }
    const help = await runCli(["help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("ultronview export");
    expect(help.stdout).toContain("npx ultronview demo");
    expect(help.stdout).not.toMatch(/activate|licen[cs]e|polar|agent village/i);
    for (const cmd of ["activate", "deactivate", "status"]) {
      const r = await runCli([cmd, "SOME-KEY"]);
      expect(r.code, cmd).toBe(0);
      expect(r.stdout).toContain("free and open source (MIT)");
    }
    const unknown = await runCli(["nope"]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('Unknown command "nope". Run "ultronview help" for usage.');
  });

  it("prints agent prompts that run ultronview the way you choose", async () => {
    const dir = await sampleProject();
    const global = await runCli(["prompt", "--project", dir, "--global"]);
    expect(global.code).toBe(0);
    expect(global.stdout).toContain("   ultronview ensure --project");
    expect(global.stdout).not.toContain("npx");
    const npx = await runCli(["prompt", "--project", dir, "--npx"]);
    expect(npx.stdout).toContain("npx ultronview ensure --project");
    expect(npx.stdout).toContain("npx ultronview emit --project");
    // Without either, the prompt runs this very file.
    const local = await runCli(["prompt", "--project", dir]);
    expect(local.stdout.toLowerCase()).toContain(
      `node "${BIN.split(path.sep).join("/")}" ensure`.toLowerCase(),
    );
  });
});

describe("ultronview quickstart", () => {
  it("writes a config, installs guard + usage hooks, starts the village and proxy, prints exports", async () => {
    const project = await tmp("avw-quick-");
    const registry = path.join(await tmp("avw-reg-"), "instances.json");
    const [port, proxyPort] = [await freePort(), await freePort()];
    const child = spawn(
      process.execPath,
      [
        BIN,
        "quickstart",
        "--dir",
        project,
        "--port",
        String(port),
        "--proxy-port",
        String(proxyPort),
        "--budget",
        "5",
        "--no-open",
      ],
      { env: { ...process.env, AVW_REGISTRY_FILE: registry }, stdio: ["ignore", "pipe", "pipe"] },
    );
    procs.push(child);
    const out = await waitForOutput(child, "Ctrl+C stops the village and the proxy");

    const config = JSON.parse(
      await readFile(path.join(project, "agents-village.config.json"), "utf8"),
    );
    expect(config).toEqual({ projectName: path.basename(project), growth: "auto" });
    const settings = JSON.parse(
      await readFile(path.join(project, ".claude", "settings.local.json"), "utf8"),
    );
    const pre = settings.hooks.PreToolUse[0].hooks[0];
    expect(pre.command).toContain("--guard");
    expect(pre.command).toContain("--read-usage");
    expect(pre.async).toBe(false);

    const state = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    expect(state.projectName).toBe(path.basename(project));
    const viaProxy = await fetch(`http://127.0.0.1:${proxyPort}/nowhere`);
    expect(viaProxy.status).toBe(404);

    expect(out).toContain(`UltronView is running for ${path.basename(project)}.`);
    expect(out).toContain(`$env:ANTHROPIC_BASE_URL = "http://127.0.0.1:${proxyPort}/anthropic"`);
    expect(out).toContain(`$env:OPENAI_BASE_URL = "http://127.0.0.1:${proxyPort}/openai/v1"`);
    expect(out).toContain(`export ANTHROPIC_BASE_URL=http://127.0.0.1:${proxyPort}/anthropic`);
    expect(out).toContain(`export OPENAI_BASE_URL=http://127.0.0.1:${proxyPort}/openai/v1`);
    expect(out).toContain("$5.00 per session");
    expect(out).not.toContain("download cache");
  });

  it("leaves an existing config alone", async () => {
    const project = await tmp("avw-quick-");
    const registry = path.join(await tmp("avw-reg-"), "instances.json");
    const mine = { projectName: "Mine", growth: "off" };
    await writeFile(path.join(project, "agents-village.config.json"), JSON.stringify(mine));
    const child = spawn(
      process.execPath,
      [
        BIN,
        "quickstart",
        "--dir",
        project,
        "--port",
        String(await freePort()),
        "--proxy-port",
        String(await freePort()),
        "--no-open",
      ],
      { env: { ...process.env, AVW_REGISTRY_FILE: registry }, stdio: ["ignore", "pipe", "pipe"] },
    );
    procs.push(child);
    const out = await waitForOutput(child, "Ctrl+C stops the village and the proxy");
    expect(out).toContain("UltronView is running for Mine.");
    expect(
      JSON.parse(await readFile(path.join(project, "agents-village.config.json"), "utf8")),
    ).toEqual(mine);
  });
});
