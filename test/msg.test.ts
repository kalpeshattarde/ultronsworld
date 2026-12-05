// @ts-nocheck
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/msg.mjs";
import { createVillageServer } from "../src/server.mjs";

const SQUADS = [
  { id: "core", name: "Core Squad" },
  { id: "ui", name: "UI Squad" },
  { id: "qa", name: "QA Squad" },
];

const dirs: string[] = [];
const tmp = async (withConfig = true) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "avw-msg-"));
  dirs.push(dir);
  if (withConfig) {
    await writeFile(
      path.join(dir, "agents-village.config.json"),
      JSON.stringify({ squads: SQUADS, messageLog: "fleet/messages.jsonl" }),
      "utf8",
    );
  }
  return dir;
};

const logOf = async (root, rel = "fleet/messages.jsonl") =>
  (await readFile(path.join(root, rel), "utf8").catch(() => ""))
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

async function cli(argv, env = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, {
    env,
    root: env.AVW_PROJECT,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const send = (extra = [], body = "Need the test fixtures") => [
  "send",
  "--from",
  "fleet-qa-lead",
  "--to",
  "fleet-ui-lead",
  "--kind",
  "question",
  "--subject",
  "Which set?",
  "--body",
  body,
  ...extra,
];

let app;
afterEach(async () => {
  await app?.close();
  app = undefined;
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

describe("msg CLI with server up", () => {
  it("sends, reads inbox and thread through the server", async () => {
    const serverRoot = await tmp();
    app = createVillageServer({ port: 0, scan: false, projectRoot: serverRoot });
    const port = await app.listen();

    const clientRoot = await tmp();
    const env = { AVW_PORT: String(port), AVW_PROJECT: clientRoot };

    const s = await cli(send(["--ref", "UI-03", "--ref", "docs/GUIDE.md"]), env);
    expect(s.code).toBe(0);
    const id = s.out.trim();
    expect(id).toMatch(/^m-\d+-[0-9a-f]{4}$/);
    expect((await logOf(serverRoot)).map((m) => m.id)).toEqual([id]);
    expect(await logOf(clientRoot)).toEqual([]);

    const reply = [
      "send",
      "--from",
      "fleet-ui-lead",
      "--to",
      "fleet-qa-lead",
      "--kind",
      "answer",
      "--subject",
      "auth-fixtures",
      "--reply",
      id,
    ];
    expect((await cli(reply, env)).code).toBe(0);

    const inbox = await cli(["inbox", "--to", "fleet-ui-lead"], env);
    expect(inbox.out).toContain("question fleet-qa-lead → fleet-ui-lead: Which set?");
    expect(inbox.out).toContain("  Need the test fixtures");
    expect(inbox.out).not.toContain("auth-fixtures");

    const json = await cli(["inbox", "--to", "ui", "--members", "--json"], env);
    expect(JSON.parse(json.out).map((m) => m.id)).toEqual([id]);

    const t = await cli(["thread", id, "--json"], env);
    expect(JSON.parse(t.out)).toHaveLength(2);
    const text = await cli(["thread", id], env);
    expect(text.out).toContain("answer fleet-ui-lead → fleet-qa-lead: auth-fixtures");
  });

  it("reports a rejected message plainly", async () => {
    app = createVillageServer({ port: 0, scan: false, projectRoot: await tmp() });
    const port = await app.listen();
    const env = { AVW_PORT: String(port), AVW_PROJECT: await tmp() };
    const r = await cli(send(["--ref", "../x"]), env);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Not sent");
  });
});

describe("msg CLI with server down", () => {
  it("writes to the configured log and reads inbox from it", async () => {
    const root = await tmp();
    const env = { AVW_PORT: "1", AVW_PROJECT: root };
    const s = await cli(send(), env);
    expect(s.code).toBe(0);
    expect((await logOf(root))[0]).toMatchObject({
      id: s.out.trim(),
      from: "fleet-qa-lead",
      kind: "question",
    });
    const inbox = await cli(["inbox", "--to", "fleet-ui-lead", "--limit", "5"], env);
    expect(inbox.out).toContain("Which set?");
    expect((await cli(["inbox", "--to", "founder"], env)).out).toBe("No messages.");
    expect((await cli(["thread", s.out.trim()], env)).code).toBe(0);
    expect((await cli(["thread", "m-0-0000"], env)).code).toBe(1);
  });

  it("refuses secrets, bad kinds and bad flags with exit 1", async () => {
    const root = await tmp();
    const env = { AVW_PORT: "1", AVW_PROJECT: root };
    const secret = await cli(send([], "token=abc123"), env);
    expect(secret.code).toBe(1);
    expect(secret.err).not.toContain("abc123");
    const badKind = send().map((a) => (a === "question" ? "yell" : a));
    expect((await cli(badKind, env)).code).toBe(1);
    expect((await cli(["inbox"], env)).code).toBe(1);
    expect((await cli(["inbox", "--to", "all", "--limit", "0"], env)).code).toBe(1);
    expect((await cli(["bogus"], env)).code).toBe(1);
    expect(await logOf(root)).toEqual([]);
  });

  it("prints plain help with no arguments", async () => {
    const r = await cli([], {});
    expect(r.code).toBe(0);
    expect(r.out).toContain("ultronview msg send");
  });

  it("works via bin/avw.mjs msg --project", async () => {
    const root = await tmp();
    const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "avw.mjs");
    const env = { ...process.env, AVW_PORT: "1" };
    const out = await new Promise((resolve, reject) =>
      execFile(process.execPath, [bin, "msg", ...send(), "--project", root], { env }, (e, so) =>
        e ? reject(e) : resolve(so),
      ),
    );
    expect(String(out).trim()).toMatch(/^m-/);
    expect(await logOf(root)).toHaveLength(1);
  });
});
