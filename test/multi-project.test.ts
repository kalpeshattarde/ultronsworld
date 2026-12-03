// @ts-nocheck
import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, loadConfigOrThrow } from "../src/config.mjs";
import {
  findFreePort,
  findInstanceForProject,
  listLiveInstances,
  projectKey,
  registerInstance,
  unregisterInstance,
} from "../src/instances.mjs";
import { createVillageServer } from "../src/server.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "avw.mjs");

const dirs: string[] = [];
const apps: any[] = [];
const procs: Array<ReturnType<typeof spawn>> = [];

afterEach(async () => {
  delete process.env.AVW_REGISTRY_FILE;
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
  while (apps.length) await apps.pop()?.close();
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

describe("neighbors config validation", () => {
  it("loads string and object neighbors relative to project root and rejects bad shapes", async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), "avw-nb-"));
    dirs.push(parent);
    await writeFile(
      path.join(parent, "agents-village.config.json"),
      JSON.stringify({
        projectName: "Main App",
        neighbors: ["../api-srv", { id: "worker", name: "BG Worker", path: "../worker" }],
      }),
      "utf8",
    );
    const cfg = await loadConfigOrThrow(parent);
    expect(cfg.neighbors).toHaveLength(2);
    expect(cfg.neighbors[0]).toMatchObject({
      id: "api-srv",
      name: "api-srv",
      root: path.resolve(parent, "../api-srv"),
    });
    expect(cfg.neighbors[1]).toMatchObject({ id: "worker", name: "BG Worker" });

    await writeFile(
      path.join(parent, "agents-village.config.json"),
      JSON.stringify({
        neighbors: [
          { id: "dup", path: "../a" },
          { id: "dup", path: "../b" },
        ],
      }),
      "utf8",
    );
    const bad = await loadConfig(parent);
    expect(bad.ok).toBe(false);
    expect(bad.errors[0]).toMatch(/Duplicate neighbor/i);
  });
});

describe("combined multi-project neighbour villages server", () => {
  it("hosts multiple projects as neighbour villages and routes events per project", async () => {
    const rootA = await mkdtemp(path.join(os.tmpdir(), "avw-proj-a-"));
    const rootB = await mkdtemp(path.join(os.tmpdir(), "avw-proj-b-"));
    dirs.push(rootA, rootB);

    await writeFile(
      path.join(rootA, "agents-village.config.json"),
      JSON.stringify({ projectName: "Frontend App" }),
      "utf8",
    );
    await writeFile(
      path.join(rootB, "agents-village.config.json"),
      JSON.stringify({ projectName: "Backend API" }),
      "utf8",
    );

    const app = createVillageServer({ port: 0, scan: false, projects: [rootA, rootB] });
    apps.push(app);
    const port = await app.listen();

    const pRes = await fetch(`http://127.0.0.1:${port}/projects`);
    expect(pRes.status).toBe(200);
    const pJson: any = await pRes.json();
    expect(pJson.projects.map((p: any) => p.name)).toEqual(["Frontend App", "Backend API"]);

    // Post an event specifically targeting Backend API via its project key
    const r = await fetch(`http://127.0.0.1:${port}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        v: 1,
        event: "PreToolUse",
        project: projectKey(rootB),
        session: "sessapi00001",
        provider: "chatgpt",
        tool: "Edit",
        path: "src/routes.ts",
      }),
    });
    expect(r.status).toBe(204);

    const state: any = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    expect(state.projectName).toBe("Frontend App + 1 neighbor");
    expect(state.villages).toHaveLength(2);
    expect(state.villages[0].villagers).toHaveLength(0);
    expect(state.villages[1].villagers).toHaveLength(1);
    expect(state.villages[1].villagers[0]).toMatchObject({
      role: "chatgpt",
      at: "engine_house",
      activity: "Editing routes.ts",
    });
  });

  it("registers live instances, discovers ports automatically, and routes CLI emit", async () => {
    const regDir = await mkdtemp(path.join(os.tmpdir(), "avw-reg-"));
    const rootA = await mkdtemp(path.join(os.tmpdir(), "avw-cli-a-"));
    const rootB = await mkdtemp(path.join(os.tmpdir(), "avw-cli-b-"));
    dirs.push(regDir, rootA, rootB);
    const regFile = path.join(regDir, "instances.json");
    process.env.AVW_REGISTRY_FILE = regFile;

    await writeFile(
      path.join(rootA, "agents-village.config.json"),
      JSON.stringify({ projectName: "Alpha" }),
      "utf8",
    );
    await writeFile(
      path.join(rootB, "agents-village.config.json"),
      JSON.stringify({ projectName: "Beta" }),
      "utf8",
    );

    const port = await freePort();
    const child = spawn(
      process.execPath,
      [BIN, "serve", "--project", rootA, "--project", rootB, "--port", String(port)],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, AVW_REGISTRY_FILE: regFile },
      },
    );
    procs.push(child);

    let stdout = "";
    child.stdout.on("data", (d) => (stdout += String(d)));
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !stdout.includes("Combined neighbour villages")) {
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(stdout).toContain("Combined neighbour villages (2): Alpha, Beta");

    const foundB = await findInstanceForProject(rootB);
    expect(foundB).toMatchObject({ port, multi: true });

    // Emit to rootB WITHOUT specifying --port: CLI auto-discovers the combined server port
    await execFileAsync(
      process.execPath,
      [
        BIN,
        "emit",
        "--project",
        rootB,
        "--provider",
        "gemini",
        "--event",
        "PreToolUse",
        "--tool",
        "Edit",
        "--path",
        "docs/spec.md",
      ],
      { env: { ...process.env, AVW_REGISTRY_FILE: regFile } },
    );
    const state: any = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    expect(state.villages[1].villagers.some((v: any) => v.role === "gemini")).toBe(true);

    const live = await listLiveInstances();
    expect(live.some((l) => l.port === port)).toBe(true);
    await registerInstance({ port: 65430, projects: [{ id: "dead", key: "000", name: "Dead" }] });
    const pruned = await listLiveInstances();
    expect(pruned.some((l) => l.port === 65430)).toBe(false);
    await unregisterInstance(port);

    const free = await findFreePort(port);
    expect(free).toBeGreaterThanOrEqual(port);

    // Verify combined & separate prompt CLI modes
    const pComb = await execFileAsync(process.execPath, [
      BIN,
      "prompt",
      "--project",
      rootA,
      "--project",
      rootB,
    ]);
    expect(pComb.stdout).toContain("Combined neighbour-villages auto-start prompt");

    const pSep = await execFileAsync(process.execPath, [
      BIN,
      "prompt",
      "--project",
      rootA,
      "--project",
      rootB,
      "--separate",
    ]);
    expect(pSep.stdout).toContain("Multi-project separate localhost auto-start prompt");
  });

  it("refuses fixed-port ensure when a different project owns that port, and routes msg per neighbour", async () => {
    const regDir = await mkdtemp(path.join(os.tmpdir(), "avw-ens-reg-"));
    const rootA = await mkdtemp(path.join(os.tmpdir(), "avw-ens-a-"));
    const rootB = await mkdtemp(path.join(os.tmpdir(), "avw-ens-b-"));
    dirs.push(regDir, rootA, rootB);
    const regFile = path.join(regDir, "instances.json");

    await writeFile(
      path.join(rootA, "agents-village.config.json"),
      JSON.stringify({
        projectName: "Alpha",
        squads: [{ id: "api", name: "API Squad", focus: "API" }],
      }),
      "utf8",
    );
    await writeFile(
      path.join(rootB, "agents-village.config.json"),
      JSON.stringify({
        projectName: "Beta",
        squads: [{ id: "web", name: "Web Squad", focus: "UI" }],
      }),
      "utf8",
    );

    const app = createVillageServer({ port: 0, scan: false, projects: [rootA, rootB] });
    apps.push(app);
    const port = await app.listen();

    // Fixed-port ensure for a third unrelated project C on `port` must fail instead of lying "already running"
    const rootC = await mkdtemp(path.join(os.tmpdir(), "avw-ens-c-"));
    dirs.push(rootC);
    await writeFile(
      path.join(rootC, "agents-village.config.json"),
      JSON.stringify({ projectName: "Gamma" }),
      "utf8",
    );
    let errText = "";
    let code = 0;
    try {
      await execFileAsync(
        process.execPath,
        [BIN, "ensure", "--project", rootC, "--port", String(port)],
        { env: { ...process.env, AVW_REGISTRY_FILE: regFile } },
      );
    } catch (e: any) {
      code = e.code;
      errText = e.stderr;
    }
    expect(code).toBe(1);
    expect(errText).toMatch(/different/i);

    // Ensure on [rootA, rootB] with --port <port> recognizes the exact running pair even without registry
    const okSame = await execFileAsync(
      process.execPath,
      [BIN, "ensure", "--project", rootA, "--project", rootB, "--port", String(port)],
      { env: { ...process.env, AVW_REGISTRY_FILE: regFile } },
    );
    expect(okSame.stdout).toContain("already running");

    // `avw msg send` and `avw msg inbox` against rootB on the combined server using AVW_PORT=auto
    process.env.AVW_REGISTRY_FILE = regFile;
    await registerInstance({
      port,
      projects: [
        { id: "alpha", key: projectKey(rootA), name: "Alpha" },
        { id: "beta", key: projectKey(rootB), name: "Beta" },
      ],
    });
    const sent = await execFileAsync(
      process.execPath,
      [
        BIN,
        "msg",
        "send",
        "--project",
        rootB,
        "--from",
        "fleet-web-lead",
        "--to",
        "coordinator",
        "--kind",
        "done",
        "--subject",
        "Beta UI ready",
      ],
      { env: { ...process.env, AVW_REGISTRY_FILE: regFile, AVW_PORT: "auto" } },
    );
    expect(sent.stdout.trim()).toMatch(/^m-/);

    const inbox = await execFileAsync(
      process.execPath,
      [BIN, "msg", "inbox", "--project", rootB, "--to", "coordinator"],
      { env: { ...process.env, AVW_REGISTRY_FILE: regFile, AVW_PORT: "auto" } },
    );
    expect(inbox.stdout).toContain("Beta UI ready");

    const state: any = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    expect(state.villages[0].fleet.messages).toHaveLength(0);
    expect(state.villages[1].fleet.messages).toHaveLength(1);
    expect(state.villages[1].fleet.messages[0].subject).toBe("Beta UI ready");
  });
});
