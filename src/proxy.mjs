// Opt-in local usage proxy for model APIs (`avw proxy`). Binds 127.0.0.1 only.
// Requests and responses stream through unchanged. The proxy reads only the numeric `usage` fields and
// the `model` name of successful responses, reports them to the village as sanitised Usage events, and
// stops runaway spend with per-session / per-day budget caps and a calls-per-minute kill switch
// (HTTP 429). Prompts, completions, headers and API keys are never stored, logged, or sent to the village.
import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { StringDecoder } from "node:string_decoder";
import { estimateCostUsd, MODEL_PRICING } from "./pricing.mjs";

export const DEFAULT_PROXY_PORT = 4320;
export const DEFAULT_UPSTREAMS = Object.freeze({
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com",
});
const MAX_JSON_TAP = 16 * 1024 * 1024;
const MAX_SSE_EVENT = 8 * 1024 * 1024;
const ALERT_EVERY_MS = 10_000;
const RATE_WINDOW_MS = 60_000;
const MAX_SESSIONS = 500;
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const LOCAL_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/;

const n = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const roundUsd = (v) => Math.round(v * 1e8) / 1e8;
const usd = (v) => `$${(Number(v) || 0).toFixed(2)}`;

/**
 * Which API a request is for, and the path to call upstream.
 * `/anthropic/...` and `/openai/...` are explicit; bare `/v1/messages` (or an `anthropic-version`
 * header) means Anthropic, and any other `/v1/...` means OpenAI.
 * @param {string} pathname
 * @param {Record<string, unknown>} [headers]
 * @returns {null | { provider: "anthropic" | "openai", path: string }}
 */
export function routeRequest(pathname, headers = {}) {
  const p = String(pathname ?? "");
  for (const provider of /** @type {const} */ (["anthropic", "openai"])) {
    const prefix = `/${provider}`;
    if (p === prefix || p.startsWith(`${prefix}/`)) {
      return { provider, path: p.slice(prefix.length) || "/" };
    }
  }
  if (p === "/v1/messages" || p.startsWith("/v1/messages/") || headers?.["anthropic-version"]) {
    return { provider: "anthropic", path: p };
  }
  if (p.startsWith("/v1/")) return { provider: "openai", path: p };
  return null;
}

/** Anthropic `usage` object to village usage numbers. */
export function usageFromAnthropic(u) {
  if (!u || typeof u !== "object") return null;
  return {
    inputTokens: n(u.input_tokens),
    outputTokens: n(u.output_tokens),
    cacheReadTokens: n(u.cache_read_input_tokens),
    cacheWriteTokens: n(u.cache_creation_input_tokens),
  };
}

/** OpenAI Chat Completions or Responses `usage` to village usage numbers (cached input split out). */
export function usageFromOpenAI(u) {
  if (!u || typeof u !== "object") return null;
  const input = n(u.prompt_tokens ?? u.input_tokens);
  const cached = Math.min(
    input,
    n(u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens),
  );
  return {
    inputTokens: input - cached,
    outputTokens: n(u.completion_tokens ?? u.output_tokens),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

const ANTHROPIC_FIELDS = [
  ["input_tokens", "inputTokens"],
  ["output_tokens", "outputTokens"],
  ["cache_read_input_tokens", "cacheReadTokens"],
  ["cache_creation_input_tokens", "cacheWriteTokens"],
];

/**
 * Fold one parsed response object or stream event into `acc` ({ model, usage }). Reads `model` and
 * `usage` only. Anthropic `message_delta` counts are cumulative, so the larger value wins.
 * @param {"anthropic" | "openai"} provider
 * @param {any} obj
 * @param {{ model: string | null, usage: null | Record<string, number> }} [acc]
 */
export function extractUsage(provider, obj, acc = { model: null, usage: null }) {
  if (!obj || typeof obj !== "object") return acc;
  const setModel = (m) => {
    if (typeof m === "string" && m) acc.model = m.slice(0, 64);
  };
  if (provider === "anthropic") {
    if (obj.type === "message_start" && obj.message && typeof obj.message === "object") {
      setModel(obj.message.model);
      const u = usageFromAnthropic(obj.message.usage);
      if (u) acc.usage = u;
    } else if (obj.type === "message_delta" && obj.usage && typeof obj.usage === "object") {
      const merged = acc.usage
        ? { ...acc.usage }
        : { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      for (const [from, to] of ANTHROPIC_FIELDS) {
        if (typeof obj.usage[from] === "number")
          merged[to] = Math.max(merged[to], n(obj.usage[from]));
      }
      acc.usage = merged;
    } else if (obj.type === "message") {
      setModel(obj.model);
      const u = usageFromAnthropic(obj.usage);
      if (u) acc.usage = u;
    }
    return acc;
  }
  if (typeof obj.type === "string" && obj.type.startsWith("response.") && obj.response) {
    setModel(obj.response.model);
    const u = usageFromOpenAI(obj.response.usage);
    if (u) acc.usage = u;
    return acc;
  }
  setModel(obj.model);
  const u = usageFromOpenAI(obj.usage);
  if (u) acc.usage = u;
  return acc;
}

/**
 * Watch a response body for usage without changing it. Handles JSON bodies and SSE streams.
 * Stream events are parsed only until the model is known, and after that only if they mention
 * `"usage"`; text deltas are skipped unparsed.
 * @param {"anthropic" | "openai"} provider
 * @param {string} [contentType]
 * @returns {null | { write(chunk: Buffer): void, end(): null | { model: string | null, usage: null | Record<string, number> } }}
 */
export function createUsageTap(provider, contentType = "") {
  const ct = String(contentType ?? "").toLowerCase();
  const acc = { model: null, usage: null };
  const result = () => (acc.usage || acc.model ? { model: acc.model, usage: acc.usage } : null);
  const consider = (data) => {
    if (!data || data === "[DONE]") return;
    if (acc.model && !data.includes('"usage"')) return;
    try {
      extractUsage(provider, JSON.parse(data), acc);
    } catch {
      /* not JSON: ignore */
    }
  };

  if (ct.includes("text/event-stream")) {
    const decoder = new StringDecoder("utf8");
    let partial = "";
    let dataParts = [];
    let dataSize = 0;
    let oversized = false;
    const dispatch = () => {
      if (!oversized && dataParts.length) consider(dataParts.join("\n"));
      dataParts = [];
      dataSize = 0;
      oversized = false;
    };
    const onLine = (raw) => {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (line === "") return dispatch();
      if (!line.startsWith("data:")) return;
      const value = line.slice(line.startsWith("data: ") ? 6 : 5);
      dataSize += value.length;
      if (dataSize > MAX_SSE_EVENT) {
        oversized = true;
        dataParts = [];
        return;
      }
      if (!oversized) dataParts.push(value);
    };
    return {
      write(chunk) {
        const text = decoder.write(chunk);
        if (!text.includes("\n")) {
          partial += text;
          if (partial.length > MAX_SSE_EVENT) {
            partial = "";
            oversized = true;
          }
          return;
        }
        const lines = (partial + text).split("\n");
        partial = lines.pop() ?? "";
        for (const l of lines) onLine(l);
      },
      end() {
        const rest = partial + decoder.end();
        if (rest) onLine(rest);
        dispatch();
        return result();
      },
    };
  }

  if (ct.includes("json")) {
    /** @type {Buffer[]} */
    const parts = [];
    let size = 0;
    let over = false;
    return {
      write(chunk) {
        if (over) return;
        size += chunk.length;
        if (size > MAX_JSON_TAP) {
          over = true;
          parts.length = 0;
          return;
        }
        parts.push(chunk);
      },
      end() {
        if (over) return null;
        consider(Buffer.concat(parts).toString("utf8"));
        return result();
      },
    };
  }
  return null;
}

/**
 * Check an upstream base URL: https, or plain http only for this machine (tests, local gateways).
 * @param {string} raw
 */
export function checkUpstream(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new Error(`Upstream "${String(raw).slice(0, 80)}" is not a URL.`);
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error(
      `Upstream ${url.origin} must use https (plain http is allowed only for localhost).`,
    );
  }
  return url;
}

function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * Create the usage proxy. `emit(event)` receives sanitised Usage events (numbers, model, session id
 * only). `holdCheck(session)` may return the village's hold ({ kind, reason }) for a session; paused
 * or over-budget sessions get 429 too.
 * @param {{
 *   port?: number,
 *   budgetUsd?: number | null,
 *   dailyBudgetUsd?: number | null,
 *   maxCallsPerMin?: number,
 *   upstreams?: { anthropic?: string, openai?: string },
 *   pricing?: Record<string, any>,
 *   defaultSession?: string,
 *   emit?: (event: Record<string, any>) => unknown,
 *   holdCheck?: (session: string) => Promise<null | { kind?: string, reason?: string }>,
 *   now?: () => number,
 * }} [opts]
 */
export function createUsageProxy({
  port = DEFAULT_PROXY_PORT,
  budgetUsd = null,
  dailyBudgetUsd = null,
  maxCallsPerMin = 0,
  upstreams = DEFAULT_UPSTREAMS,
  pricing = MODEL_PRICING,
  defaultSession = "proxy",
  emit = () => {},
  holdCheck = async () => null,
  now = () => Date.now(),
} = {}) {
  const targets = {
    anthropic: checkUpstream(upstreams?.anthropic ?? DEFAULT_UPSTREAMS.anthropic),
    openai: checkUpstream(upstreams?.openai ?? DEFAULT_UPSTREAMS.openai),
  };
  const fallbackSession =
    String(defaultSession)
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 12) || "proxy";
  /** @type {Map<string, { costUsd: number, tokens: number, calls: number, recent: number[] }>} */
  const sessions = new Map();
  const day = { key: "", costUsd: 0 };
  const totals = { costUsd: 0, tokens: 0, calls: 0, unpriced: 0, blocked: 0 };
  /** @type {Map<string, number>} */
  const lastAlert = new Map();
  let boundPort = port;

  const sessionRec = (id) => {
    let rec = sessions.get(id);
    if (!rec) {
      rec = { costUsd: 0, tokens: 0, calls: 0, recent: [] };
      sessions.set(id, rec);
      if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    }
    return rec;
  };
  const rollDay = (ms) => {
    const key = localDay(ms);
    if (day.key !== key) {
      day.key = key;
      day.costUsd = 0;
    }
  };
  const safeEmit = (event) => {
    Promise.resolve()
      .then(() => emit(event))
      .catch(() => {});
  };
  const villageProvider = (provider) => (provider === "anthropic" ? "claude" : "openai");

  function sessionFor(headers) {
    const tagged = headers["x-avw-session"];
    if (typeof tagged === "string") {
      const s = tagged.replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
      if (s) return s;
    }
    const cc = headers["x-claude-code-session-id"];
    if (typeof cc === "string" && cc) {
      // Same hash the hook uses, so proxy spend lands on the hook's robot for that session.
      return createHash("sha256").update(cc).digest("hex").slice(0, 12);
    }
    return fallbackSession;
  }

  async function limitFor(session, nowMs) {
    const s = sessionRec(session);
    if (typeof budgetUsd === "number" && s.costUsd >= budgetUsd) {
      return {
        kind: "budget",
        message: `session budget ${usd(budgetUsd)} reached (${usd(s.costUsd)} spent)`,
      };
    }
    rollDay(nowMs);
    if (typeof dailyBudgetUsd === "number" && day.costUsd >= dailyBudgetUsd) {
      return {
        kind: "budget",
        message: `daily budget ${usd(dailyBudgetUsd)} reached (${usd(day.costUsd)} spent today)`,
      };
    }
    if (maxCallsPerMin > 0) {
      s.recent = s.recent.filter((t) => nowMs - t < RATE_WINDOW_MS);
      if (s.recent.length >= maxCallsPerMin) {
        return {
          kind: "loop",
          message: `${s.recent.length} calls in the last minute hit the ${maxCallsPerMin} per minute runaway limit`,
        };
      }
    }
    let hold = null;
    try {
      hold = await holdCheck(session);
    } catch {
      hold = null;
    }
    if (hold && (hold.kind === "paused" || hold.kind === "budget")) {
      return {
        kind: hold.kind,
        message: String(hold.reason ?? "held in Agent Village").slice(0, 160),
      };
    }
    return null;
  }

  function alertVillage(session, provider, kind) {
    if (kind !== "budget" && kind !== "loop") return;
    const key = `${session}|${kind}`;
    const t = now();
    if (t - (lastAlert.get(key) ?? -Infinity) < ALERT_EVERY_MS) return;
    lastAlert.set(key, t);
    if (lastAlert.size > MAX_SESSIONS) lastAlert.delete(lastAlert.keys().next().value);
    safeEmit({ v: 1, event: "Usage", session, provider: villageProvider(provider), alert: kind });
  }

  function reject(res, provider, limit) {
    const next =
      limit.kind === "budget"
        ? "Raise the cap (avw proxy --budget / --daily-budget, or the budget control in Agent Village) to continue."
        : limit.kind === "paused"
          ? "Resume the session in Agent Village to continue."
          : "Check the agent for a retry loop, then try again in a minute.";
    const message = `Agent Village proxy stopped this request: ${limit.message}. ${next}`;
    const body =
      provider === "anthropic"
        ? { type: "error", error: { type: "rate_limit_error", message } }
        : {
            error: {
              message,
              type: limit.kind === "budget" ? "insufficient_quota" : "rate_limit_exceeded",
              code: `avw_${limit.kind}`,
              param: null,
            },
          };
    res.writeHead(429, {
      "content-type": "application/json",
      "cache-control": "no-store",
      // Stop SDK auto-retries: retrying cannot succeed until the user acts.
      "x-should-retry": "false",
    });
    res.end(JSON.stringify(body));
  }

  function plainError(res, code, provider, message) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const body =
      provider === "anthropic"
        ? { type: "error", error: { type: "api_error", message } }
        : { error: { message, type: "proxy_error", code: null, param: null } };
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  }

  function record(session, provider, tapped) {
    if (!tapped?.usage) return;
    const model = tapped.model ?? "unknown";
    const u = tapped.usage;
    const cost = estimateCostUsd(model, u, pricing);
    const tokens = u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens;
    const s = sessionRec(session);
    s.tokens += tokens;
    s.calls += 1;
    totals.tokens += tokens;
    totals.calls += 1;
    if (cost === null) totals.unpriced += 1;
    else {
      s.costUsd = roundUsd(s.costUsd + cost);
      rollDay(now());
      day.costUsd = roundUsd(day.costUsd + cost);
      totals.costUsd = roundUsd(totals.costUsd + cost);
    }
    safeEmit({
      v: 1,
      event: "Usage",
      session,
      provider: villageProvider(provider),
      usage: {
        model,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        cacheReadTokens: u.cacheReadTokens,
        cacheWriteTokens: u.cacheWriteTokens,
        ...(cost === null ? {} : { costUsd: cost }),
      },
    });
  }

  function forward(req, res, route, session) {
    const target = targets[route.provider];
    const basePath = target.pathname.replace(/\/+$/, "");
    const search = new URL(req.url ?? "/", "http://127.0.0.1").search;
    /** @type {Record<string, any>} */
    const headers = {};
    const connectionTokens = String(req.headers.connection ?? "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim());
    for (const [key, value] of Object.entries(req.headers)) {
      const k = key.toLowerCase();
      if (HOP_BY_HOP.has(k) || connectionTokens.includes(k)) continue;
      if (k === "host" || k === "x-avw-session" || k === "accept-encoding") continue;
      headers[k] = value;
    }
    // Uncompressed responses, so usage can be read without decoding (bodies are still passed as-is).
    headers["accept-encoding"] = "identity";
    const lib = target.protocol === "https:" ? https : http;
    const upstream = lib.request(
      {
        protocol: target.protocol,
        hostname: target.hostname.replace(/^\[|\]$/g, ""),
        port: target.port || undefined,
        method: req.method,
        path: `${basePath}${route.path}${search}`,
        headers,
      },
      (up) => {
        /** @type {Record<string, any>} */
        const outHeaders = {};
        for (const [key, value] of Object.entries(up.headers)) {
          if (!HOP_BY_HOP.has(key.toLowerCase())) outHeaders[key] = value;
        }
        res.writeHead(up.statusCode ?? 502, outHeaders);
        const status = up.statusCode ?? 0;
        const encoding = String(up.headers["content-encoding"] ?? "identity").toLowerCase();
        const tap =
          status >= 200 && status < 300 && encoding === "identity"
            ? createUsageTap(route.provider, String(up.headers["content-type"] ?? ""))
            : null;
        if (tap) {
          up.on("data", (chunk) => {
            try {
              tap.write(chunk);
            } catch {
              /* never let usage parsing break the response */
            }
          });
          up.on("end", () => {
            try {
              record(session, route.provider, tap.end());
            } catch {
              /* ignore */
            }
          });
        }
        up.on("error", () => res.destroy());
        up.pipe(res);
      },
    );
    upstream.on("error", () =>
      plainError(res, 502, route.provider, "Agent Village proxy could not reach the API."),
    );
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host;
      if (host !== `127.0.0.1:${boundPort}` && host !== `localhost:${boundPort}`) {
        res.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
        return res.end("Misdirected request");
      }
      const origin = req.headers.origin;
      if (origin !== undefined && !LOCAL_ORIGIN_RE.test(String(origin))) {
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        return res.end("Forbidden");
      }
      const route = routeRequest(new URL(req.url ?? "/", "http://127.0.0.1").pathname, req.headers);
      if (!route) {
        res.writeHead(404, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(
          JSON.stringify({
            error: {
              message:
                "Use http://127.0.0.1:<port>/anthropic as ANTHROPIC_BASE_URL or http://127.0.0.1:<port>/openai/v1 as OPENAI_BASE_URL.",
            },
          }),
        );
      }
      const session = sessionFor(req.headers);
      if (req.method === "POST") {
        const nowMs = now();
        const limit = await limitFor(session, nowMs);
        if (limit) {
          totals.blocked += 1;
          alertVillage(session, route.provider, limit.kind);
          req.resume();
          return reject(res, route.provider, limit);
        }
        sessionRec(session).recent.push(nowMs);
      }
      forward(req, res, route, session);
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        res.end("Proxy error");
      } else res.destroy();
    }
  });

  return {
    server,
    /** Spend seen so far: per session, today, and in total (numbers only). */
    getStats() {
      return {
        sessions: Object.fromEntries(
          [...sessions].map(([id, s]) => [
            id,
            { costUsd: s.costUsd, tokens: s.tokens, calls: s.calls },
          ]),
        ),
        day: { ...day },
        totals: { ...totals },
      };
    },
    /** @returns {Promise<number>} bound port */
    listen() {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.off("error", reject);
          boundPort = /** @type {any} */ (server.address()).port;
          resolve(boundPort);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => resolve(undefined));
        server.closeAllConnections?.();
      });
    },
  };
}

/**
 * Talk to the local village: post Usage events and read a session's hold (paused / budget).
 * Every call is best-effort with a short timeout, so a stopped village never slows API traffic.
 * @param {{ port: number, project?: string, timeoutMs?: number, cacheMs?: number }} opts
 */
export function createVillageClient({ port, project, timeoutMs = 600, cacheMs = 1000 }) {
  const base = `http://127.0.0.1:${port}`;
  /** @type {Map<string, { at: number, value: any }>} */
  const cache = new Map();
  return {
    async emit(event) {
      try {
        const r = await fetch(`${base}/events`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(project ? { ...event, project } : event),
          signal: AbortSignal.timeout(timeoutMs),
        });
        await r.arrayBuffer().catch(() => {});
        return r.ok;
      } catch {
        return false;
      }
    },
    async holdCheck(session) {
      const t = Date.now();
      const hit = cache.get(session);
      if (hit && t - hit.at < cacheMs) return hit.value;
      let value = null;
      try {
        const r = await fetch(`${base}/control/session?session=${encodeURIComponent(session)}`, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        const body = await r.json().catch(() => null);
        value = r.ok && body?.hold ? body.hold : null;
      } catch {
        value = null;
      }
      cache.set(session, { at: t, value });
      if (cache.size > MAX_SESSIONS) cache.delete(cache.keys().next().value);
      return value;
    },
  };
}
