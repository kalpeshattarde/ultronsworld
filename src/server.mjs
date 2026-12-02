// Agent Village local server. Binds to 127.0.0.1 only with Host checks, JSON intake caps, CSP, and SSE.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACTIVE_WINDOW_MS,
  MEMORY_MESSAGES,
  appendToLog,
  buildFleetState,
  demoMessage,
  filterMessages,
  ID_RE,
  makeMessageId,
  readLog,
  readSquadFacts,
  squadOf,
  threadOf,
  validateMessage,
} from "./board.mjs";
import { DEFAULT_CONFIG, DEFAULT_GATES, loadConfigOrThrow } from "./config.mjs";
import { DEFAULT_SAMPLE_SQUADS, serializeContractModule } from "./contract.mjs";
import { startDemo } from "./demo.mjs";
import { applyEvent, applyRepoScan, createVillage, prune } from "./event-model.mjs";
import { HOOK_EVENTS } from "./hook.mjs";
import { scanRepo } from "./repo-scan.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(HERE, "..", "public");
const MAX_BODY = 8 * 1024;
const MAX_SSE_CLIENTS = 10;
const SSE_MIN_GAP_MS = 250;
const HEARTBEAT_MS = 15_000;
const SCAN_EVERY_MS = 10_000;
const PRUNE_EVERY_MS = 2_000;
const DEMO_MESSAGE_EVERY_MS = 6_000;

const BUILTIN_CATEGORIES = ["git_commit", "git_push", "git_other", "npm_other", "other"];

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'",
  "referrer-policy": "no-referrer",
};

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

const clean = (v, max, re) =>
  typeof v === "string" && v.length > 0 ? v.replace(re, "").slice(0, max) : undefined;

/**
 * Validate a posted hook or agent event and strip all unknown fields.
 * @param {any} body
 * @param {Array<{ id: string }>} [gates]
 * @returns {Record<string, any> | null}
 */
export function validateEvent(body, gates = DEFAULT_GATES) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (body.v !== 1 || !HOOK_EVENTS.includes(body.event)) return null;
  const session = clean(body.session, 12, /[^A-Za-z0-9]/g);
  if (!session) return null;
  /** @type {Record<string, any>} */
  const ev = { v: 1, event: body.event, session };
  const provider = clean(String(body.provider ?? "").toLowerCase(), 32, /[^a-z0-9_-]/g);
  if (provider) ev.provider = provider;
  const name = clean(body.name, 40, /[^A-Za-z0-9 _.-]/g)?.trim();
  if (name) ev.name = name;
  const agentId = clean(body.agentId, 80, /[^A-Za-z0-9_.:-]/g);
  if (agentId) ev.agentId = agentId;
  const agentType = clean(body.agentType, 80, /[^A-Za-z0-9_.-]/g);
  if (agentType) ev.agentType = agentType;
  const tool = clean(body.tool, 40, /[^A-Za-z0-9_.:-]/g);
  if (tool) ev.tool = tool;
  if (typeof body.path === "string" && body.path)
    ev.path = body.path.replace(/[\u0000-\u001f]/g, "").slice(0, 200);
  const allowedCats = new Set([...(gates ?? []).map((g) => g.id), ...BUILTIN_CATEGORIES]);
  const b = body.bash;
  if (b && typeof b === "object" && allowedCats.has(b.category)) {
    ev.bash = { program: clean(b.program, 20, /[^A-Za-z0-9_.-]/g) ?? "", category: b.category };
  }
  return ev;
}

/**
 * Create the local Agent Village HTTP + SSE server.
 * @param {{ port?: number, projectRoot?: string, repoRoot?: string, demo?: boolean, scan?: boolean, config?: any, now?: () => string, demoMessageMs?: number }} [opts]
 */
export function createVillageServer({
  port,
  projectRoot,
  repoRoot,
  demo = false,
  scan = true,
  config: preloadedConfig,
  now = () => new Date().toISOString(),
  demoMessageMs = DEMO_MESSAGE_EVERY_MS,
} = {}) {
  const root = path.resolve(projectRoot ?? repoRoot ?? process.cwd());
  let activeConfig = preloadedConfig ?? {
    ...DEFAULT_CONFIG,
    projectName: path.basename(root) || "Project",
  };
  let requestedPort = port;
  let boundPort = port ?? activeConfig.port ?? 4319;

  /** @type {any[]} */
  let messages = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  let squadFacts = {};
  let state = createVillage({ demo, nowIso: now(), config: activeConfig });

  const activeSquads = () =>
    activeConfig.squads?.length ? activeConfig.squads : demo ? DEFAULT_SAMPLE_SQUADS : [];

  const fleetNow = () =>
    buildFleetState({
      squads: activeSquads(),
      facts: squadFacts,
      seen,
      messages,
      nowMs: Date.parse(now()),
    });
  state = { ...state, fleet: fleetNow() };

  /** @type {Set<http.ServerResponse>} */
  const clients = new Set();
  /** @type {NodeJS.Timeout[]} */
  const timers = [];
  let stopDemo = () => {};
  let lastSent = 0;
  let sendTimer = /** @type {NodeJS.Timeout | null} */ (null);

  const snapshot = () => `event: state\ndata: ${JSON.stringify(state)}\n\n`;
  function flush() {
    lastSent = Date.now();
    sendTimer = null;
    const msg = snapshot();
    for (const c of clients) c.write(msg);
  }
  function broadcast() {
    if (clients.size === 0 || sendTimer) return;
    const wait = Math.max(0, SSE_MIN_GAP_MS - (Date.now() - lastSent));
    sendTimer = setTimeout(flush, wait);
  }
  function setState(next) {
    next = { ...next, fleet: fleetNow() };
    if (JSON.stringify({ ...next, updatedAt: 0 }) === JSON.stringify({ ...state, updatedAt: 0 }))
      return;
    state = next;
    broadcast();
  }
  const noteSeen = (id) => {
    if (typeof id === "string" && squadOf(id, activeSquads())) seen.set(id, Date.parse(now()));
  };
  const noteEvent = (ev) => {
    if (typeof ev.agentType === "string") noteSeen(ev.agentType);
  };
  const ingest = (ev) => {
    const valid = validateEvent(ev, activeConfig.gates);
    if (valid) {
      noteEvent(valid);
      setState(applyEvent(state, valid, now(), activeConfig));
    }
  };
  function remember(msg) {
    messages.push(msg);
    if (messages.length > MEMORY_MESSAGES) messages.splice(0, messages.length - MEMORY_MESSAGES);
  }

  async function refreshFleetFacts() {
    try {
      const squads = activeSquads();
      if (activeConfig.squads?.length) {
        squadFacts = await readSquadFacts(root, {
          squads,
          coverageDir: activeConfig.coverageDir,
        });
      } else if (demo) {
        squadFacts = Object.fromEntries(
          squads.map((s, i) => [
            s.id,
            {
              members: 5 + i,
              coverage: { built: 6 + i, partial: 2, gap: 3, not_needed: 1, total: 12 + i },
            },
          ]),
        );
      } else {
        squadFacts = {};
      }
    } catch {
      /* keep previous facts */
    }
  }

  async function rescan() {
    await refreshFleetFacts();
    try {
      const result = await scanRepo(root, activeConfig);
      setState(applyRepoScan(state, result, now(), activeConfig));
    } catch {
      /* keep previous scan */
    }
  }

  const tick = () => {
    const cutoff = Date.parse(now()) - ACTIVE_WINDOW_MS;
    for (const [id, t] of seen) if (t < cutoff) seen.delete(id);
    setState(prune(state, now()));
  };

  const hostOk = (host) => host === `127.0.0.1:${boundPort}` || host === `localhost:${boundPort}`;

  function send(res, code, body = "", headers = {}) {
    res.writeHead(code, { ...SECURITY_HEADERS, ...headers });
    res.end(body);
  }

  function readJson(req, res, onValue) {
    if (
      !String(req.headers["content-type"] ?? "")
        .toLowerCase()
        .startsWith("application/json")
    )
      return send(res, 415);
    if (Number(req.headers["content-length"] ?? 0) > MAX_BODY)
      return send(res, 413, "", { connection: "close" });
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    let tooBig = false;
    req.on("data", (c) => {
      if (tooBig) return;
      size += c.length;
      if (size > MAX_BODY) {
        tooBig = true;
        send(res, 413, "", { connection: "close" });
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (tooBig) return;
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return send(
          res,
          400,
          JSON.stringify({
            ok: false,
            error: { code: "bad_json", message: "Body is not valid JSON." },
          }),
          JSON_HEADERS,
        );
      }
      onValue(parsed);
    });
  }

  function handleEvents(req, res) {
    if (req.method !== "POST") return send(res, 405, "", { allow: "POST" });
    return readJson(req, res, (parsed) => {
      const ev = validateEvent(parsed, activeConfig.gates);
      if (!ev) return send(res, 400);
      noteEvent(ev);
      setState(applyEvent(state, ev, now(), activeConfig));
      send(res, 204);
    });
  }

  function handleFleetMessages(req, res, url) {
    if (req.method === "POST") {
      return readJson(req, res, async (parsed) => {
        const checked = validateMessage(parsed);
        if (!checked.ok) return send(res, 400, JSON.stringify(checked), JSON_HEADERS);
        const msg = { id: makeMessageId(), at: now(), ...checked.message };
        try {
          await appendToLog(root, msg, activeConfig.messageLog);
        } catch {
          return send(
            res,
            500,
            JSON.stringify({
              ok: false,
              error: { code: "log_failed", message: "Could not write the message log." },
            }),
            JSON_HEADERS,
          );
        }
        remember(msg);
        noteSeen(msg.from);
        setState(state);
        send(res, 201, JSON.stringify(msg), JSON_HEADERS);
      });
    }
    if (req.method !== "GET") return send(res, 405, "", { allow: "GET, POST" });
    const q = url.searchParams;
    const to = q.get("to");
    if (to !== null && !ID_RE.test(to))
      return send(
        res,
        400,
        JSON.stringify({
          ok: false,
          error: { code: "bad_id", message: '"to" is not a valid id.' },
        }),
        JSON_HEADERS,
      );
    const since = q.get("since");
    if (since !== null && Number.isNaN(Date.parse(since)))
      return send(
        res,
        400,
        JSON.stringify({
          ok: false,
          error: { code: "bad_since", message: '"since" is not a time.' },
        }),
        JSON_HEADERS,
      );
    const rawLimit = q.get("limit");
    const limit =
      rawLimit === null ? 50 : Math.min(MEMORY_MESSAGES, Math.max(1, Number(rawLimit) || 50));
    const thread = q.get("thread");
    const list = thread
      ? threadOf(messages, thread)
      : filterMessages(messages, {
          to: to ?? undefined,
          since: since ?? undefined,
          limit,
          members: q.get("members") === "1",
          squads: activeSquads(),
        });
    send(res, 200, JSON.stringify(list), JSON_HEADERS);
  }

  function handleStream(req, res) {
    if (clients.size >= MAX_SSE_CLIENTS) return send(res, 503, "too many viewers");
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    res.write(snapshot());
    clients.add(res);
    req.on("close", () => clients.delete(res));
  }

  async function handleStatic(pathname, res) {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      return send(res, 400);
    }
    if (rel.includes("\0") || rel.includes("\\")) return send(res, 400);
    if (rel === "/contract.mjs") {
      const contractConfig =
        demo && !activeConfig.squads?.length
          ? { ...activeConfig, squads: DEFAULT_SAMPLE_SQUADS }
          : activeConfig;
      return send(res, 200, serializeContractModule(contractConfig), {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-store",
      });
    }
    if (rel === "/") rel = "/index.html";
    if (rel.startsWith("/public/")) rel = rel.slice("/public".length);
    const full = path.resolve(PUBLIC_DIR, "." + rel);
    if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403);
    return serve(full, res);
  }

  async function serve(full, res) {
    const type = TYPES[path.extname(full).toLowerCase()];
    if (!type) return send(res, 404);
    try {
      send(res, 200, await readFile(full), { "content-type": type, "cache-control": "no-store" });
    } catch {
      send(res, 404);
    }
  }

  const server = http.createServer((req, res) => {
    if (!hostOk(req.headers.host)) return send(res, 421);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    if (pathname === "/events") return handleEvents(req, res);
    if (pathname === "/fleet/messages") return handleFleetMessages(req, res, url);
    if (req.method !== "GET") return send(res, 405, "", { allow: "GET" });
    if (pathname === "/state") return send(res, 200, JSON.stringify(state), JSON_HEADERS);
    if (pathname === "/stream") return handleStream(req, res);
    handleStatic(pathname, res).catch(() => send(res, 500));
  });

  return {
    server,
    getState: () => state,
    getMessages: () => messages,
    getConfig: () => activeConfig,
    ingest,
    /** @returns {Promise<number>} bound port */
    async listen() {
      if (!preloadedConfig) {
        activeConfig = await loadConfigOrThrow(root, { port: requestedPort });
        state = createVillage({ demo, nowIso: now(), config: activeConfig });
        state = { ...state, fleet: fleetNow() };
      }
      const listenPort = requestedPort !== undefined ? requestedPort : activeConfig.port;
      messages = await readLog(root, {
        limit: MEMORY_MESSAGES,
        messageLog: activeConfig.messageLog,
      });
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(listenPort, "127.0.0.1", () => {
          boundPort = /** @type {any} */ (server.address()).port;
          timers.push(
            setInterval(() => clients.forEach((c) => c.write(": ping\n\n")), HEARTBEAT_MS),
          );
          timers.push(setInterval(tick, PRUNE_EVERY_MS));
          if (scan) {
            timers.push(setInterval(rescan, SCAN_EVERY_MS));
            rescan();
          } else {
            refreshFleetFacts().then(() => setState(state));
          }
          for (const t of timers) t.unref();
          if (demo) {
            const stopVillage = startDemo(ingest, { config: activeConfig, immediate: true });
            let n = 0;
            let lastQuestion;
            const emitDemoMessage = () => {
              const m = demoMessage(n, now(), lastQuestion, activeSquads());
              if (n % 3 === 0) lastQuestion = m.id;
              n += 1;
              remember(m);
              noteSeen(m.from);
              setState(state);
            };
            emitDemoMessage();
            const demoTimer = setInterval(emitDemoMessage, demoMessageMs);
            demoTimer.unref();
            stopDemo = () => {
              stopVillage();
              clearInterval(demoTimer);
            };
          }
          resolve(boundPort);
        });
      });
    },
    close() {
      stopDemo();
      timers.forEach(clearInterval);
      if (sendTimer) clearTimeout(sendTimer);
      for (const c of clients) c.end();
      clients.clear();
      return new Promise((resolve) => {
        server.close(() => resolve(undefined));
        server.closeAllConnections?.();
      });
    },
  };
}
