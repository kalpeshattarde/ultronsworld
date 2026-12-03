// @ts-nocheck
import { createHash } from "node:crypto";
import http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkUpstream,
  createUsageProxy,
  createUsageTap,
  extractUsage,
  routeRequest,
  usageFromOpenAI,
} from "../src/proxy.mjs";

const ANTHROPIC_JSON = JSON.stringify({
  id: "msg_2",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-4-5-20250929",
  content: [{ type: "text", text: "SECRET COMPLETION" }],
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0 },
});

const sse = (events: Array<[string, any]>) =>
  events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");

const ANTHROPIC_SSE = sse([
  [
    "message_start",
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [],
        usage: {
          input_tokens: 1200,
          cache_read_input_tokens: 30_000,
          cache_creation_input_tokens: 500,
          output_tokens: 1,
        },
      },
    },
  ],
  [
    "content_block_start",
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  ],
  [
    "content_block_delta",
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "SECRET COMPLETION" },
    },
  ],
  [
    "message_delta",
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 42 } },
  ],
  ["message_stop", { type: "message_stop" }],
]);

const OPENAI_CHAT_JSON = JSON.stringify({
  id: "chatcmpl-1",
  object: "chat.completion",
  model: "gpt-4o-2024-08-06",
  choices: [{ index: 0, message: { role: "assistant", content: "SECRET COMPLETION" } }],
  usage: {
    prompt_tokens: 1000,
    completion_tokens: 50,
    total_tokens: 1050,
    prompt_tokens_details: { cached_tokens: 800 },
  },
});

const OPENAI_RESPONSES_SSE = sse([
  [
    "response.created",
    {
      type: "response.created",
      response: { id: "r1", object: "response", model: "gpt-5-codex", usage: null },
    },
  ],
  [
    "response.output_text.delta",
    { type: "response.output_text.delta", delta: "SECRET COMPLETION" },
  ],
  [
    "response.completed",
    {
      type: "response.completed",
      response: {
        id: "r1",
        object: "response",
        model: "gpt-5-codex",
        output: [
          { type: "message", content: [{ type: "output_text", text: "SECRET COMPLETION" }] },
        ],
        usage: {
          input_tokens: 5000,
          input_tokens_details: { cached_tokens: 4000 },
          output_tokens: 300,
          total_tokens: 5300,
        },
      },
    },
  ],
]);

async function writeChunked(res: http.ServerResponse, text: string, size = 7) {
  for (let i = 0; i < text.length; i += size) {
    res.write(text.slice(i, i + size));
    await new Promise((r) => setImmediate(r));
  }
  res.end();
}

let upstream: http.Server;
let upPort: number;
let seen: any[];
let proxy: any;
let proxyPort: number;
let emitted: any[];

function listen(server: http.Server) {
  return new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as any).port)),
  );
}

beforeEach(async () => {
  seen = [];
  emitted = [];
  upstream = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const status = Number(req.headers["x-mock-status"] ?? 200);
      if (status !== 200) {
        res.writeHead(status, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            type: "error",
            error: { type: "invalid_request_error", message: "bad" },
            usage: { input_tokens: 5 },
          }),
        );
      }
      if (req.url === "/v1/messages") {
        if (JSON.parse(body || "{}").stream) {
          res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
          return writeChunked(res, ANTHROPIC_SSE);
        }
        res.writeHead(200, { "content-type": "application/json", "request-id": "req_1" });
        return res.end(ANTHROPIC_JSON);
      }
      if (req.url === "/oa/v1/chat/completions") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(OPENAI_CHAT_JSON);
      }
      if (req.url === "/oa/v1/responses") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        return writeChunked(res, OPENAI_RESPONSES_SSE, 11);
      }
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ data: [] }));
      }
      res.writeHead(404).end();
    });
  });
  upPort = await listen(upstream);
});

afterEach(async () => {
  await proxy?.close();
  proxy = undefined;
  await new Promise((r) => upstream.close(r));
});

async function startProxy(opts: any = {}) {
  proxy = createUsageProxy({
    port: 0,
    upstreams: {
      anthropic: `http://127.0.0.1:${upPort}`,
      openai: `http://127.0.0.1:${upPort}/oa`,
    },
    emit: (e: any) => emitted.push(e),
    ...opts,
  });
  proxyPort = await proxy.listen();
}

function call(
  method: string,
  p: string,
  { headers = {}, body }: { headers?: any; body?: any } = {},
) {
  return new Promise<{ status: number; headers: any; text: string }>((resolve, reject) => {
    const payload =
      body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const r = http.request(
      {
        host: "127.0.0.1",
        port: proxyPort,
        method,
        path: p,
        headers: {
          host: `127.0.0.1:${proxyPort}`,
          ...(payload ? { "content-type": "application/json" } : {}),
          ...headers,
        },
      },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    r.on("error", reject);
    r.end(payload);
  });
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const ask = (extra: any = {}) => ({
  model: "claude-opus-5-5",
  max_tokens: 100,
  messages: [{ role: "user", content: "SECRET PROMPT" }],
  ...extra,
});
const anthropicHeaders = { "x-api-key": "sk-ant-SECRETKEY", "anthropic-version": "2023-06-01" };
const usageEvents = () => emitted.filter((e) => e.usage);

describe("usage parsing", () => {
  it("routes by prefix, path, and header", () => {
    expect(routeRequest("/anthropic/v1/messages")).toEqual({
      provider: "anthropic",
      path: "/v1/messages",
    });
    expect(routeRequest("/openai/v1/responses")).toEqual({
      provider: "openai",
      path: "/v1/responses",
    });
    expect(routeRequest("/v1/messages")).toEqual({ provider: "anthropic", path: "/v1/messages" });
    expect(routeRequest("/v1/messages/count_tokens").provider).toBe("anthropic");
    expect(routeRequest("/v1/chat/completions")).toEqual({
      provider: "openai",
      path: "/v1/chat/completions",
    });
    expect(routeRequest("/v1/models", { "anthropic-version": "2023-06-01" }).provider).toBe(
      "anthropic",
    );
    expect(routeRequest("/favicon.ico")).toBeNull();
    expect(routeRequest("/anthropicx/v1/messages")).toBeNull();
  });

  it("splits OpenAI cached input out of input tokens", () => {
    expect(
      usageFromOpenAI({
        prompt_tokens: 1000,
        completion_tokens: 50,
        prompt_tokens_details: { cached_tokens: 800 },
      }),
    ).toEqual({ inputTokens: 200, outputTokens: 50, cacheReadTokens: 800, cacheWriteTokens: 0 });
    expect(
      usageFromOpenAI({
        input_tokens: 500,
        output_tokens: 20,
        input_tokens_details: { cached_tokens: 100 },
      }),
    ).toEqual({ inputTokens: 400, outputTokens: 20, cacheReadTokens: 100, cacheWriteTokens: 0 });
    expect(usageFromOpenAI(null)).toBeNull();
  });

  it("merges Anthropic message_start and cumulative message_delta counts", () => {
    const acc = extractUsage("anthropic", {
      type: "message_start",
      message: { model: "claude-opus-5-5", usage: { input_tokens: 10, output_tokens: 1 } },
    });
    extractUsage("anthropic", { type: "message_delta", usage: { output_tokens: 99 } }, acc);
    extractUsage("anthropic", { type: "message_delta", usage: { output_tokens: 50 } }, acc);
    expect(acc).toEqual({
      model: "claude-opus-5-5",
      usage: { inputTokens: 10, outputTokens: 99, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
  });

  it("reads SSE split at any byte, with CRLF line endings", () => {
    const tap = createUsageTap("anthropic", "text/event-stream");
    const text = ANTHROPIC_SSE.replace(/\n/g, "\r\n");
    for (const ch of text) tap.write(Buffer.from(ch));
    expect(tap.end()).toEqual({
      model: "claude-opus-5-5",
      usage: {
        inputTokens: 1200,
        outputTokens: 42,
        cacheReadTokens: 30_000,
        cacheWriteTokens: 500,
      },
    });
  });

  it("only taps JSON and event streams", () => {
    expect(createUsageTap("anthropic", "text/html")).toBeNull();
    const tap = createUsageTap("openai", "application/json");
    tap.write(Buffer.from("{not json"));
    expect(tap.end()).toBeNull();
  });

  it("allows https upstreams, and plain http only on this machine", () => {
    expect(checkUpstream("https://api.anthropic.com").hostname).toBe("api.anthropic.com");
    expect(checkUpstream("http://127.0.0.1:9").port).toBe("9");
    expect(() => checkUpstream("http://api.example.com")).toThrow(/https/);
    expect(() => checkUpstream("not a url")).toThrow(/not a URL/);
  });
});

describe("proxying", () => {
  it("passes an Anthropic JSON call through untouched and reports only numbers", async () => {
    await startProxy();
    const r = await call("POST", "/anthropic/v1/messages", {
      body: ask(),
      headers: anthropicHeaders,
    });
    expect(r.status).toBe(200);
    expect(r.text).toBe(ANTHROPIC_JSON);
    expect(r.headers["request-id"]).toBe("req_1");
    expect(seen[0].url).toBe("/v1/messages");
    expect(seen[0].headers["x-api-key"]).toBe("sk-ant-SECRETKEY");
    expect(seen[0].headers["accept-encoding"]).toBe("identity");
    expect(seen[0].headers.host).toBe(`127.0.0.1:${upPort}`);
    expect(JSON.parse(seen[0].body).messages[0].content).toBe("SECRET PROMPT");
    await settle();
    expect(usageEvents()).toEqual([
      {
        v: 1,
        event: "Usage",
        session: "proxy",
        provider: "claude",
        usage: {
          model: "claude-sonnet-4-5-20250929",
          inputTokens: 100,
          outputTokens: 20,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0.0006,
        },
      },
    ]);
    const all = JSON.stringify(emitted);
    for (const secret of ["SECRET", "sk-ant", "x-api-key", "anthropic-version"]) {
      expect(all).not.toContain(secret);
    }
    expect(proxy.getStats().totals).toMatchObject({ calls: 1, costUsd: 0.0006 });
  });

  it("streams Anthropic SSE byte-for-byte and counts the final usage", async () => {
    await startProxy();
    const r = await call("POST", "/anthropic/v1/messages", {
      body: ask({ stream: true }),
      headers: anthropicHeaders,
    });
    expect(r.headers["content-type"]).toContain("text/event-stream");
    expect(r.text).toBe(ANTHROPIC_SSE);
    await settle();
    expect(usageEvents()[0].usage).toEqual({
      model: "claude-opus-5-5",
      inputTokens: 1200,
      outputTokens: 42,
      cacheReadTokens: 30_000,
      cacheWriteTokens: 500,
      costUsd: 0.01414,
    });
    expect(JSON.stringify(emitted)).not.toContain("SECRET");
  });

  it("handles OpenAI Chat Completions and Responses streams under a base path", async () => {
    await startProxy();
    const auth = { authorization: "Bearer sk-SECRETKEY" };
    const chat = await call("POST", "/openai/v1/chat/completions", {
      body: { model: "gpt-4o", messages: [{ role: "user", content: "SECRET PROMPT" }] },
      headers: auth,
    });
    expect(chat.text).toBe(OPENAI_CHAT_JSON);
    expect(seen[0].url).toBe("/oa/v1/chat/completions");
    expect(seen[0].headers.authorization).toBe("Bearer sk-SECRETKEY");
    const stream = await call("POST", "/openai/v1/responses", {
      body: { model: "gpt-5-codex", input: "SECRET PROMPT", stream: true },
      headers: auth,
    });
    expect(stream.text).toBe(OPENAI_RESPONSES_SSE);
    await settle();
    expect(usageEvents().map((e) => [e.provider, e.usage])).toEqual([
      [
        "openai",
        {
          model: "gpt-4o-2024-08-06",
          inputTokens: 200,
          outputTokens: 50,
          cacheReadTokens: 800,
          cacheWriteTokens: 0,
          costUsd: 0.002,
        },
      ],
      [
        "openai",
        {
          model: "gpt-5-codex",
          inputTokens: 1000,
          outputTokens: 300,
          cacheReadTokens: 4000,
          cacheWriteTokens: 0,
          costUsd: 0.00475,
        },
      ],
    ]);
    expect(JSON.stringify(emitted)).not.toMatch(/SECRET|Bearer|sk-/);
  });

  it("labels sessions from x-avw-session or Claude Code's session header", async () => {
    await startProxy();
    await call("POST", "/v1/messages", { body: ask(), headers: { "x-avw-session": "run-42!" } });
    await call("POST", "/v1/messages", {
      body: ask(),
      headers: { "x-claude-code-session-id": "abc-123" },
    });
    await settle();
    const hashed = createHash("sha256").update("abc-123").digest("hex").slice(0, 12);
    expect(usageEvents().map((e) => e.session)).toEqual(["run42", hashed]);
    expect(seen[0].headers["x-avw-session"]).toBeUndefined();
  });

  it("does not count failed upstream calls", async () => {
    await startProxy();
    const r = await call("POST", "/v1/messages", {
      body: ask(),
      headers: { "x-mock-status": "400" },
    });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text).error.type).toBe("invalid_request_error");
    await settle();
    expect(emitted).toEqual([]);
  });

  it("answers 502 when the API cannot be reached", async () => {
    const closed = http.createServer();
    const deadPort = await listen(closed);
    await new Promise((r) => closed.close(r));
    proxy = createUsageProxy({ port: 0, upstreams: { anthropic: `http://127.0.0.1:${deadPort}` } });
    proxyPort = await proxy.listen();
    const r = await call("POST", "/v1/messages", { body: ask() });
    expect(r.status).toBe(502);
    expect(JSON.parse(r.text).error.message).toMatch(/could not reach/);
  });
});

describe("limits", () => {
  it("stops a session at its budget with an Anthropic-style 429 and alerts the village", async () => {
    await startProxy({ budgetUsd: 0.0005 });
    expect((await call("POST", "/v1/messages", { body: ask() })).status).toBe(200);
    const r = await call("POST", "/v1/messages", { body: ask() });
    expect(r.status).toBe(429);
    expect(r.headers["x-should-retry"]).toBe("false");
    const body = JSON.parse(r.text);
    expect(body.type).toBe("error");
    expect(body.error.type).toBe("rate_limit_error");
    expect(body.error.message).toMatch(/session budget \$0\.00 reached/);
    expect(seen).toHaveLength(1);
    await settle();
    expect(emitted).toContainEqual({
      v: 1,
      event: "Usage",
      session: "proxy",
      provider: "claude",
      alert: "budget",
    });
    // Reads that cost nothing still pass.
    expect((await call("GET", "/anthropic/v1/models")).status).toBe(200);
    // Other sessions have their own budget.
    expect(
      (await call("POST", "/v1/messages", { body: ask(), headers: { "x-avw-session": "other1" } }))
        .status,
    ).toBe(200);
  });

  it("stops everything at the daily budget with an OpenAI-style 429", async () => {
    await startProxy({ dailyBudgetUsd: 0.001 });
    const chat = { model: "gpt-4o", messages: [] };
    expect((await call("POST", "/openai/v1/chat/completions", { body: chat })).status).toBe(200);
    const r = await call("POST", "/openai/v1/chat/completions", {
      body: chat,
      headers: { "x-avw-session": "fresh1" },
    });
    expect(r.status).toBe(429);
    const body = JSON.parse(r.text);
    expect(body.error).toMatchObject({ type: "insufficient_quota", code: "avw_budget" });
    expect(body.error.message).toMatch(/daily budget/);
  });

  it("kills a runaway burst over the calls-per-minute limit", async () => {
    let clock = 1_000_000;
    await startProxy({ maxCallsPerMin: 2, now: () => clock });
    expect((await call("POST", "/v1/messages", { body: ask() })).status).toBe(200);
    expect((await call("POST", "/v1/messages", { body: ask() })).status).toBe(200);
    const r = await call("POST", "/v1/messages", { body: ask() });
    expect(r.status).toBe(429);
    expect(JSON.parse(r.text).error.message).toMatch(/runaway/);
    await settle();
    expect(emitted.filter((e) => e.alert)).toEqual([
      { v: 1, event: "Usage", session: "proxy", provider: "claude", alert: "loop" },
    ]);
    // Alerts are throttled: a second refusal right away does not alert again.
    await call("POST", "/v1/messages", { body: ask() });
    await settle();
    expect(emitted.filter((e) => e.alert)).toHaveLength(1);
    clock += 61_000;
    expect((await call("POST", "/v1/messages", { body: ask() })).status).toBe(200);
  });

  it("refuses calls for a session paused in the village", async () => {
    await startProxy({
      holdCheck: async (s: string) =>
        s === "held1" ? { kind: "paused", reason: "Paused from Agent Village" } : null,
    });
    const r = await call("POST", "/v1/messages", {
      body: ask(),
      headers: { "x-avw-session": "held1" },
    });
    expect(r.status).toBe(429);
    expect(JSON.parse(r.text).error.message).toMatch(/Paused from Agent Village/);
    expect(seen).toHaveLength(0);
    expect((await call("POST", "/v1/messages", { body: ask() })).status).toBe(200);
  });

  it("only answers this machine", async () => {
    await startProxy();
    expect(
      (await call("POST", "/v1/messages", { body: ask(), headers: { host: "evil.example" } }))
        .status,
    ).toBe(421);
    expect(
      (
        await call("POST", "/v1/messages", {
          body: ask(),
          headers: { origin: "https://evil.example" },
        })
      ).status,
    ).toBe(403);
    expect((await call("GET", "/nothing")).status).toBe(404);
    expect(seen).toHaveLength(0);
  });
});
