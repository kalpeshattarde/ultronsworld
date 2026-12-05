// @ts-nocheck
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import { appendFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  makeCallId,
  proxyCountsUsage,
  readTranscriptUsage,
  tallyTranscriptUsage,
} from "../src/hook.mjs";

const HOOK = path.resolve(__dirname, "..", "src", "hook.mjs");
let dir: string;
let server: http.Server | undefined;
let posts: any[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "avw-guard-"));
  posts = [];
});
afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  server = undefined;
  await rm(dir, { recursive: true, force: true });
});

/** A fake village: `onEvent(body)` answers POST /events, `onDecision(url)` answers polls. */
async function fakeVillage({
  onEvent = () => [204, null],
  onDecision = () => [404, { decision: "unknown" }],
}: any = {}) {
  server = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      const [status, body] =
        req.method === "POST" && req.url === "/events"
          ? onEvent(JSON.parse(b))
          : req.url?.startsWith("/control/decision")
            ? onDecision(req.url)
            : [404, null];
      if (req.method === "POST") posts.push(JSON.parse(b));
      res.writeHead(status, body ? { "content-type": "application/json" } : {});
      res.end(body ? JSON.stringify(body) : undefined);
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  return (server!.address() as any).port as number;
}

function runHook(input: any, port: number, args: string[] = [], env: Record<string, string> = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string; ms: number }>(
    (resolve) => {
      const t0 = Date.now();
      const childEnv: Record<string, string> = {
        ...process.env,
        CLAUDE_PROJECT_DIR: dir,
        AVW_PORT: String(port),
        TEMP: dir,
        TMP: dir,
        TMPDIR: dir,
        ...env,
      };
      delete childEnv.AVW_GUARD;
      delete childEnv.AVW_READ_USAGE;
      const p = spawn(process.execPath, [HOOK, ...args], { env: childEnv });
      let stdout = "";
      let stderr = "";
      p.stdout.on("data", (d) => (stdout += d));
      p.stderr.on("data", (d) => (stderr += d));
      p.on("close", (code) => resolve({ code, stdout, stderr, ms: Date.now() - t0 }));
      p.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
    },
  );
}

const preEdit = {
  hook_event_name: "PreToolUse",
  session_id: "guard-session",
  tool_name: "Edit",
  tool_use_id: "toolu_01",
  tool_input: { file_path: "src/app.ts", old_string: "SECRET OLD", new_string: "SECRET NEW" },
};

describe("guard mode", () => {
  it("lets the call through at once when the village allows it", async () => {
    const port = await fakeVillage({ onEvent: () => [200, { ok: true, decision: "allow" }] });
    const r = await runHook(preEdit, port, ["--guard"]);
    expect(r.code).toBe(0);
    expect(r.stdout + r.stderr).toBe("");
    expect(posts).toHaveLength(1);
    expect(posts[0].control).toMatchObject({ callId: makeCallId("toolu_01"), gatePending: true });
    expect(posts[0].control.waitMs).toBeGreaterThan(500_000);
    expect(posts[0].path).toBe("src/app.ts");
    expect(JSON.stringify(posts)).not.toContain("SECRET");
    expect(JSON.stringify(posts)).not.toContain("toolu_01");
  });

  it("waits while held, then exits 2 with a plain reason when you press Block", async () => {
    let polls = 0;
    const port = await fakeVillage({
      onEvent: () => [
        200,
        { ok: true, decision: "hold", kind: "paused", reason: "Paused from UltronView" },
      ],
      onDecision: (url: string) => {
        polls += 1;
        expect(url).toContain(`callId=${makeCallId("toolu_01")}`);
        return polls < 2
          ? [200, { ok: true, decision: "pending" }]
          : [200, { ok: true, decision: "block", reason: "the user pressed Block in UltronView" }];
      },
    });
    const r = await runHook(preEdit, port, ["--guard", "--guard-timeout", "60"]);
    expect(r.code).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      "UltronView blocked this tool call: the user pressed Block in UltronView. Stop and ask the user how to continue.\n",
    );
    expect(polls).toBe(2);
  });

  it("continues after Approve", async () => {
    const port = await fakeVillage({
      onEvent: () => [
        200,
        { ok: true, decision: "hold", kind: "loop", reason: "3 failures in a row" },
      ],
      onDecision: () => [200, { ok: true, decision: "approve" }],
    });
    const r = await runHook(preEdit, port, [], { AVW_GUARD: "1" });
    expect(r.code).toBe(0);
    expect(r.stdout + r.stderr).toBe("");
  });

  it("fails open when the village forgets the call or is down", async () => {
    const port = await fakeVillage({
      onEvent: () => [200, { ok: true, decision: "hold", kind: "paused", reason: "Paused" }],
    });
    const forgotten = await runHook(preEdit, port, ["--guard"]);
    expect(forgotten.code).toBe(0);
    await new Promise((r) => server!.close(r));
    server = undefined;
    const down = await runHook(preEdit, port, ["--guard"]);
    expect(down.code).toBe(0);
    expect(down.stdout + down.stderr).toBe("");
    expect(down.ms).toBeLessThan(3000);
  });

  it("leaves other events on the fast path", async () => {
    const port = await fakeVillage();
    const r = await runHook({ hook_event_name: "Stop", session_id: "s" }, port, ["--guard"]);
    expect(r.code).toBe(0);
    expect(posts[0].event).toBe("Stop");
    expect(posts[0].control).toBeUndefined();
  });

  it("adds the owner label from AVW_OWNER", async () => {
    const port = await fakeVillage();
    await runHook({ hook_event_name: "Stop", session_id: "s" }, port, [], {
      AVW_OWNER: "Dev <One>",
    });
    expect(posts[0].owner).toEqual({ name: "Dev One" });
  });
});

const line = (o: any) => JSON.stringify(o) + "\n";
const assistant = (id: string, model: string, usage: any, text = "SECRET COMPLETION") =>
  line({
    type: "assistant",
    uuid: `u-${id}-${Math.random()}`,
    message: { id, model, role: "assistant", content: [{ type: "text", text }], usage },
  });
const TRANSCRIPT = [
  line({ type: "user", message: { role: "user", content: 'SECRET PROMPT with "usage" in it' } }),
  assistant("msg_1", "claude-opus-5-5", {
    input_tokens: 10,
    output_tokens: 5,
    cache_read_input_tokens: 100,
    cache_creation_input_tokens: 50,
  }),
  // Same message again (one line per content block): only the growth counts.
  assistant("msg_1", "claude-opus-5-5", {
    input_tokens: 10,
    output_tokens: 30,
    cache_read_input_tokens: 100,
    cache_creation_input_tokens: 50,
  }),
  assistant("msg_2", "claude-sonnet-5-5", { input_tokens: 3, output_tokens: 7 }),
  assistant("msg_3", "<synthetic>", { input_tokens: 0, output_tokens: 0 }),
  '{ broken json with "usage"\n',
].join("");

describe("transcript usage", () => {
  it("counts each message once and keeps only numbers and models", () => {
    const { byModel, counted } = tallyTranscriptUsage(TRANSCRIPT);
    expect(Object.fromEntries(byModel)).toEqual({
      "claude-opus-5-5": {
        inputTokens: 10,
        outputTokens: 30,
        cacheReadTokens: 100,
        cacheWriteTokens: 50,
      },
      "claude-sonnet-5-5": {
        inputTokens: 3,
        outputTokens: 7,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    });
    expect(JSON.stringify(counted)).not.toContain("msg_");
    expect(counted.every((row) => /^[0-9a-f]{16}$/.test(row[0]))).toBe(true);
    const again = tallyTranscriptUsage(
      assistant("msg_2", "claude-sonnet-5-5", { input_tokens: 3, output_tokens: 9 }),
      counted,
    );
    expect(Object.fromEntries(again.byModel)).toEqual({
      "claude-sonnet-5-5": {
        inputTokens: 0,
        outputTokens: 2,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    });
  });

  it("reads only new complete lines on each call", async () => {
    const file = path.join(dir, "session.jsonl");
    const state = path.join(dir, "state");
    await rm(state, { recursive: true, force: true });
    await writeFile(file, TRANSCRIPT);
    const { mkdir } = await import("node:fs/promises");
    await mkdir(state);
    const first = await readTranscriptUsage(file, { stateDir: state });
    expect(first.map((u) => u.model).sort()).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    expect(await readTranscriptUsage(file, { stateDir: state })).toEqual([]);
    const next = assistant("msg_4", "claude-opus-5-5", { input_tokens: 1, output_tokens: 2 });
    await appendFile(file, next.slice(0, 20));
    expect(await readTranscriptUsage(file, { stateDir: state })).toEqual([]);
    await appendFile(file, next.slice(20));
    expect(await readTranscriptUsage(file, { stateDir: state })).toEqual([
      {
        model: "claude-opus-5-5",
        inputTokens: 1,
        outputTokens: 2,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    ]);
    const saved = await readdir(state);
    expect(saved.filter((f) => f.endsWith(".lock"))).toEqual([]);
    expect(await readTranscriptUsage("relative.jsonl", { stateDir: state })).toEqual([]);
    expect(await readTranscriptUsage(path.join(dir, "notes.txt"), { stateDir: state })).toEqual([]);
  });

  it("the hook posts usage before the event, and never any text", async () => {
    const port = await fakeVillage();
    const transcript = path.join(dir, "t.jsonl");
    await writeFile(transcript, TRANSCRIPT);
    const input = {
      hook_event_name: "PostToolUse",
      session_id: "usage-session",
      transcript_path: transcript,
      tool_name: "Read",
      tool_input: { file_path: "src/x.ts" },
    };
    const r = await runHook(input, port, ["--read-usage"]);
    expect(r.code).toBe(0);
    expect(posts.map((p) => p.event)).toEqual(["Usage", "Usage", "PostToolUse"]);
    const session = createHash("sha256").update("usage-session").digest("hex").slice(0, 12);
    expect(posts.every((p) => p.session === session)).toBe(true);
    expect(posts.find((p) => p.usage?.model === "claude-opus-5-5").usage).toEqual({
      model: "claude-opus-5-5",
      inputTokens: 10,
      outputTokens: 30,
      cacheReadTokens: 100,
      cacheWriteTokens: 50,
    });
    const sent = JSON.stringify(posts);
    for (const secret of ["SECRET", "msg_1", transcript.replace(/\\/g, "\\\\"), "usage-session"]) {
      expect(sent).not.toContain(secret);
    }
    posts = [];
    await runHook(input, port, ["--read-usage"]);
    expect(posts.map((p) => p.event)).toEqual(["PostToolUse"]);
  });

  it("does not read usage on PreToolUse", async () => {
    const port = await fakeVillage();
    const transcript = path.join(dir, "t.jsonl");
    await writeFile(transcript, TRANSCRIPT);
    await runHook({ ...preEdit, transcript_path: transcript }, port, ["--read-usage"]);
    expect(posts.map((p) => p.event)).toEqual(["PreToolUse"]);
  });
});

describe("usage counted by the local proxy", () => {
  it("knows when Claude Code's spend already goes through the local proxy", () => {
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "http://127.0.0.1:4320/anthropic" })).toBe(true);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "http://localhost:4321/anthropic/" })).toBe(true);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "https://api.anthropic.com" })).toBe(false);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "http://10.0.0.2:4320/anthropic" })).toBe(false);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "not a url" })).toBe(false);
    expect(proxyCountsUsage({})).toBe(false);
  });
});
