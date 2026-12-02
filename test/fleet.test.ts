// @ts-nocheck
import http from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createVillageServer } from "../src/server.mjs";

const SQUADS = [
  { id: "core", name: "Core Squad", focus: "API" },
  { id: "ui", name: "UI Squad", focus: "Pages" },
  { id: "qa", name: "QA Squad", focus: "Tests" },
  { id: "security", name: "Security Squad", focus: "Guards" },
];

let app;
let port;
let root;
const roots: string[] = [];

afterEach(async () => {
  await app?.close();
  app = undefined;
  while (roots.length) await rm(roots.pop()!, { recursive: true, force: true });
});

async function start(opts = {}) {
  root = await mkdtemp(path.join(os.tmpdir(), "avw-fleet-"));
  roots.push(root);
  await writeFile(
    path.join(root, "agents-village.config.json"),
    JSON.stringify({
      squads: opts.squads ?? SQUADS,
      coverageDir: "fleet/coverage",
      messageLog: "fleet/messages.jsonl",
    }),
    "utf8",
  );
  if (opts.setup) await opts.setup(root);
  app = createVillageServer({ port: 0, scan: false, projectRoot: root, ...opts.server });
  port = await app.listen();
}

function req(method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const h = { host: `127.0.0.1:${port}`, ...headers };
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: h }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    r.on("error", reject);
    r.end(body);
  });
}

const json = { "content-type": "application/json" };
const msg = {
  from: "fleet-qa-lead",
  to: "fleet-ui-lead",
  kind: "question",
  subject: "Which set?",
  body: "SECRET-BODY-TEXT",
};
const post = (m = msg) =>
  req("POST", "/fleet/messages", { headers: json, body: JSON.stringify(m) });
const logLines = async () =>
  (await readFile(path.join(root, "fleet/messages.jsonl"), "utf8").catch(() => ""))
    .split("\n")
    .filter(Boolean);

describe("POST /fleet/messages", () => {
  it("stores with server id and time, appends to the log, returns 201", async () => {
    await start();
    const r = await post({ ...msg, id: "m-evil", at: "1999" });
    expect(r.status).toBe(201);
    const stored = JSON.parse(r.text);
    expect(stored.id).toMatch(/^m-\d+-[0-9a-f]{4}$/);
    expect(stored.at).not.toBe("1999");
    expect(await logLines()).toHaveLength(1);
    expect(JSON.parse((await logLines())[0]).id).toBe(stored.id);
  });

  it("answers 400, 413, 415 and 421", async () => {
    await start();
    expect((await post({ ...msg, kind: "nope" })).status).toBe(400);
    expect((await req("POST", "/fleet/messages", { headers: json, body: "{bad" })).status).toBe(
      400,
    );
    const secret = await post({ ...msg, body: "password=abc" });
    expect(secret.status).toBe(400);
    expect(secret.text).toContain("secret_like");
    expect(secret.text).not.toContain("abc");
    const text = { "content-type": "text/plain" };
    expect((await req("POST", "/fleet/messages", { headers: text, body: "{}" })).status).toBe(415);
    const big = JSON.stringify({ ...msg, body: "x".repeat(9000) });
    expect((await req("POST", "/fleet/messages", { headers: json, body: big })).status).toBe(413);
    const evil = { ...json, host: "evil.example" };
    expect(
      (await req("POST", "/fleet/messages", { headers: evil, body: JSON.stringify(msg) })).status,
    ).toBe(421);
    expect((await req("PUT", "/fleet/messages")).status).toBe(405);
    expect(await logLines()).toHaveLength(0);
  });
});

describe("GET /fleet/messages", () => {
  it("filters by recipient, since, limit, members and thread", async () => {
    await start();
    const a = JSON.parse((await post()).text);
    const answer = {
      ...msg,
      from: "fleet-ui-lead",
      to: "fleet-qa-lead",
      kind: "answer",
      subject: "A",
      replyTo: a.id,
    };
    const b = JSON.parse((await post(answer)).text);
    await post({ ...msg, to: "ui", subject: "squad" });
    await post({ ...msg, to: "coordinator", subject: "c" });
    const get = async (q) => JSON.parse((await req("GET", `/fleet/messages${q}`)).text);
    expect((await get("")).length).toBe(4);
    expect((await get("?to=fleet-ui-lead")).map((m) => m.subject)).toEqual(["Which set?", "squad"]);
    expect((await get("?to=ui")).map((m) => m.subject)).toEqual(["squad"]);
    expect((await get("?to=ui&members=1")).length).toBe(2);
    expect((await get("?limit=2")).length).toBe(2);
    const future = encodeURIComponent(new Date(Date.now() + 60000).toISOString());
    expect((await get(`?since=${future}`)).length).toBe(0);
    expect((await get(`?thread=${a.id}`)).map((m) => m.id)).toEqual([a.id, b.id]);
    expect((await req("GET", "/fleet/messages?to=Bad%20Id")).status).toBe(400);
    expect((await req("GET", "/fleet/messages?since=zzz")).status).toBe(400);
  });

  it("loads the last 500 messages from the log at start", async () => {
    await start({
      setup: async (r) => {
        await mkdir(path.join(r, "fleet"), { recursive: true });
        const line = (i) =>
          JSON.stringify({
            id: `m-${i}-aaaa`,
            at: "2026-12-02T10:00:00Z",
            from: "a",
            to: "all",
            kind: "note",
            subject: `s${i}`,
            body: "",
            refs: [],
          });
        const lines = Array.from({ length: 520 }, (_, i) => line(i)).join("\n");
        await writeFile(path.join(r, "fleet/messages.jsonl"), lines + "\nbad line\n");
      },
    });
    expect(app.getMessages()).toHaveLength(500);
    expect(app.getMessages()[0].id).toBe("m-20-aaaa");
  });
});

describe("fleet state", () => {
  it("serves configured squads, counts and newest messages without bodies", async () => {
    await start({
      setup: async (r) => {
        await mkdir(path.join(r, ".claude/agents"), { recursive: true });
        await mkdir(path.join(r, "fleet/coverage"), { recursive: true });
        for (const f of ["fleet-ui-lead.md", "fleet-ui-forms.md", "fleet-security-lead.md"])
          await writeFile(path.join(r, ".claude/agents", f), "x");
        const cov = [{ status: "built" }, { status: "gap" }, { status: "gap" }];
        await writeFile(path.join(r, "fleet/coverage/ui.json"), JSON.stringify(cov));
      },
    });
    await new Promise((r) => setTimeout(r, 150));
    await post();
    const hook = {
      v: 1,
      event: "SubagentStart",
      session: "abc123abc123",
      agentId: "x1",
      agentType: "fleet-security-lead",
    };
    await req("POST", "/events", { headers: json, body: JSON.stringify(hook) });
    const state = JSON.parse((await req("GET", "/state")).text);
    const sq = (id) => state.fleet.squads.find((s) => s.id === id);
    expect(state.fleet.squads.map((s) => s.id)).toEqual(["core", "ui", "qa", "security"]);
    expect(sq("ui").members).toBe(2);
    expect(sq("ui").coverage).toEqual({ built: 1, partial: 0, gap: 2, not_needed: 0, total: 3 });
    expect(sq("core").coverage.total).toBe(20);
    expect(sq("security").members).toBe(1);
    expect(sq("security").active).toEqual(["fleet-security-lead"]);
    expect(sq("qa").active).toEqual(["fleet-qa-lead"]);
    expect(state.fleet.messages).toHaveLength(1);
    const keys = Object.keys(state.fleet.messages[0]).sort();
    expect(keys).toEqual(["at", "from", "id", "kind", "subject", "to"]);
    expect(JSON.stringify(state)).not.toContain("SECRET-BODY-TEXT");
  });
});

describe("demo mode", () => {
  it("scripts fleet messages in memory only and never writes the log", async () => {
    await start({ server: { demo: true, demoMessageMs: 20 } });
    await new Promise((r) => setTimeout(r, 250));
    const state = JSON.parse((await req("GET", "/state")).text);
    const kinds = state.fleet.messages.map((m) => m.kind);
    expect(kinds).toEqual(expect.arrayContaining(["question", "answer", "done"]));
    expect(state.fleet.messages.every((m) => m.id.startsWith("m-demo-"))).toBe(true);
    const demoMsgs = app.getMessages();
    expect(demoMsgs.every((m) => m.demo === true)).toBe(true);
    expect(demoMsgs.find((m) => m.kind === "answer").replyTo).toMatch(/^m-demo-/);
    expect(await logLines()).toEqual([]);
  });
});
