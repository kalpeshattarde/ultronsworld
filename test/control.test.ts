// @ts-nocheck
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createVillageServer, validateEvent } from "../src/server.mjs";

let app: any;
let port: number;
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "avw-ctl-"));
  app = createVillageServer({ port: 0, scan: false, projectRoot: root });
  port = await app.listen();
});

afterEach(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true });
});

function req(
  method: string,
  p: string,
  { headers = {}, body }: { headers?: any; body?: any } = {},
) {
  return new Promise<{ status: number; headers: any; text: string; json: any }>(
    (resolve, reject) => {
      const payload = body === undefined || typeof body === "string" ? body : JSON.stringify(body);
      const r = http.request(
        {
          host: "127.0.0.1",
          port,
          method,
          path: p,
          headers: {
            host: `127.0.0.1:${port}`,
            ...(payload !== undefined ? { "content-type": "application/json" } : {}),
            ...headers,
          },
        },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () => {
            let json = null;
            try {
              json = JSON.parse(text);
            } catch {
              /* not JSON */
            }
            resolve({ status: res.statusCode, headers: res.headers, text, json });
          });
        },
      );
      r.on("error", reject);
      r.end(payload);
    },
  );
}

const S = "abc123abc123";
const event = (e: any) => ({ v: 1, session: S, ...e });
const guarded = (callId: string) =>
  event({
    event: "PreToolUse",
    tool: "Edit",
    path: "src/app.ts",
    control: { callId, gatePending: true, waitMs: 60_000 },
  });
const ctl = (body: any, headers: any = {}) =>
  req("POST", "/control/session", { body: { session: S, ...body }, headers });
const decision = (callId: string) => req("GET", `/control/decision?session=${S}&callId=${callId}`);

describe("validateEvent guardrail fields", () => {
  const base = { v: 1, event: "Usage", session: "abc" };

  it("keeps clean usage numbers, fills missing counts, and cleans the model id", () => {
    const ev = validateEvent({
      ...base,
      usage: { model: "claude-opus-5-5<script>", inputTokens: 10.7, costUsd: 0.123456789 },
    });
    expect(ev.usage).toEqual({
      model: "claude-opus-5-5script",
      inputTokens: 10,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.12345679,
    });
  });

  it.each([-1, Number.NaN, Infinity, "5", 50_000_001, true])("rejects inputTokens = %s", (bad) => {
    expect(validateEvent({ ...base, usage: { inputTokens: bad } })).toBeNull();
  });

  it("rejects bad cost, bad alerts, and empty Usage events", () => {
    expect(validateEvent({ ...base, usage: { costUsd: 10_001 } })).toBeNull();
    expect(validateEvent({ ...base, usage: { costUsd: -0.01 } })).toBeNull();
    expect(validateEvent({ ...base, usage: [] })).toBeNull();
    expect(validateEvent(base)).toBeNull();
    expect(validateEvent({ ...base, alert: "nope" })).toBeNull();
    expect(validateEvent({ ...base, alert: "budget" })).toMatchObject({ alert: "budget" });
  });

  it("sanitises owner and control, dropping malformed ones without rejecting the event", () => {
    const ev = validateEvent({
      v: 1,
      event: "PreToolUse",
      session: "abc",
      tool: "Edit",
      owner: { id: "dev<1>", name: "Ann <b>" },
      control: { callId: "abc_123", gatePending: true, waitMs: 5000 },
    });
    expect(ev.owner).toEqual({ id: "dev1", name: "Ann b" });
    expect(ev.control).toEqual({ callId: "abc_123", gatePending: true, waitMs: 5000 });
    const junk = validateEvent({
      v: 1,
      event: "PreToolUse",
      session: "abc",
      owner: "me",
      control: { callId: "bad id!", gatePending: true },
    });
    expect(junk.owner).toBeUndefined();
    expect(junk.control).toBeUndefined();
    const longWait = validateEvent({
      v: 1,
      event: "PreToolUse",
      session: "abc",
      control: { callId: "c1", gatePending: true, waitMs: 1e9 },
    });
    expect(longWait.control).toEqual({ callId: "c1", gatePending: true });
  });

  it("leaves plain hook events unchanged", () => {
    const ev = validateEvent({ v: 1, event: "Stop", session: "abc" });
    expect(ev).toEqual({ v: 1, event: "Stop", session: "abc" });
  });
});

describe("usage over HTTP", () => {
  it("updates /state burn without exposing detector bookkeeping", async () => {
    await req("POST", "/events", {
      body: event({ event: "PreToolUse", tool: "Edit", path: "src/app.ts" }),
    });
    const r = await req("POST", "/events", {
      body: event({ event: "Usage", usage: { model: "claude-opus-5-5", inputTokens: 1_000_000 } }),
    });
    expect(r.status).toBe(204);
    const s = await req("GET", "/state");
    expect(s.json.metrics).toMatchObject({ costUsd: 4, calls: 1, tokens: 1_000_000 });
    expect(s.json.villagers[0].usage).toMatchObject({ costUsd: 4, model: "claude-opus-5-5" });
    expect(s.json.sessions[S]).toMatchObject({ costUsd: 4, paused: false });
    expect(s.json.tracking).toBeUndefined();
    expect(s.text).not.toContain("src/app.ts");
    expect(app.getRawState().tracking.writes["src/app.ts"]).toBeDefined();
  });

  it("rejects out-of-bounds usage with 400", async () => {
    const r = await req("POST", "/events", {
      body: event({ event: "Usage", usage: { outputTokens: -5 } }),
    });
    expect(r.status).toBe(400);
  });
});

describe("guarded tool calls and /control", () => {
  it("answers allow at once when nothing holds the session", async () => {
    const r = await req("POST", "/events", { body: guarded("call1") });
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.json).toEqual({ ok: true, decision: "allow" });
  });

  it("pause holds a call until Approve", async () => {
    expect((await req("POST", "/events", { body: event({ event: "SessionStart" }) })).status).toBe(
      204,
    );
    const p = await ctl({ action: "pause" });
    expect(p.status).toBe(200);
    expect(p.json).toMatchObject({ ok: true, session: S, paused: true, hold: { kind: "paused" } });

    const held = await req("POST", "/events", { body: guarded("call1") });
    expect(held.json).toMatchObject({ ok: true, decision: "hold", kind: "paused" });
    expect((await decision("call1")).json).toMatchObject({ decision: "pending", kind: "paused" });

    const state = (await req("GET", "/state")).json;
    expect(state.alerts.map((a) => a.kind)).toContain("approval");
    expect(state.villagers[0].status).toBe("waiting");

    const a = await ctl({ action: "approve" });
    expect(a.json).toMatchObject({ ok: true, resolved: 1, paused: true });
    expect((await decision("call1")).json).toMatchObject({ ok: true, decision: "approve" });
  });

  it("Block answers the waiting call with a reason", async () => {
    await req("POST", "/events", { body: event({ event: "SessionStart" }) });
    await ctl({ action: "pause" });
    await req("POST", "/events", { body: guarded("call2") });
    expect((await ctl({ action: "block", callId: "call2" })).json.resolved).toBe(1);
    const d = await decision("call2");
    expect(d.json.decision).toBe("block");
    expect(d.json.reason).toMatch(/pressed Block/);
  });

  it("Resume unpauses and releases waiting calls", async () => {
    await req("POST", "/events", { body: event({ event: "SessionStart" }) });
    await ctl({ action: "pause" });
    await req("POST", "/events", { body: guarded("call3") });
    const r = await ctl({ action: "resume" });
    expect(r.json).toMatchObject({ paused: false, hold: null, resolved: 1 });
    expect((await decision("call3")).json.decision).toBe("approve");
    expect((await req("POST", "/events", { body: guarded("call4") })).json.decision).toBe("allow");
  });

  it("a budget cap holds calls and raising it releases them", async () => {
    await req("POST", "/events", { body: event({ event: "Usage", usage: { costUsd: 1 } }) });
    await ctl({ action: "budget", budgetUsd: 0.5 });
    const s = await req("GET", `/control/session?session=${S}`);
    expect(s.json).toMatchObject({ budgetUsd: 0.5, costUsd: 1, hold: { kind: "budget" } });
    expect((await req("POST", "/events", { body: guarded("call5") })).json.decision).toBe("hold");
    expect((await ctl({ action: "budget", budgetUsd: 5 })).json.resolved).toBe(1);
    expect((await decision("call5")).json.decision).toBe("approve");
  });

  it("refuses bad control requests", async () => {
    await req("POST", "/events", { body: event({ event: "SessionStart" }) });
    expect(
      (
        await req("POST", "/control/session", {
          body: JSON.stringify({ session: S, action: "pause" }),
          headers: { "content-type": "text/plain" },
        })
      ).status,
    ).toBe(415);
    expect((await req("POST", "/control/session", { body: "x".repeat(9000) })).status).toBe(413);
    expect((await req("POST", "/control/session", { body: "{nope" })).status).toBe(400);
    const badAction = await ctl({ action: "explode" });
    expect(badAction.status).toBe(400);
    expect(badAction.json.error.code).toBe("bad_action");
    expect((await ctl({ action: "budget" })).json.error.code).toBe("bad_budget");
    expect((await ctl({ action: "budget", budgetUsd: -1 })).json.error.code).toBe("bad_budget");
    expect((await ctl({ action: "pause", session: "nobody" })).status).toBe(404);
    expect((await ctl({ action: "pause" }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await ctl({ action: "pause" }, { origin: `http://127.0.0.1:${port}` })).status).toBe(
      200,
    );
    expect((await ctl({ action: "resume" }, { host: "evil.example:80" })).status).toBe(421);
    expect((await req("PUT", "/control/session", { body: "{}" })).status).toBe(405);
    expect((await req("GET", "/control/session?session=bad!")).status).toBe(400);
    expect((await req("GET", "/control/session?session=nobody")).status).toBe(404);
    expect((await req("GET", `/control/decision?session=${S}&callId=bad!`)).status).toBe(400);
    const unknown = await decision("never");
    expect(unknown.status).toBe(404);
    expect(unknown.json.decision).toBe("unknown");
    expect((await req("POST", "/control/decision", { body: "{}" })).status).toBe(405);
  });
});
