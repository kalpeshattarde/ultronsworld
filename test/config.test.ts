// @ts-nocheck
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BUILDINGS, DEFAULT_GATES, loadConfig, loadConfigOrThrow } from "../src/config.mjs";

const dirs: string[] = [];
async function makeTempProject(name = "sample-proj-", configObj?: unknown) {
  const dir = await mkdtemp(path.join(tmpdir(), name));
  dirs.push(dir);
  if (configObj !== undefined) {
    const text = typeof configObj === "string" ? configObj : JSON.stringify(configObj, null, 2);
    await writeFile(path.join(dir, "agents-village.config.json"), text, "utf8");
  }
  return dir;
}

afterEach(async () => {
  while (dirs.length) {
    await rm(dirs.pop()!, { recursive: true, force: true });
  }
});

describe("config loader", () => {
  it("returns sensible generic defaults when agents-village.config.json is missing", async () => {
    const dir = await makeTempProject("my-app-");
    const res = await loadConfig(dir);
    expect(res.ok).toBe(true);
    expect(res.found).toBe(false);
    expect(res.errors).toEqual([]);
    expect(res.config.projectName).toBe(path.basename(dir));
    expect(res.config.port).toBe(4319);
    expect(res.config.tasksFile).toBe("plan/TASKS.md");
    expect(res.config.statusColumn).toBe("Status");
    expect(res.config.coverageDir).toBe("fleet/coverage");
    expect(res.config.messageLog).toBe("fleet/messages.jsonl");
    expect(res.config.squads).toEqual([]);

    const ids = res.config.buildings.map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(["proving_ground", "gatehouse", "town_square"]));
    expect(res.config.buildings.length).toBe(DEFAULT_BUILDINGS.length);
    expect(res.config.gates.length).toBe(DEFAULT_GATES.length);
    expect(res.config.commitSignatures.some((s) => s.pattern === "[antigravity]")).toBe(true);
  });

  it("loads custom config, preserves custom buildings, and auto-adds missing special buildings", async () => {
    const dir = await makeTempProject("custom-", {
      projectName: "Demo App",
      port: 4410,
      tasksFile: "docs/TASKS.md",
      statusColumn: "State",
      buildings: [
        {
          id: "api",
          name: "API Tower",
          about: "REST handlers",
          paths: ["src/api/"],
          taskPrefixes: ["API-"],
          shape: "engine_house",
        },
        {
          id: "proving_ground",
          name: "QA Yard",
          about: "Pytest and Vitest",
          paths: ["qa/"],
          taskPrefixes: ["QA-"],
        },
      ],
      gates: [
        {
          id: "pytest",
          name: "Pytest",
          commandPatterns: ["pytest", "/\\bpython\\s+-m\\s+pytest\\b/"],
        },
      ],
      commitSignatures: ["[antigravity]", { id: "cursor", name: "Cursor", pattern: "[cursor]" }],
      squads: [
        { id: "core", name: "Core Squad", focus: "API and data" },
        { id: "web", name: "Web Squad", focus: "Frontend and accessibility", tone: 3 },
      ],
      coverageDir: "docs/coverage",
      messageLog: "docs/messages.jsonl",
    });

    const cfg = await loadConfigOrThrow(dir);
    expect(cfg.projectName).toBe("Demo App");
    expect(cfg.port).toBe(4410);
    expect(cfg.tasksFile).toBe("docs/TASKS.md");
    expect(cfg.statusColumn).toBe("State");
    expect(cfg.coverageDir).toBe("docs/coverage");
    expect(cfg.messageLog).toBe("docs/messages.jsonl");

    const api = cfg.buildings.find((b) => b.id === "api");
    expect(api).toMatchObject({ name: "API Tower", shape: "engine_house", paths: ["src/api/"] });
    const pg = cfg.buildings.find((b) => b.id === "proving_ground");
    expect(pg?.name).toBe("QA Yard");
    expect(pg?.paths).toEqual(["qa/"]);
    // Missing special buildings are auto-added so gatehouse commits and catch-all work
    expect(cfg.buildings.map((b) => b.id)).toEqual(
      expect.arrayContaining(["api", "proving_ground", "gatehouse", "town_square"]),
    );

    expect(cfg.gates).toHaveLength(1);
    expect(cfg.gates[0].id).toBe("pytest");
    expect(cfg.commitSignatures.map((s) => s.id)).toEqual(
      expect.arrayContaining(["claude-code", "antigravity", "cursor"]),
    );
    expect(cfg.squads).toHaveLength(2);
    expect(cfg.squads[0]).toMatchObject({ id: "core", tone: 1 });
    expect(cfg.squads[1]).toMatchObject({ id: "web", tone: 3 });
  });

  it("reports invalid JSON and non-object files in plain words", async () => {
    const badJson = await makeTempProject("bad-json-", "{ not valid");
    const r1 = await loadConfig(badJson);
    expect(r1.ok).toBe(false);
    expect(r1.errors[0]).toMatch(/not valid JSON/i);

    const arrJson = await makeTempProject("arr-json-", "[1, 2, 3]");
    const r2 = await loadConfig(arrJson);
    expect(r2.ok).toBe(false);
    expect(r2.errors[0]).toMatch(/JSON object/i);
  });

  it("rejects unknown top-level keys, bad ports, unsafe paths, and broken regex patterns", async () => {
    const dir = await makeTempProject("invalid-", {
      building: [],
      port: 99999,
      tasksFile: "../outside/TASKS.md",
      coverageDir: "/etc/coverage",
      messageLog: "C:\\temp\\msg.jsonl",
      buildings: [
        { id: "constructor", name: "Bad" },
        { id: "web", name: "Web", shape: "spaceship" },
        { id: "web", name: "Web Dup" },
      ],
      gates: [{ id: "bad", name: "Broken", commandPatterns: ["/[unclosed/"] }],
      commitSignatures: [""],
      squads: [
        { id: "Bad Squad", name: "" },
        { id: "core", name: "Core", tone: 99 },
      ],
    });

    const res = await loadConfig(dir);
    expect(res.ok).toBe(false);
    const all = res.errors.join("\n");
    expect(all).toMatch(/Unknown option "building"/);
    expect(all).toMatch(/port/i);
    expect(all).toMatch(/tasksFile/i);
    expect(all).toMatch(/coverageDir/i);
    expect(all).toMatch(/messageLog/i);
    expect(all).toMatch(/constructor/);
    expect(all).toMatch(/shape/i);
    expect(all).toMatch(/Duplicate building id/i);
    expect(all).toMatch(/pattern/i);
    expect(all).toMatch(/commitSignatures/i);
    expect(all).toMatch(/squad/i);
    expect(all).toMatch(/tone/i);
    await expect(loadConfigOrThrow(dir)).rejects.toThrow(/Invalid agents-village\.config\.json/);
  });

  it("allows port override from options even with missing config", async () => {
    const dir = await makeTempProject("override-");
    const cfg = await loadConfigOrThrow(dir, { port: 4555 });
    expect(cfg.port).toBe(4555);
  });

  it("validates the growth option cleanly", async () => {
    const okDir = await makeTempProject("growth-ok-");
    await writeFile(
      path.join(okDir, "agents-village.config.json"),
      JSON.stringify({ growth: "off" }),
    );
    const ok = await loadConfigOrThrow(okDir);
    expect(ok.growth).toBe("off");

    const badDir = await makeTempProject("growth-bad-");
    await writeFile(
      path.join(badDir, "agents-village.config.json"),
      JSON.stringify({ growth: "fast" }),
    );
    const bad = await loadConfig(badDir);
    expect(bad.ok).toBe(false);
    expect(bad.errors.join("\n")).toMatch(/growth must be "auto"/);
  });
});
