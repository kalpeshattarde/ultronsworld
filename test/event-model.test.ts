// @ts-nocheck
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.mjs";
import {
  applyEvent,
  applyRepoScan,
  classifyPath,
  createVillage,
  prune,
} from "../src/event-model.mjs";
import { parseGitLog, parseTasks } from "../src/repo-scan.mjs";

const T = (s: number) => new Date(Date.UTC(2026, 11, 2, 12, 0, s)).toISOString();
const S = "sess00000001";
const ev = (e: any) => ({ v: 1, session: S, ...e });
const pre = (tool: string, p?: string, who: any = {}) =>
  ev({ event: "PreToolUse", tool, path: p, ...who });
const bash = (event: string, category: string, who: any = {}) =>
  ev({ event, tool: "Bash", bash: { program: "npm", category }, ...who });

const CUSTOM_CONFIG = {
  ...DEFAULT_CONFIG,
  projectName: "Sample Storefront",
  buildings: [
    {
      id: "web",
      name: "Web UI",
      about: "Pages",
      paths: ["apps/web/"],
      taskPrefixes: ["UI-"],
      shape: "market_hall",
    },
    {
      id: "api",
      name: "API",
      about: "Backend",
      paths: ["services/api/"],
      taskPrefixes: ["API-"],
      shape: "engine_house",
    },
    {
      id: "vault",
      name: "Database",
      about: "SQL",
      paths: ["db/"],
      taskPrefixes: ["DB-"],
      shape: "vault",
    },
    {
      id: "archive",
      name: "Docs",
      about: "Guides",
      paths: ["docs/", "AGENTS.md"],
      taskPrefixes: ["DOC-"],
      shape: "archive",
    },
    {
      id: "proving_ground",
      name: "Proving Ground",
      about: "Tests",
      paths: ["qa/"],
      taskPrefixes: ["QA-"],
      shape: "proving_ground",
    },
    {
      id: "gatehouse",
      name: "Gatehouse",
      about: "CI",
      paths: [".github/"],
      taskPrefixes: ["OPS-"],
      shape: "gatehouse",
    },
    {
      id: "town_square",
      name: "Town Square",
      about: "Other",
      paths: [],
      taskPrefixes: [],
      shape: "town_square",
    },
  ],
  gates: [
    { id: "typecheck", name: "Typecheck", commandPatterns: ["tsc"] },
    { id: "lint", name: "Lint", commandPatterns: ["eslint"] },
    { id: "tests", name: "Unit tests", commandPatterns: ["vitest"] },
    { id: "build", name: "Build", commandPatterns: ["vite build"] },
  ],
  commitSignatures: [
    { id: "claude-code", name: "Claude Code", pattern: "[claude-code]", villager: false },
    { id: "antigravity", name: "Antigravity", pattern: "[antigravity]", villager: true },
    { id: "cursor", name: "Cursor", pattern: "[cursor]", villager: true },
  ],
};

describe("classifyPath", () => {
  it.each([
    ["apps/web/src/home.tsx", "web"],
    ["services/api/src/routes.ts", "api"],
    ["db/migrations/001.sql", "vault"],
    ["docs/setup.md", "archive"],
    ["AGENTS.md", "archive"],
    [".github/workflows/ci.yml", "gatehouse"],
    ["services/api/src/routes.test.ts", "proving_ground"],
    ["apps/web/src/x.spec.tsx", "proving_ground"],
    ["qa/smoke.sql", "proving_ground"],
    ["package.json", "town_square"],
    ["(outside repo)", "town_square"],
  ])("%s -> %s", (p, b) => expect(classifyPath(p, CUSTOM_CONFIG.buildings)).toBe(b));
});

describe("reducer", () => {
  it("handles session, edits in two buildings, subagents, and prune", () => {
    let s = createVillage({ nowIso: T(0), config: CUSTOM_CONFIG });
    expect(s.projectName).toBe("Sample Storefront");
    s = applyEvent(s, ev({ event: "SessionStart" }), T(1), CUSTOM_CONFIG);
    expect(s.villagers).toHaveLength(1);
    expect(s.villagers[0]).toMatchObject({ name: "Claude Code", role: "lead" });

    s = applyEvent(s, pre("Edit", "apps/web/src/header.tsx"), T(2), CUSTOM_CONFIG);
    expect(s.villagers[0]).toMatchObject({ at: "web", activity: "Editing header.tsx" });
    expect(s.log[0].text).toBe("Claude Code is editing header.tsx");

    s = applyEvent(s, pre("Read", "db/migrations/001.sql"), T(3), CUSTOM_CONFIG);
    expect(s.villagers[0].at).toBe("vault");
    expect(s.villagers[0].activity).toBe("Reading 001.sql");
    expect(s.buildings.find((b) => b.id === "vault").active).toBe(true);
    expect(JSON.stringify(s.log)).not.toContain("db/migrations/");

    s = applyEvent(
      s,
      ev({ event: "SubagentStart", agentId: "a1", agentType: "db-engineer" }),
      T(4),
      CUSTOM_CONFIG,
    );
    expect(s.villagers).toHaveLength(2);
    expect(s.villagers[1]).toMatchObject({
      name: "db-engineer",
      role: "subagent",
      at: "town_square",
    });

    s = applyEvent(
      s,
      pre("Edit", "db/migrations/002.sql", { agentId: "a1", agentType: "db-engineer" }),
      T(5),
      CUSTOM_CONFIG,
    );
    expect(s.villagers[1].at).toBe("vault");

    s = applyEvent(
      s,
      ev({ event: "SubagentStop", agentId: "a1", agentType: "db-engineer" }),
      T(6),
      CUSTOM_CONFIG,
    );
    expect(s.villagers[1].status).toBe("done");
    expect(prune(s, T(30)).villagers).toHaveLength(2);
    const later = prune(s, T(70));
    expect(later.villagers).toHaveLength(1);
    expect(later.buildings.every((b) => !b.active)).toBe(true);

    s = applyEvent(s, ev({ event: "SubagentStart", agentId: "zz" }), T(7), CUSTOM_CONFIG);
    expect(s.villagers.at(-1).name).toBe("Helper");
  });

  it("buildings stay active for 20 s", () => {
    const s = applyEvent(
      createVillage({ nowIso: T(0), config: CUSTOM_CONFIG }),
      pre("Edit", "docs/a.md"),
      T(0),
      CUSTOM_CONFIG,
    );
    expect(prune(s, T(19)).buildings.find((b) => b.id === "archive").active).toBe(true);
    expect(prune(s, T(21)).buildings.find((b) => b.id === "archive").active).toBe(false);
  });

  it("tracks configured gates: running then pass, running then fail", () => {
    let s = createVillage({ nowIso: T(0), config: CUSTOM_CONFIG });
    s = applyEvent(s, bash("PreToolUse", "tests"), T(1), CUSTOM_CONFIG);
    expect(s.gates.tests).toEqual({ status: "running", at: T(1) });
    expect(s.villagers[0]).toMatchObject({ at: "proving_ground", activity: "Running unit tests" });
    s = applyEvent(s, bash("PostToolUse", "tests"), T(2), CUSTOM_CONFIG);
    expect(s.gates.tests).toEqual({ status: "pass", at: T(2) });
    s = applyEvent(s, bash("PreToolUse", "lint"), T(3), CUSTOM_CONFIG);
    s = applyEvent(s, bash("PostToolUseFailure", "lint"), T(4), CUSTOM_CONFIG);
    expect(s.gates.lint).toEqual({ status: "fail", at: T(4) });
    expect(s.gates.build.status).toBe("unknown");
  });

  it("commit and push go to the gatehouse; prompt and stop change status", () => {
    let s = applyEvent(
      createVillage({ nowIso: T(0), config: CUSTOM_CONFIG }),
      ev({ event: "UserPromptSubmit" }),
      T(1),
      CUSTOM_CONFIG,
    );
    expect(s.villagers[0].status).toBe("working");
    s = applyEvent(s, bash("PreToolUse", "git_commit"), T(2), CUSTOM_CONFIG);
    expect(s.villagers[0].at).toBe("gatehouse");
    s = applyEvent(s, pre("Read", "docs/a.md"), T(3), CUSTOM_CONFIG);
    s = applyEvent(s, bash("PreToolUse", "git_push"), T(4), CUSTOM_CONFIG);
    expect(s.villagers[0].at).toBe("gatehouse");
    s = applyEvent(s, ev({ event: "PreCompact" }), T(5), CUSTOM_CONFIG);
    expect(s.villagers[0].activity).toBe("Tidying up notes");
    s = applyEvent(s, ev({ event: "Stop" }), T(6), CUSTOM_CONFIG);
    expect(s.villagers[0].status).toBe("waiting");
  });

  it("SessionEnd removes that session only", () => {
    let s = createVillage({ nowIso: T(0), config: CUSTOM_CONFIG });
    s = applyEvent(s, ev({ event: "SessionStart" }), T(1), CUSTOM_CONFIG);
    s = applyEvent(s, ev({ event: "SubagentStart", agentId: "a" }), T(2), CUSTOM_CONFIG);
    s = applyEvent(
      s,
      { v: 1, session: "other0000000", event: "SessionStart" },
      T(3),
      CUSTOM_CONFIG,
    );
    s = applyEvent(s, ev({ event: "SessionEnd" }), T(4), CUSTOM_CONFIG);
    expect(s.villagers).toHaveLength(1);
    expect(s.villagers[0].id).toBe("lead:other0000000");
  });

  it("tracks multi-provider live sessions (chatgpt, local, gemini) independently", () => {
    let s = createVillage({ nowIso: T(0), config: CUSTOM_CONFIG });
    s = applyEvent(
      s,
      {
        v: 1,
        session: "cx1",
        provider: "chatgpt",
        event: "PreToolUse",
        tool: "Edit",
        path: "services/api/a.ts",
      },
      T(1),
      CUSTOM_CONFIG,
    );
    s = applyEvent(
      s,
      {
        v: 1,
        session: "ol1",
        provider: "local",
        event: "PreToolUse",
        tool: "Read",
        path: "docs/a.md",
      },
      T(2),
      CUSTOM_CONFIG,
    );
    expect(s.villagers.find((v) => v.role === "chatgpt")).toMatchObject({
      name: "ChatGPT / Codex",
      at: "api",
    });
    expect(s.villagers.find((v) => v.role === "local")).toMatchObject({
      name: "Local LLM",
      at: "archive",
    });
    s = applyEvent(
      s,
      { v: 1, session: "cx1", provider: "chatgpt", event: "SessionEnd" },
      T(3),
      CUSTOM_CONFIG,
    );
    expect(s.villagers.some((v) => v.role === "chatgpt")).toBe(false);
    expect(s.villagers.some((v) => v.role === "local")).toBe(true);
  });

  it("does not mutate the input state", () => {
    const s = createVillage({ nowIso: T(0), config: CUSTOM_CONFIG });
    const copy = JSON.stringify(s);
    applyEvent(s, pre("Edit", "docs/a.md"), T(1), CUSTOM_CONFIG);
    expect(JSON.stringify(s)).toBe(copy);
  });

  it("caps: log 40, villagers 30 (finished first), names 40", () => {
    let s = createVillage({ nowIso: T(0), config: CUSTOM_CONFIG });
    for (let i = 0; i < 60; i++)
      s = applyEvent(s, pre("Read", `docs/f${i}.md`), T(i % 50), CUSTOM_CONFIG);
    expect(s.log).toHaveLength(40);
    expect(s.log[0].text).toContain("f59.md");
    for (let i = 0; i < 35; i++) {
      s = applyEvent(
        s,
        ev({ event: "SubagentStart", agentId: `a${i}`, agentType: "n".repeat(70) }),
        T(i),
        CUSTOM_CONFIG,
      );
      if (i < 5)
        s = applyEvent(s, ev({ event: "SubagentStop", agentId: `a${i}` }), T(i), CUSTOM_CONFIG);
    }
    expect(s.villagers.length).toBe(30);
    expect(s.villagers.some((v) => v.id.endsWith(":a0"))).toBe(false);
    expect(s.villagers.every((v) => v.name.length <= 40)).toBe(true);
  });
});

describe("applyRepoScan with commit signatures", () => {
  const md = `# Tasks
| ID | Task | Status |
| --- | --- | --- |
| API-01 | a | done |
| API-02 | b | **review** |
| UI-01 | c | in-progress |
| DB-01 | d | done |
| ZZZ-01 | e | todo |
`;

  it("merges tasks, git, and configured commit signature villagers", () => {
    const recent = parseGitLog(
      "aa11223\tfeat: ui polish [antigravity]\nbb33445\tfix: api [cursor]\ncc55667\tchore: x [claude-code]",
      CUSTOM_CONFIG.commitSignatures,
    );
    const t0 = Date.parse(T(0));
    const scan = {
      tasks: parseTasks(md, CUSTOM_CONFIG),
      branch: "feature/demo",
      ahead: 3,
      behind: 1,
      recent,
      newestBySignature: { antigravity: T(0), cursor: T(0) },
    };
    let s = applyRepoScan(
      createVillage({ nowIso: T(0), config: CUSTOM_CONFIG }),
      scan,
      T(3600),
      CUSTOM_CONFIG,
    );
    expect(s.git.branch).toBe("feature/demo");
    expect(s.buildings.find((b) => b.id === "api").tasks).toEqual({
      done: 1,
      review: 1,
      inProgress: 0,
      todo: 0,
    });
    const ag = s.villagers.find((v) => v.id === "ag:1");
    expect(ag).toMatchObject({
      at: "gatehouse",
      activity: "Committed: feat: ui polish",
      status: "waiting",
    });
    const cu = s.villagers.find((v) => v.id === "sig:cursor");
    expect(cu).toMatchObject({ name: "Cursor", at: "gatehouse", activity: "Committed: fix: api" });

    s = applyRepoScan(s, scan, new Date(t0 + 25 * 3600_000).toISOString(), CUSTOM_CONFIG);
    expect(s.villagers.find((v) => v.id === "ag:1").status).toBe("idle");
    expect(s.villagers.find((v) => v.id === "sig:cursor").status).toBe("idle");
  });
});

describe("agent org managerOf & communication links", () => {
  it("records handoff, question, done, and co-location sync links and prunes expired ones", () => {
    let s = createVillage({ nowIso: T(0), config: CUSTOM_CONFIG });
    s = applyEvent(s, ev({ event: "SessionStart", session: "s1" }), T(1), CUSTOM_CONFIG);
    expect(
      s.links.some((l) => l.from === "founder" && l.to === "lead:s1" && l.kind === "handoff"),
    ).toBe(true);

    s = applyEvent(
      s,
      ev({ event: "SubagentStart", session: "s1", agentId: "sub1", agentType: "backend-mechanic" }),
      T(2),
      CUSTOM_CONFIG,
    );
    expect(
      s.links.some(
        (l) =>
          l.from === "lead:s1" && l.to === "sub:s1:sub1" && l.subject.includes("backend-mechanic"),
      ),
    ).toBe(true);

    s = applyEvent(
      s,
      ev({ event: "PreToolUse", session: "s1", tool: "Edit", path: "docs/a.md" }),
      T(3),
      CUSTOM_CONFIG,
    );
    s = applyEvent(
      s,
      ev({ event: "PreToolUse", session: "s1", agentId: "sub1", tool: "Edit", path: "docs/b.md" }),
      T(5),
      CUSTOM_CONFIG,
    );
    expect(
      s.links.some((l) => l.from === "sub:s1:sub1" && l.to === "lead:s1" && l.kind === "note"),
    ).toBe(true);

    s = applyEvent(
      s,
      ev({ event: "SubagentStop", session: "s1", agentId: "sub1" }),
      T(6),
      CUSTOM_CONFIG,
    );
    expect(
      s.links.some((l) => l.from === "sub:s1:sub1" && l.to === "lead:s1" && l.kind === "done"),
    ).toBe(true);

    s = applyEvent(s, ev({ event: "Stop", session: "s1" }), T(7), CUSTOM_CONFIG);
    expect(
      s.links.some((l) => l.from === "lead:s1" && l.to === "founder" && l.kind === "question"),
    ).toBe(true);
  });
});
