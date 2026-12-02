// @ts-nocheck
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.mjs";
import { parseGitLog, parseTasks, scanRepo } from "../src/repo-scan.mjs";

const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

describe("parseTasks", () => {
  it("counts tasks per configured building and skips tables without the Status column", () => {
    const cfg = {
      ...DEFAULT_CONFIG,
      statusColumn: "State",
      buildings: [
        {
          id: "api",
          name: "API",
          about: "",
          paths: [],
          taskPrefixes: ["API-"],
          shape: "engine_house",
        },
        {
          id: "web",
          name: "Web",
          about: "",
          paths: [],
          taskPrefixes: ["UI-"],
          shape: "market_hall",
        },
        {
          id: "proving_ground",
          name: "Proving Ground",
          about: "",
          paths: [],
          taskPrefixes: ["QA-"],
          shape: "proving_ground",
        },
        {
          id: "gatehouse",
          name: "Gatehouse",
          about: "",
          paths: [],
          taskPrefixes: [],
          shape: "gatehouse",
        },
        {
          id: "town_square",
          name: "Town Square",
          about: "",
          paths: [],
          taskPrefixes: [],
          shape: "town_square",
        },
      ],
    };

    const md = `# Roadmap
| ID | Task | State | Notes |
| :--- | :--- | :--- | :--- |
| API-01 | Auth | done | ok |
| API-02 | Jobs | **review** | ok |
| UI-01 | Login | in-progress | ok |
| UI-02 | Nav | blocked | ok |
| QA-01 | Smoke | todo | ok |
| OTHER-9 | Misc | open | ok |

| ID | Task | Notes |
| :--- | :--- | :--- |
| API-99 | Backlog idea | no state column here |
`;
    const counts = parseTasks(md, cfg);
    expect(counts.api).toEqual({ done: 1, review: 1, inProgress: 0, todo: 0 });
    expect(counts.web).toEqual({ done: 0, review: 0, inProgress: 2, todo: 0 });
    expect(counts.proving_ground).toEqual({ done: 0, review: 0, inProgress: 0, todo: 1 });
    expect(counts.town_square).toEqual({ done: 0, review: 0, inProgress: 0, todo: 1 });
  });

  it("matches longest task prefix first", () => {
    const cfg = {
      ...DEFAULT_CONFIG,
      buildings: [
        { id: "web", name: "Web", about: "", paths: [], taskPrefixes: ["UI-"], shape: "workshop" },
        {
          id: "mobile",
          name: "Mobile",
          about: "",
          paths: [],
          taskPrefixes: ["UI-MOB-"],
          shape: "signal_post",
        },
        {
          id: "town_square",
          name: "Town Square",
          about: "",
          paths: [],
          taskPrefixes: [],
          shape: "town_square",
        },
      ],
    };
    const md = `| ID | Task | Status |\n| --- | --- | --- |\n| UI-MOB-01 | App | done |\n| UI-02 | Page | todo |`;
    const counts = parseTasks(md, cfg);
    expect(counts.mobile.done).toBe(1);
    expect(counts.web.todo).toBe(1);
  });
});

describe("parseGitLog", () => {
  it("matches custom commit signatures and falls back to other", () => {
    const sigs = [
      { id: "claude-code", name: "Claude Code", pattern: "[claude-code]", villager: false },
      { id: "antigravity", name: "Antigravity", pattern: "[antigravity]", villager: true },
      { id: "copilot", name: "Copilot", pattern: "[copilot]", villager: true },
    ];
    const rows = parseGitLog(
      "1111aaa\tchore: init [claude-code]\n2222bbb\tfeat: ui [antigravity]\n3333ccc\tfix: typo [copilot]\n4444ddd\tdocs: readme\n",
      sigs,
    );
    expect(rows.map((r) => r.by)).toEqual(["claude-code", "antigravity", "copilot", "other"]);
  });
});

describe("scanRepo", () => {
  it("reads configured tasksFile inside the project", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "avw-scan-"));
    dirs.push(dir);
    await mkdir(path.join(dir, "docs"), { recursive: true });
    await writeFile(
      path.join(dir, "docs", "BACKLOG.md"),
      "| ID | Task | Status |\n| --- | --- | --- |\n| CORE-1 | Init | done |\n",
      "utf8",
    );
    const res = await scanRepo(dir, { ...DEFAULT_CONFIG, tasksFile: "docs/BACKLOG.md" });
    expect(res.tasks.engine_house.done).toBe(1);
  });
});
