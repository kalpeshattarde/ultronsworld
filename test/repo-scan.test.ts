// @ts-nocheck
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.mjs";
import {
  countTasks,
  parseChecklist,
  parseGitLog,
  parseTasks,
  scanRepo,
} from "../src/repo-scan.mjs";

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

/** Two work buildings with task prefixes, and two special ones that never get round-robin items. */
const CHECK_CONFIG = {
  ...DEFAULT_CONFIG,
  buildings: [
    { id: "api", name: "API", about: "", paths: [], taskPrefixes: ["API-"], shape: "engine_house" },
    {
      id: "web",
      name: "Web App",
      about: "",
      paths: [],
      taskPrefixes: ["UI-"],
      shape: "market_hall",
    },
    { id: "proving_ground", name: "Proving Ground", about: "", paths: [], taskPrefixes: [] },
    { id: "town_square", name: "Town Square", about: "", paths: [], taskPrefixes: [] },
  ],
};
const zero = { done: 0, review: 0, inProgress: 0, todo: 0 };

async function tmp() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "avw-check-"));
  dirs.push(dir);
  return dir;
}

describe("parseChecklist", () => {
  it("counts done, open and in-progress items by task prefix, else by the heading above", () => {
    const md = [
      "# Plan",
      "- [x] API-1 Rate limits",
      "- [ ] UI-2 Login form",
      "## Web App",
      "- [x] Dark mode",
      "* [/] Settings page",
      "+ [~] Profile page",
      "1. [X] API-3 stays in the API under the Web App heading",
      "### API ###",
      "  - [ ] Pagination",
    ].join("\r\n");
    expect(parseChecklist(md, CHECK_CONFIG)).toEqual({
      api: { done: 2, review: 0, inProgress: 0, todo: 1 },
      web: { done: 1, review: 0, inProgress: 2, todo: 1 },
      proving_ground: zero,
      town_square: zero,
    });
  });

  it("skips fenced code, malformed boxes and plain list items", () => {
    const md = [
      "~~~md",
      "- [x] API-9 an example in a fence",
      "~~~",
      "```",
      "- [ ] another example",
      "```",
      "- [-] not a box state",
      "- [x]no space after the box",
      "- plain item",
      "[x] no list marker",
      "- [x] API-4 counted",
    ].join("\n");
    const counts = parseChecklist(md, CHECK_CONFIG);
    expect(countTasks(counts)).toBe(1);
    expect(counts.api).toEqual({ ...zero, done: 1 });
  });

  it("deals items with no prefix or heading to the work buildings in turn", () => {
    const counts = parseChecklist("- [x] one\n- [ ] two\n- [x] three\n", CHECK_CONFIG);
    expect(counts).toEqual({
      api: { ...zero, done: 2 },
      web: { ...zero, todo: 1 },
      proving_ground: zero,
      town_square: zero,
    });
    expect(countTasks(parseChecklist("", CHECK_CONFIG))).toBe(0);
    expect(countTasks(null)).toBe(0);
  });
});

describe("scanRepo task sources", () => {
  it("falls back to a TODO.md checklist when no task table matches", async () => {
    const dir = await tmp();
    await writeFile(path.join(dir, "TASKS.md"), "# Tasks\n\nNothing in a table yet.\n");
    await writeFile(path.join(dir, "TODO.md"), "- [x] API-1 first\n- [ ] API-2 second\n");
    const res = await scanRepo(dir, CHECK_CONFIG);
    expect(res.taskSource).toEqual({ kind: "checklist", file: "TODO.md" });
    expect(res.tasks.api).toEqual({ ...zero, done: 1, todo: 1 });
  });

  it("reads a README checklist, and a task table wins over any checklist", async () => {
    const dir = await tmp();
    await writeFile(
      path.join(dir, "README.md"),
      "# App\n\n## Roadmap\n- [x] UI-1 Landing page\n- [/] UI-2 Pricing\n",
    );
    let res = await scanRepo(dir, CHECK_CONFIG);
    expect(res.taskSource).toEqual({ kind: "checklist", file: "README.md" });
    expect(res.tasks.web).toEqual({ ...zero, done: 1, inProgress: 1 });

    await writeFile(
      path.join(dir, "TASKS.md"),
      "| ID | Task | Status |\n| --- | --- | --- |\n| API-1 | Auth | done |\n\n- [ ] UI-9 not counted\n",
    );
    res = await scanRepo(dir, CHECK_CONFIG);
    expect(res.taskSource).toEqual({ kind: "table", file: "TASKS.md" });
    expect(res.tasks.api.done).toBe(1);
    expect(countTasks(res.tasks)).toBe(1);
  });

  it("has no task source when the project lists no tasks", async () => {
    const dir = await tmp();
    await writeFile(path.join(dir, "README.md"), "# App\n\nJust prose, and [x] not in a list.\n");
    const res = await scanRepo(dir, CHECK_CONFIG);
    expect(res.taskSource).toBeNull();
    expect(countTasks(res.tasks)).toBe(0);
  });
});
