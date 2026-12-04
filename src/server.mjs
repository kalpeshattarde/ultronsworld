// Agent Village local server. Binds to 127.0.0.1 only with Host checks, JSON intake caps, CSP, and SSE.
// Supports both single-project villages and combined multi-project neighbour villages.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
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
import {
  CALL_ID_RE,
  DEFAULT_SAMPLE_SQUADS,
  EXTRA_EVENTS,
  PROXY_ALERTS,
  SESSION_RE,
  sanitizeControl,
  sanitizeControlCommand,
  sanitizeOwner,
  sanitizeUsage,
  serializeContractModule,
} from "./contract.mjs";
import { startDemo } from "./demo.mjs";
import {
  applyControl,
  applyEvent,
  applyRepoScan,
  createVillage,
  gateDecision,
  noteVisit,
  pendingCall,
  prune,
  publicState,
  sessionOf,
  villagerIdFor,
  visitFor,
} from "./event-model.mjs";
import { HOOK_EVENTS } from "./hook.mjs";
import {
  projectKey,
  registerInstance,
  slugifyProjectId,
  unregisterInstance,
} from "./instances.mjs";
import { applyProfile, configWithFeatures, profileProject } from "./project-profile.mjs";
import { scanRepo } from "./repo-scan.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(HERE, "..", "public");
const VENDOR_PREFIX = "/vendor/three/";
const VENDOR_ALLOWED = ["build/", "examples/jsm/"];
const VENDOR_SPECIFIER = "/vendor/three/build/three.module.js";
let threeRootCache;

/**
 * Locate the installed `three` package root (works for local clones, global installs, and npx).
 * @returns {string | null}
 */
export function resolveThreeRoot() {
  if (threeRootCache !== undefined) return threeRootCache;
  try {
    const entry = fileURLToPath(import.meta.resolve("three"));
    threeRootCache = path.resolve(path.dirname(entry), "..");
  } catch {
    threeRootCache = null;
  }
  return threeRootCache;
}

/**
 * Rewrite bare `from "three"` imports in three.js addon modules to the local vendor URL so the
 * browser loads them without an inline import map (which our strict CSP would block).
 * @param {string} source
 */
export function rewriteThreeImports(source) {
  return source.replace(
    /(\bfrom\s*|\bimport\s*)(["'])three\2/g,
    (_m, kw, q) => `${kw}${q}${VENDOR_SPECIFIER}${q}`,
  );
}
const MAX_BODY = 8 * 1024;
const MAX_SSE_CLIENTS = 10;
const SSE_MIN_GAP_MS = 250;
const HEARTBEAT_MS = 15_000;
const SCAN_EVERY_MS = 10_000;
const PRUNE_EVERY_MS = 2_000;
const DEMO_MESSAGE_EVERY_MS = 6_000;
const PROFILE_EVERY_MS = 30_000;
/** How long an Approve / Block answer stays available to the guarded hook polling for it. */
const DECISION_TTL_MS = 30 * 60_000;
const MAX_DECISIONS = 500;

const BUILTIN_CATEGORIES = ["git_commit", "git_push", "git_other", "npm_other", "other"];

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".glb": "model/gltf-binary",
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
 * A file in a neighbour village (`{ project, path }`): that village's key, and a path inside its
 * root (no absolute paths, no `..`).
 */
function sanitizeTarget(t) {
  if (!t || typeof t !== "object" || Array.isArray(t)) return null;
  const project = clean(t.project, 80, /[^A-Za-z0-9_.:-]/g);
  if (!project) return null;
  /** @type {{ project: string, path?: string }} */
  const out = { project };
  if (typeof t.path === "string" && t.path && t.path !== "(outside repo)") {
    const p = t.path
      .replace(/[\u0000-\u001f]/g, "")
      .replace(/\\/g, "/")
      .slice(0, 200);
    if (p && !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.split("/").includes(".."))
      out.path = p;
  }
  return out;
}

/**
 * Validate a posted hook or agent event and strip all unknown fields.
 * Optional `owner`, `usage` (numbers only), `control` (guarded hooks) and `alert` (usage proxy) are
 * checked against the contract; a malformed `usage` or `alert` rejects the whole event.
 * @param {any} body
 * @param {Array<{ id: string }>} [gates]
 * @returns {Record<string, any> | null}
 */
export function validateEvent(body, gates = DEFAULT_GATES) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (body.v !== 1) return null;
  if (!HOOK_EVENTS.includes(body.event) && !EXTRA_EVENTS.includes(body.event)) return null;
  const session = clean(body.session, 12, /[^A-Za-z0-9]/g);
  if (!session) return null;
  /** @type {Record<string, any>} */
  const ev = { v: 1, event: body.event, session };
  const project = clean(body.project, 80, /[^A-Za-z0-9_.:-]/g);
  if (project) ev.project = project;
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
  const target = sanitizeTarget(body.target);
  if (target) ev.target = target;
  const allowedCats = new Set([...(gates ?? []).map((g) => g.id), ...BUILTIN_CATEGORIES]);
  const b = body.bash;
  if (b && typeof b === "object" && allowedCats.has(b.category)) {
    ev.bash = { program: clean(b.program, 20, /[^A-Za-z0-9_.-]/g) ?? "", category: b.category };
  }
  if (body.owner !== undefined && body.owner !== null) {
    const owner = sanitizeOwner(body.owner);
    if (owner) ev.owner = owner;
  }
  if (body.usage !== undefined && body.usage !== null) {
    const usage = sanitizeUsage(body.usage);
    if (!usage) return null;
    ev.usage = usage;
  }
  if (body.control !== undefined && body.control !== null) {
    const control = sanitizeControl(body.control);
    if (control) ev.control = control;
  }
  if (body.alert !== undefined && body.alert !== null) {
    if (!PROXY_ALERTS.includes(body.alert)) return null;
    ev.alert = body.alert;
  }
  if (ev.event === "Usage" && !ev.usage && !ev.alert) return null;
  return ev;
}

function uniqueVillageId(preferredId, usedIds) {
  const base = slugifyProjectId(preferredId, "project");
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }
  let n = 2;
  while (usedIds.has(`${base}-${n}`)) n += 1;
  const chosen = `${base}-${n}`;
  usedIds.add(chosen);
  return chosen;
}

/**
 * Create the local Agent Village HTTP + SSE server.
 * Accepts a single `projectRoot` or multiple `projects` for combined neighbour villages.
 */
export function createVillageServer({
  port,
  projectRoot,
  repoRoot,
  projects,
  demo = false,
  scan = true,
  config: preloadedConfig,
  now = () => new Date().toISOString(),
  demoMessageMs = DEMO_MESSAGE_EVERY_MS,
  register = false,
} = {}) {
  const primaryRoot = path.resolve(
    projectRoot ??
      repoRoot ??
      (Array.isArray(projects) && projects[0]
        ? typeof projects[0] === "string"
          ? projects[0]
          : projects[0].root
        : process.cwd()),
  );
  let activeConfig = preloadedConfig ?? {
    ...DEFAULT_CONFIG,
    projectName: path.basename(primaryRoot) || "Project",
  };
  let requestedPort = port;
  let boundPort = port ?? activeConfig.port ?? 4319;

  const activeSquadsFor = (cfg) =>
    cfg.squads?.length ? cfg.squads : demo ? DEFAULT_SAMPLE_SQUADS : [];

  function makeEntry({ id, name, root, config }) {
    const key = projectKey(root);
    const seen = new Map();
    const messages = [];
    const squadFacts = {};
    const squads = activeSquadsFor(config);
    const baseState = createVillage({ demo, nowIso: now(), config });
    const fleet = buildFleetState({
      squads,
      facts: squadFacts,
      seen,
      messages,
      nowMs: Date.parse(now()),
    });
    return {
      id,
      key,
      name: name || config.projectName || path.basename(root) || "Project",
      root,
      config,
      baseConfig: config,
      profiledAt: 0,
      messages,
      seen,
      squadFacts,
      state: { ...baseState, fleet },
    };
  }

  const initialUsed = new Set();
  let villages = [
    makeEntry({
      id: uniqueVillageId(activeConfig.projectName || path.basename(primaryRoot), initialUsed),
      name: activeConfig.projectName,
      root: primaryRoot,
      config: activeConfig,
    }),
  ];

  const fleetNowFor = (entry) =>
    buildFleetState({
      squads: activeSquadsFor(entry.config),
      facts: entry.squadFacts,
      seen: entry.seen,
      messages: entry.messages,
      nowMs: Date.parse(now()),
    });

  function composeState() {
    const primary = villages[0];
    const multi = villages.length > 1;
    const summaryTitle = multi
      ? `${primary.name} + ${villages.length - 1} ${villages.length === 2 ? "neighbor" : "neighbors"}`
      : primary.state.projectName;
    return {
      ...publicState(primary.state),
      projectId: primary.id,
      projectKey: primary.key,
      projectKeys: villages.map((v) => v.key),
      projectName: summaryTitle,
      villages: multi
        ? villages.map((v) => ({ id: v.id, key: v.key, name: v.name, ...publicState(v.state) }))
        : [{ id: primary.id, key: primary.key, name: primary.name }],
    };
  }

  let state = composeState();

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
  function syncState(force = false) {
    for (const entry of villages) {
      entry.state = { ...entry.state, fleet: fleetNowFor(entry) };
    }
    const next = composeState();
    if (
      !force &&
      JSON.stringify({ ...next, updatedAt: 0 }) === JSON.stringify({ ...state, updatedAt: 0 })
    ) {
      return;
    }
    state = next;
    broadcast();
  }

  const findVillage = (hint) => {
    if (typeof hint === "string" && hint.trim()) {
      const q = hint.trim();
      const lower = q.toLowerCase();
      const match = villages.find(
        (v) => v.key === q || v.id === q || v.id === lower || v.name.toLowerCase() === lower,
      );
      if (match) return match;
    }
    return villages[0];
  };

  const noteSeen = (entry, id) => {
    if (typeof id === "string" && squadOf(id, activeSquadsFor(entry.config))) {
      entry.seen.set(id, Date.parse(now()));
    }
  };
  const noteEvent = (entry, ev) => {
    if (typeof ev.agentType === "string") noteSeen(entry, ev.agentType);
  };
  /** Does `session` have a robot still at work in village `entry`? */
  const hasLiveSession = (entry, session) =>
    entry.state.villagers.some((v) => v.status !== "done" && sessionOf(v.id) === session);

  /**
   * Apply a validated event to the robot's home village. With a `target` in a neighbour village the
   * robot visits: it flies over to the building that owns the file, and that village lights the
   * building and logs the visitor.
   */
  function applyToVillage(home, ev) {
    const t = ev.target;
    const dest = t
      ? villages.find((v) => v !== home && (v.key === t.project || v.id === t.project))
      : null;
    const { target: _target, ...rest } = ev;
    if (!dest) {
      home.state = applyEvent(home.state, rest, now(), home.config);
      return;
    }
    const visit = visitFor(home.state, dest, ev);
    home.state = applyEvent(home.state, { ...rest, visit }, now(), home.config);
    const who = home.state.villagers.find((x) => x.id === villagerIdFor(ev))?.name;
    dest.state = noteVisit(dest.state, { ...rest, visit }, now(), {
      who,
      from: home.name,
      config: dest.config,
    });
  }

  /**
   * Validate a posted event and apply it to its village. A session already at work in one village
   * that reports from another (the same session, or one of its subagents) is a visit by the same
   * robot: it flies over instead of a second one appearing there.
   * @returns {{ entry: any, ev: Record<string, any> } | null}
   */
  function route(body) {
    let entry = findVillage(body?.project);
    const ev = validateEvent(body, entry.config.gates);
    if (!ev) return null;
    if (!ev.target && villages.length > 1 && !hasLiveSession(entry, ev.session)) {
      const home = villages.find((v) => v !== entry && hasLiveSession(v, ev.session));
      if (home) {
        const where = { project: entry.key };
        if (typeof ev.path === "string" && ev.path !== "(outside repo)") where.path = ev.path;
        ev.target = where;
        entry = home;
      }
    }
    noteEvent(entry, ev);
    applyToVillage(entry, ev);
    syncState();
    return { entry, ev };
  }

  const ingest = (ev) => {
    route(ev);
  };
  function remember(entry, msg) {
    entry.messages.push(msg);
    if (entry.messages.length > MEMORY_MESSAGES) {
      entry.messages.splice(0, entry.messages.length - MEMORY_MESSAGES);
    }
  }

  async function refreshFleetFactsFor(entry) {
    try {
      const squads = activeSquadsFor(entry.config);
      if (entry.config.squads?.length) {
        entry.squadFacts = await readSquadFacts(entry.root, {
          squads,
          coverageDir: entry.config.coverageDir,
        });
      } else if (demo) {
        entry.squadFacts = Object.fromEntries(
          squads.map((s, i) => [
            s.id,
            {
              members: 5 + i,
              coverage: { built: 6 + i, partial: 2, gap: 3, not_needed: 1, total: 12 + i },
            },
          ]),
        );
      } else {
        entry.squadFacts = {};
      }
    } catch {
      /* keep previous facts */
    }
  }

  async function rescan() {
    await Promise.all(
      villages.map(async (entry) => {
        await refreshFleetFactsFor(entry);
        const nowMs = Date.parse(now());
        if (!entry.profiledAt || nowMs - entry.profiledAt >= PROFILE_EVERY_MS) {
          try {
            const profile = await profileProject(entry.root, entry.baseConfig);
            entry.profiledAt = nowMs;
            entry.config = configWithFeatures(entry.baseConfig, profile);
            entry.state = applyProfile(entry.state, profile, now());
          } catch {
            /* keep previous profile */
          }
        }
        try {
          const result = await scanRepo(entry.root, entry.config);
          entry.state = applyRepoScan(entry.state, result, now(), entry.config);
        } catch {
          /* keep previous scan */
        }
      }),
    );
    syncState();
  }

  const tick = () => {
    const nowMs = Date.parse(now());
    const cutoff = nowMs - ACTIVE_WINDOW_MS;
    for (const entry of villages) {
      for (const [id, t] of entry.seen) if (t < cutoff) entry.seen.delete(id);
      entry.state = prune(entry.state, now());
    }
    for (const [callId, d] of decisions) {
      if (!(nowMs - d.at <= DECISION_TTL_MS)) decisions.delete(callId);
    }
    syncState();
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

  const sendJson = (res, code, body) => send(res, code, JSON.stringify(body), JSON_HEADERS);
  const fail = (res, code, errCode, message) =>
    sendJson(res, code, { ok: false, error: { code: errCode, message } });

  function handleEvents(req, res) {
    if (req.method !== "POST") return send(res, 405, "", { allow: "POST" });
    return readJson(req, res, (parsed) => {
      const routed = route(parsed);
      if (!routed) return send(res, 400);
      const { entry, ev } = routed;
      // A guarded PreToolUse hook waits for this answer: hold (then poll /control/decision) or allow.
      if (ev.event === "PreToolUse" && ev.control?.gatePending) {
        const waiting = pendingCall(entry.state, ev.session, ev.control.callId);
        return sendJson(
          res,
          200,
          waiting
            ? { ok: true, decision: "hold", kind: waiting.kind, reason: waiting.reason }
            : { ok: true, decision: "allow" },
        );
      }
      send(res, 204);
    });
  }

  // ---------------------------------------------------------------- agent control (pause, approve...)

  /** @type {Map<string, { decision: string, reason: string, session: string, at: number }>} */
  const decisions = new Map();
  function rememberDecision(session, r) {
    decisions.delete(r.callId);
    decisions.set(r.callId, {
      decision: r.decision,
      reason: r.reason,
      session,
      at: Date.parse(now()),
    });
    while (decisions.size > MAX_DECISIONS) decisions.delete(decisions.keys().next().value);
  }

  const hasSession = (entry, session) =>
    Boolean(entry.state.sessions) && Object.hasOwn(entry.state.sessions, session);

  /** Browsers send Origin on POST: only this village's own page may press Pause / Approve. */
  const originOk = (origin) =>
    origin === undefined ||
    origin === `http://127.0.0.1:${boundPort}` ||
    origin === `http://localhost:${boundPort}`;

  function sessionSummary(entry, session) {
    const rec = entry.state.sessions[session];
    const gate = gateDecision(entry.state, session);
    return {
      ok: true,
      session,
      project: entry.key,
      paused: Boolean(rec.paused),
      budgetUsd: typeof rec.budgetUsd === "number" ? rec.budgetUsd : null,
      costUsd: rec.costUsd ?? 0,
      costPerMin: rec.costPerMin ?? 0,
      hold: gate.hold ? { kind: gate.kind, reason: gate.reason } : null,
      pending: (rec.pending ?? []).length,
    };
  }

  function handleControlSession(req, res, url) {
    if (req.method === "GET") {
      const session = url.searchParams.get("session") ?? "";
      if (!SESSION_RE.test(session)) {
        return fail(res, 400, "bad_session", '"session" must be the 1-12 letter or digit id.');
      }
      const entry = villages.find((v) => hasSession(v, session));
      if (!entry) return fail(res, 404, "unknown_session", "No live session with that id.");
      return sendJson(res, 200, sessionSummary(entry, session));
    }
    if (req.method !== "POST") return send(res, 405, "", { allow: "GET, POST" });
    if (!originOk(req.headers.origin)) {
      return fail(res, 403, "bad_origin", "Control requests must come from this village page.");
    }
    return readJson(req, res, (parsed) => {
      const checked = sanitizeControlCommand(parsed);
      if (!checked.ok) return sendJson(res, 400, checked);
      const { command } = checked;
      const targets = villages.filter((v) => hasSession(v, command.session));
      if (targets.length === 0) {
        return fail(res, 404, "unknown_session", "No live session with that id.");
      }
      let resolved = 0;
      for (const entry of targets) {
        const result = applyControl(entry.state, command, now());
        entry.state = result.state;
        for (const r of result.resolved) rememberDecision(command.session, r);
        resolved += result.resolved.length;
      }
      syncState(true);
      sendJson(res, 200, { ...sessionSummary(targets[0], command.session), resolved });
    });
  }

  function handleControlDecision(req, res, url) {
    if (req.method !== "GET") return send(res, 405, "", { allow: "GET" });
    const session = url.searchParams.get("session") ?? "";
    const callId = url.searchParams.get("callId") ?? "";
    if (!SESSION_RE.test(session) || !CALL_ID_RE.test(callId)) {
      return fail(res, 400, "bad_query", 'Pass a valid "session" and "callId".');
    }
    const done = decisions.get(callId);
    if (done && done.session === session) {
      return sendJson(res, 200, { ok: true, decision: done.decision, reason: done.reason });
    }
    for (const entry of villages) {
      const waiting = pendingCall(entry.state, session, callId);
      if (waiting) {
        return sendJson(res, 200, {
          ok: true,
          decision: "pending",
          kind: waiting.kind,
          reason: waiting.reason,
        });
      }
    }
    return sendJson(res, 404, { ok: false, decision: "unknown" });
  }

  function handleFleetMessages(req, res, url) {
    const queryProject = url.searchParams.get("project");
    if (req.method === "POST") {
      return readJson(req, res, async (parsed) => {
        const entry = findVillage(parsed?.project ?? queryProject);
        const checked = validateMessage(parsed);
        if (!checked.ok) return send(res, 400, JSON.stringify(checked), JSON_HEADERS);
        const msg = { id: makeMessageId(), at: now(), ...checked.message };
        try {
          await appendToLog(entry.root, msg, entry.config.messageLog);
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
        remember(entry, msg);
        noteSeen(entry, msg.from);
        syncState(true);
        send(res, 201, JSON.stringify(msg), JSON_HEADERS);
      });
    }
    if (req.method !== "GET") return send(res, 405, "", { allow: "GET, POST" });
    const entry = findVillage(queryProject);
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
      ? threadOf(entry.messages, thread)
      : filterMessages(entry.messages, {
          to: to ?? undefined,
          since: since ?? undefined,
          limit,
          members: q.get("members") === "1",
          squads: activeSquadsFor(entry.config),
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
      return send(
        res,
        200,
        serializeContractModule(contractConfig, {
          villages: villages.map((v) => ({ id: v.id, key: v.key, name: v.name })),
        }),
        {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-store",
        },
      );
    }
    if (rel.startsWith(VENDOR_PREFIX)) return serveVendor(rel.slice(VENDOR_PREFIX.length), res);
    if (rel === "/") rel = "/index.html";
    if (rel.startsWith("/public/")) rel = rel.slice("/public".length);
    const full = path.resolve(PUBLIC_DIR, "." + rel);
    if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403);
    return serve(full, res);
  }

  async function serveVendor(sub, res) {
    const root = resolveThreeRoot();
    if (!root) return send(res, 404);
    if (!VENDOR_ALLOWED.some((prefix) => sub.startsWith(prefix))) return send(res, 404);
    if (path.extname(sub).toLowerCase() !== ".js") return send(res, 404);
    const full = path.resolve(root, sub);
    if (!full.startsWith(root + path.sep)) return send(res, 403);
    try {
      let body = await readFile(full, "utf8");
      if (sub.startsWith("examples/jsm/")) body = rewriteThreeImports(body);
      send(res, 200, body, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "public, max-age=86400",
      });
    } catch {
      send(res, 404);
    }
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

  async function resolveProjectSpecs() {
    const specs = [];
    const seenKeys = new Set();
    const usedIds = new Set();

    const addSpec = async (dir, preferredId, preferredName, preCfg) => {
      const abs = path.resolve(dir);
      const key = projectKey(abs);
      if (seenKeys.has(key)) return;
      let st;
      try {
        st = await stat(abs);
      } catch {
        throw new Error(`Project folder does not exist: ${abs}`);
      }
      if (!st.isDirectory()) throw new Error(`Project path is not a folder: ${abs}`);
      seenKeys.add(key);
      const cfg =
        preCfg ?? (await loadConfigOrThrow(abs, specs.length === 0 ? { port: requestedPort } : {}));
      const id = uniqueVillageId(preferredId || cfg.projectName || path.basename(abs), usedIds);
      const name = preferredName || cfg.projectName || path.basename(abs) || id;
      specs.push({ id, name, root: abs, config: cfg });
    };

    if (Array.isArray(projects) && projects.length > 0) {
      for (let i = 0; i < projects.length; i += 1) {
        const item = projects[i];
        if (typeof item === "string") {
          await addSpec(item, undefined, undefined, i === 0 ? preloadedConfig : undefined);
        } else if (item && typeof item === "object") {
          await addSpec(
            item.root,
            item.id,
            item.name,
            item.config ?? (i === 0 ? preloadedConfig : undefined),
          );
        }
      }
    } else {
      await addSpec(primaryRoot, undefined, undefined, preloadedConfig);
      const primaryCfg = specs[0].config;
      for (const n of primaryCfg.neighbors ?? []) {
        await addSpec(n.root, n.id, n.name);
      }
    }
    return specs;
  }

  const server = http.createServer((req, res) => {
    if (!hostOk(req.headers.host)) return send(res, 421);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    if (pathname === "/events") return handleEvents(req, res);
    if (pathname === "/fleet/messages") return handleFleetMessages(req, res, url);
    if (pathname === "/control/session") return handleControlSession(req, res, url);
    if (pathname === "/control/decision") return handleControlDecision(req, res, url);
    if (req.method !== "GET") return send(res, 405, "", { allow: "GET" });
    if (pathname === "/state") return send(res, 200, JSON.stringify(state), JSON_HEADERS);
    if (pathname === "/projects") {
      return send(
        res,
        200,
        JSON.stringify({
          projects: villages.map((v) => ({
            id: v.id,
            key: v.key,
            name: v.name,
            branch: v.state.git?.branch ?? null,
            activeCount: v.state.villagers.filter((x) => x.status === "working").length,
          })),
        }),
        JSON_HEADERS,
      );
    }
    if (pathname === "/stream") return handleStream(req, res);
    handleStatic(pathname, res).catch(() => send(res, 500));
  });

  return {
    server,
    getState: () => state,
    /** Full reducer state of the primary village, detector bookkeeping included (tests, tooling). */
    getRawState: () => villages[0].state,
    getMessages: () => villages[0].messages,
    getConfig: () => activeConfig,
    getVillages: () => villages.map((v) => ({ id: v.id, key: v.key, name: v.name })),
    ingest,
    /** @returns {Promise<number>} bound port */
    async listen() {
      const specs = await resolveProjectSpecs();
      activeConfig = specs[0].config;
      villages = specs.map((spec) => makeEntry(spec));
      await Promise.all(
        villages.map(async (entry) => {
          entry.messages = await readLog(entry.root, {
            limit: MEMORY_MESSAGES,
            messageLog: entry.config.messageLog,
          });
        }),
      );
      state = composeState();
      const listenPort = requestedPort !== undefined ? requestedPort : activeConfig.port;

      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(listenPort, "127.0.0.1", async () => {
          server.off("error", reject);
          boundPort = /** @type {any} */ (server.address()).port;
          const regTask =
            register || process.env.AVW_REGISTER === "1"
              ? registerInstance({ port: boundPort, projects: villages })
              : Promise.resolve();
          timers.push(
            setInterval(() => clients.forEach((c) => c.write(": ping\n\n")), HEARTBEAT_MS),
          );
          timers.push(setInterval(tick, PRUNE_EVERY_MS));
          if (scan) {
            timers.push(setInterval(rescan, SCAN_EVERY_MS));
            await Promise.all([regTask, rescan()]);
          } else {
            await Promise.all([
              regTask,
              Promise.all(villages.map((entry) => refreshFleetFactsFor(entry))),
            ]);
            syncState(true);
          }
          for (const t of timers) t.unref();
          if (demo) {
            const demoStoppers = [];
            villages.forEach((entry, idx) => {
              // With neighbours, one of each village's helpers flies next door for a while.
              const next = villages.length > 1 ? villages[(idx + 1) % villages.length] : null;
              const stopVillage = startDemo(
                (ev) => {
                  const valid = validateEvent(ev, entry.config.gates);
                  if (valid) {
                    noteEvent(entry, valid);
                    applyToVillage(entry, valid);
                    syncState();
                  }
                },
                // Neighbour villages play the same loop a few seconds apart.
                {
                  config: entry.config,
                  offsetMs: idx * 3500,
                  ...(next ? { neighbor: { project: next.key, config: next.config } } : {}),
                },
              );
              demoStoppers.push(stopVillage);
              let n = idx * 2;
              let lastQuestion;
              const emitDemoMessage = () => {
                const squads = activeSquadsFor(entry.config);
                const m = demoMessage(n, now(), lastQuestion, squads);
                if (n % 3 === 0) lastQuestion = m.id;
                n += 1;
                remember(entry, m);
                noteSeen(entry, m.from);
                syncState(true);
              };
              emitDemoMessage();
              const demoTimer = setInterval(emitDemoMessage, demoMessageMs);
              demoTimer.unref();
              demoStoppers.push(() => clearInterval(demoTimer));
            });
            stopDemo = () => {
              for (const fn of demoStoppers) fn();
            };
          }
          resolve(boundPort);
        });
      });
    },
    async close() {
      stopDemo();
      timers.forEach(clearInterval);
      if (sendTimer) clearTimeout(sendTimer);
      for (const c of clients) c.end();
      clients.clear();
      if (register || process.env.AVW_REGISTER === "1") {
        await unregisterInstance(boundPort);
      }
      return new Promise((resolve) => {
        server.close(() => resolve(undefined));
        server.closeAllConnections?.();
      });
    },
  };
}
