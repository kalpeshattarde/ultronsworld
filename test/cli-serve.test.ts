// @ts-nocheck
import { execFile, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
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
        const timer = setTimeout(resolve, 600);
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
    expect(ins.stdout).toContain("Added Agent Village hooks");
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
    expect(stdout).toContain(`Agent Village (Acme Web App) on http://127.0.0.1:${port}`);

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
    expect(rem.stdout).toContain("Removed Agent Village hooks");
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

describe("starting avw through the links an npm install makes", () => {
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
      const bin = path.join(dir, "avw");
      await symlink(path.join(pkg, "bin", "avw.mjs"), bin);
      const viaLink = await execFileAsync(process.execPath, [bin, "help"], { timeout: 20_000 });
      expect(viaLink.stdout).toContain("Usage:");
    }
  });
});
