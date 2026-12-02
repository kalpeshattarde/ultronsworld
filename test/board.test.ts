// @ts-nocheck
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendToLog,
  buildFleetState,
  countMembers,
  filterMessages,
  isForRecipient,
  makeMessageId,
  readCoverage,
  readLog,
  squadOf,
  threadOf,
  validateMessage,
} from "../src/board.mjs";
import { MESSAGE_LIMITS } from "../src/contract.mjs";

const SQUADS = [
  { id: "core", name: "Core Squad" },
  { id: "ui", name: "UI Squad" },
  { id: "qa", name: "QA Squad" },
  { id: "system_design", name: "System Design Squad" },
];

const ok = {
  from: "fleet-ui-lead",
  to: "fleet-qa-lead",
  kind: "question",
  subject: "Which set?",
  body: "Line one\nLine two",
  refs: ["API-03", "src/board.mjs", "docs/GUIDE.md:12"],
};

const dirs: string[] = [];
const tmp = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "avw-board-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

describe("validateMessage", () => {
  it("accepts a good message and strips control characters from the body", () => {
    const r = validateMessage({ ...ok, body: "a\u0000b\u0007c\nd\r\ne" });
    expect(r.ok).toBe(true);
    expect(r.message.body).toBe("abc\nd\ne");
    expect(r.message.refs).toHaveLength(3);
  });

  it("accepts squads, coordinator, founder and all", () => {
    for (const to of ["ui", "system_design", "coordinator", "founder", "all"])
      expect(validateMessage({ ...ok, to }).ok).toBe(true);
  });

  it("enforces each limit", () => {
    const L = MESSAGE_LIMITS;
    const code = (patch) => validateMessage({ ...ok, ...patch }).error?.code;
    expect(code({ subject: "x".repeat(L.subjectMax + 1) })).toBe("too_long");
    expect(validateMessage({ ...ok, subject: "x".repeat(L.subjectMax) }).ok).toBe(true);
    expect(code({ body: "x".repeat(L.bodyMax + 1) })).toBe("too_long");
    expect(validateMessage({ ...ok, body: "x".repeat(L.bodyMax) }).ok).toBe(true);
    expect(code({ from: "a".repeat(L.idMax + 1) })).toBe("too_long");
    expect(code({ refs: Array(L.refsMax + 1).fill("API-01") })).toBe("too_many_refs");
    expect(code({ refs: ["a/" + "x".repeat(L.refMax)] })).toBe("bad_ref");
    expect(code({ subject: "  " })).toBe("missing_field");
  });

  it("rejects bad ids and kinds", () => {
    const code = (patch) => validateMessage({ ...ok, ...patch }).error?.code;
    expect(code({ from: "Bad Id" })).toBe("bad_id");
    expect(code({ to: "-x" })).toBe("bad_id");
    expect(code({ to: undefined })).toBe("missing_field");
    expect(code({ kind: "shout" })).toBe("bad_kind");
    expect(code({ replyTo: "nope" })).toBe("bad_reply");
    expect(validateMessage(null).error.code).toBe("invalid_input");
  });

  it("rejects unsafe path refs", () => {
    for (const ref of ["../x", "a/../b", "/etc/passwd", "C:/x", "a\\b", "~/x", ""])
      expect(validateMessage({ ...ok, refs: [ref] }).error?.code).toBe("bad_ref");
  });

  it("detects secrets without echoing them", () => {
    const secrets = [
      "sk-ant-api03-abcdef",
      "sk-abcdefghijklmnop",
      "eyJhbGciOiJIUzI1NiJ9.x.y",
      "AKIAABCDEFGHIJKLMNOP",
      "ghp_abc123",
      "xoxb-123",
      "xoxp-123",
      "-----BEGIN PRIVATE KEY-----",
      "password=hunter2",
      "token = abc",
    ];
    for (const s of secrets) {
      for (const field of ["subject", "body"]) {
        const r = validateMessage({ ...ok, [field]: `see ${s} here` });
        expect(r.ok).toBe(false);
        expect(r.error.code).toBe("secret_like");
        expect(JSON.stringify(r)).not.toContain(s);
      }
    }
  });

  it("does not flag ordinary words", () => {
    const body = "risk-based task-list; the token budget is fine";
    expect(validateMessage({ ...ok, body }).ok).toBe(true);
  });
});

describe("ids and routing", () => {
  it("makes m-<ms>-<4 hex> ids", () => {
    expect(makeMessageId(1700000000000)).toMatch(/^m-1700000000000-[0-9a-f]{4}$/);
    expect(makeMessageId(5, () => "abcd")).toBe("m-5-abcd");
  });

  it("maps agents to configured squads", () => {
    expect(squadOf("fleet-core-lead", SQUADS)).toBe("core");
    expect(squadOf("fleet-system-design-caching", SQUADS)).toBe("system_design");
    expect(squadOf("fleet-ui-forms", SQUADS)).toBe("ui");
    expect(squadOf("db-engineer", SQUADS)).toBeNull();
    expect(squadOf("fleet-unknown-x", SQUADS)).toBeNull();
    expect(squadOf(undefined, SQUADS)).toBeNull();
  });

  it("routes to agent, squad, coordinator, founder and all", () => {
    const m = (to) => ({ to });
    const agent = "fleet-system-design-lead";
    expect(isForRecipient(m(agent), agent, { squads: SQUADS })).toBe(true);
    expect(isForRecipient(m("system_design"), agent, { squads: SQUADS })).toBe(true);
    expect(isForRecipient(m("all"), agent, { squads: SQUADS })).toBe(true);
    expect(isForRecipient(m("ui"), agent, { squads: SQUADS })).toBe(false);
    expect(isForRecipient(m("fleet-system-design-caching"), agent, { squads: SQUADS })).toBe(false);
    expect(isForRecipient(m("coordinator"), agent, { squads: SQUADS })).toBe(false);

    expect(isForRecipient(m("ui"), "ui", { squads: SQUADS })).toBe(true);
    expect(isForRecipient(m("all"), "ui", { squads: SQUADS })).toBe(true);
    expect(isForRecipient(m("fleet-ui-lead"), "ui", { squads: SQUADS })).toBe(false);
    expect(isForRecipient(m("fleet-ui-lead"), "ui", { includeMembers: true, squads: SQUADS })).toBe(
      true,
    );
    expect(isForRecipient(m("fleet-qa-lead"), "ui", { includeMembers: true, squads: SQUADS })).toBe(
      false,
    );

    expect(isForRecipient(m("coordinator"), "coordinator", { squads: SQUADS })).toBe(true);
    expect(isForRecipient(m("all"), "founder", { squads: SQUADS })).toBe(true);
  });

  it("filters by recipient, since and limit and finds threads", () => {
    const at = (n) => `2026-12-02T10:0${n}:00.000Z`;
    const list = [
      { id: "m-1", at: at(1), to: "all", from: "a" },
      { id: "m-2", at: at(2), to: "coordinator", from: "a", replyTo: "m-1" },
      { id: "m-3", at: at(3), to: "all", from: "a", replyTo: "m-2" },
      { id: "m-4", at: at(4), to: "all", from: "a" },
    ];
    const ids = (l) => l.map((m) => m.id);
    expect(ids(filterMessages(list, { to: "coordinator", squads: SQUADS }))).toEqual([
      "m-1",
      "m-2",
      "m-3",
      "m-4",
    ]);
    expect(ids(filterMessages(list, { to: "founder", limit: 2, squads: SQUADS }))).toEqual([
      "m-3",
      "m-4",
    ]);
    expect(ids(filterMessages(list, { since: at(2), squads: SQUADS }))).toEqual(["m-3", "m-4"]);
    expect(ids(threadOf(list, "m-1"))).toEqual(["m-1", "m-2", "m-3"]);
    expect(threadOf(list, "m-9")).toEqual([]);
  });
});

describe("log", () => {
  it("appends LF-ended lines and reads them back from configured path, skipping corrupt lines", async () => {
    const root = await tmp();
    const logPath = "custom/messages.jsonl";
    expect(await readLog(root, { messageLog: logPath })).toEqual([]);
    const a = {
      id: "m-1-aaaa",
      at: "2026-12-02T10:00:00Z",
      from: "a",
      to: "all",
      kind: "note",
      subject: "s",
      body: "b",
      refs: [],
    };
    await appendToLog(root, a, logPath);
    const file = path.join(root, logPath);
    await writeFile(file, (await readFile(file, "utf8")) + "{not json\n[1]\n\n", "utf8");
    await appendToLog(root, { ...a, id: "m-2-bbbb" }, logPath);
    const raw = await readFile(file, "utf8");
    expect(raw).not.toContain("\r");
    expect(raw.endsWith("\n")).toBe(true);
    const back = await readLog(root, { messageLog: logPath });
    expect(back.map((m) => m.id)).toEqual(["m-1-aaaa", "m-2-bbbb"]);
    expect((await readLog(root, { limit: 1, messageLog: logPath })).map((m) => m.id)).toEqual([
      "m-2-bbbb",
    ]);
  });
});

describe("fleet state helpers", () => {
  it("counts coverage in configured dir and falls back to zeros", async () => {
    const root = await tmp();
    const covDir = "qa/coverage";
    const zero = { built: 0, partial: 0, gap: 0, not_needed: 0, total: 20 };
    expect(await readCoverage(root, "ui", covDir)).toEqual(zero);
    await mkdir(path.join(root, covDir), { recursive: true });
    const entries = [{ status: "built" }, { status: "built" }, { status: "gap" }, { status: "x" }];
    await writeFile(path.join(root, covDir, "ui.json"), JSON.stringify(entries));
    await writeFile(path.join(root, covDir, "qa.json"), "not json");
    expect(await readCoverage(root, "ui", covDir)).toEqual({
      built: 2,
      partial: 0,
      gap: 1,
      not_needed: 0,
      total: 3,
    });
    expect((await readCoverage(root, "qa", covDir)).total).toBe(20);
  });

  it("counts member files per squad", async () => {
    const root = await tmp();
    await mkdir(path.join(root, ".claude", "agents"), { recursive: true });
    const files = ["fleet-ui-lead.md", "fleet-ui-forms.md", "fleet-system-design-lead.md"];
    for (const f of [...files, "other.md", "fleet-ui-x.txt"])
      await writeFile(path.join(root, ".claude", "agents", f), "x");
    const c = await countMembers(root, SQUADS);
    expect(c.ui).toBe(2);
    expect(c.system_design).toBe(1);
    expect(c.core).toBe(0);
  });

  it("builds state: newest first, no bodies, recent actives only", () => {
    const now = Date.parse("2026-12-02T10:10:00Z");
    const seen = new Map([
      ["fleet-ui-lead", now - 60_000],
      ["fleet-ui-old", now - 10 * 60_000],
    ]);
    const messages = Array.from({ length: 40 }, (_, i) => ({
      id: `m-${i}`,
      at: "t",
      from: "a",
      to: "all",
      kind: "note",
      subject: `s${i}`,
      body: "SECRET-BODY",
    }));
    const f = buildFleetState({ squads: SQUADS, facts: {}, seen, messages, nowMs: now });
    expect(f.squads).toHaveLength(4);
    expect(f.squads.find((s) => s.id === "ui").active).toEqual(["fleet-ui-lead"]);
    expect(f.messages).toHaveLength(30);
    expect(f.messages[0].id).toBe("m-39");
    expect(JSON.stringify(f)).not.toContain("SECRET-BODY");
  });
});
