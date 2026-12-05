// UltronView local server. Binds to 127.0.0.1 only with Host checks, JSON intake caps, CSP, and SSE.
// Supports both single-project villages and combined multi-project neighbour villages.
import http from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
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
import { buildDemoScript, startDemo } from "./demo.mjs";
import {
  activeFileOf,
  applyControl,
  applyEvent,
  applyRepoScan,
  createVillage,
  gateDecision,
  noteCommand,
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
import {
  childEnv,
  cliArgs,
  newRunSession,
  PROVIDER_NAMES,
  resolveCli,
  sanitizePromptRequest,
  scopedPrompt,
  startRun,
  steeringNote,
} from "./prompt-dispatch.mjs";
import { scanRepo } from "./repo-scan.mjs";
import { loadSteerKey, NONCE_RE, signNote, STEER_EVENTS } from "./steer.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PUBLIC_DIR = path.resolve(HERE, "..", "public");
const VENDOR_PREFIX = "/vendor/three/";
/** The parts of the three package the village may load: the builds and the addon modules. */
export const VENDOR_ALLOWED = Object.freeze(["build/", "examples/jsm/"]);
/** three.js's core build, inside the package (and inside `vendor/three/` on the page). */
export const THREE_CORE = "build/three.module.js";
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
 * The relative URL from a vendored three.js module to the core build:
 * `examples/jsm/controls/OrbitControls.js` -> `../../../build/three.module.js`. Relative, so the
 * same files work at `http://127.0.0.1:<port>/`, at a site's root and under a sub-path such as
 * `https://you.github.io/my-repo/`, and every addon still shares the one core module.
 * @param {string} sub - the module's path inside the three package, with `/` separators
 */
export function threeImportFor(sub) {
  if (typeof sub !== "string" || !sub) throw new TypeError("threeImportFor needs a module path.");
  const rel = path.posix.relative(path.posix.dirname(sub), THREE_CORE);
  return rel.startsWith(".") ? rel : `./${rel}`;
}

/**
 * Rewrite the bare `"three"` imports of the three.js addon module at `sub` (its path inside the
 * three package) to the relative URL of the core build, so the browser loads them without an
 * inline import map (which our strict CSP would block).
 * @param {string} source
 * @param {string} sub - e.g. `examples/jsm/loaders/GLTFLoader.js`
 */
export function rewriteThreeImports(source, sub) {
  const target = threeImportFor(sub);
  return String(source).replace(
    /(\bfrom\s*|\bimport\s*(?:\(\s*)?)(["'])three\2/g,
    (_m, kw, q) => `${kw}${q}${target}${q}`,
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
/** Agent runs started from the Command Composer that may go at once. */
export const MAX_RUNS = 4;
/** A run still going after this long is stopped. */
const RUN_TIMEOUT_MS = 60 * 60_000;
/** How often a run that reports nothing is kept fresh on the map. */
const RUN_ALIVE_MS = 60_000;
/** Steering notes that may wait for one session, and how long one waits before it is dropped. */
export const MAX_NOTES = 5;
export const NOTE_TTL_MS = 15 * 60_000;
/**
 * How far into the demo loop a demo snapshot is taken: Claude Code, two helpers and Codex are at
 * work and the edit-conflict beam is on.
 */
export const SNAPSHOT_DEMO_MS = 5200;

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
 * Create the local UltronView HTTP + SSE server.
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
  // Command Composer: how runs are started and where the CLI and steering key are looked up.
  // Tests pass a fake `spawnImpl` and `resolveCliImpl`; `env` also locates ~/.ultronview.
  spawnImpl,
  resolveCliImpl,
  env = process.env,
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

  // Command Composer bookkeeping (see handleControlPrompt).
  /** The signing key for steering notes (loaded, or created, with the first note). */
  let steerKey = /** @type {string | null} */ (null);
  /**
   * Notes for running lead agents, by session: held in memory only, never in the state.
   * @type {Map<string, Array<{ text: string, at: number, villageId: string, lead: string, who: string }>>}
   */
  const notes = new Map();
  /**
   * Agent runs started from the Command Composer, by session.
   * @type {Map<string, { child: any, villageId: string, villager: string, touchedAt: number }>}
   */
  const runs = new Map();
  /** Runs whose CLI is still starting: they count toward MAX_RUNS already. */
  let starting = 0;

  /**
   * A village's public state, with how many of your notes wait for each of its sessions (a count
   * from the note queue itself, so it survives a session that ends and resumes; never the text).
   */
  function publicVillage(entry) {
    const pub = publicState(entry.state);
    if (notes.size === 0 || !pub?.sessions) return pub;
    const sessions = { ...pub.sessions };
    let changed = false;
    for (const [session, list] of notes) {
      const n = list.filter((x) => x.villageId === entry.id).length;
      if (n && Object.hasOwn(sessions, session)) {
        sessions[session] = { ...sessions[session], notes: n };
        changed = true;
      }
    }
    return changed ? { ...pub, sessions } : pub;
  }

  function composeState() {
    const primary = villages[0];
    const multi = villages.length > 1;
    const summaryTitle = multi
      ? `${primary.name} + ${villages.length - 1} ${villages.length === 2 ? "neighbor" : "neighbors"}`
      : primary.state.projectName;
    return {
      ...publicVillage(primary),
      projectId: primary.id,
      projectKey: primary.key,
      projectKeys: villages.map((v) => v.key),
      projectName: summaryTitle,
      villages: multi
        ? villages.map((v) => ({ id: v.id, key: v.key, name: v.name, ...publicVillage(v) }))
        : [{ id: primary.id, key: primary.key, name: primary.name }],
    };
  }

  let state = composeState();

  /**
   * The `/contract.mjs` module: this server's config, its villages and the sample states.
   * `staticSnapshot` marks the copy a static export ships next to its `state.json`.
   */
  function contractModule({ staticSnapshot = false } = {}) {
    const contractConfig =
      demo && !activeConfig.squads?.length
        ? { ...activeConfig, squads: DEFAULT_SAMPLE_SQUADS }
        : activeConfig;
    return serializeContractModule(contractConfig, {
      villages: villages.map((v) => ({ id: v.id, key: v.key, name: v.name })),
      staticSnapshot,
    });
  }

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
  /** Apply one demo-loop event to village `entry`, with the same checks as a posted event. */
  function demoEvent(entry, ev) {
    const valid = validateEvent(ev, entry.config.gates);
    if (!valid) return;
    noteEvent(entry, valid);
    applyToVillage(entry, valid);
    syncState();
  }
  /** With neighbours, one of each village's demo helpers flies next door for a while. */
  const demoNeighborOf = (idx) => {
    const next = villages.length > 1 ? villages[(idx + 1) % villages.length] : null;
    return next ? { project: next.key, config: next.config } : null;
  };
  /** Posts the next scripted board message of the demo to village `entry` on each call. */
  function demoMessenger(entry, idx) {
    let n = idx * 2;
    let lastQuestion;
    return () => {
      const m = demoMessage(n, now(), lastQuestion, activeSquadsFor(entry.config));
      if (n % 3 === 0) lastQuestion = m.id;
      n += 1;
      remember(entry, m);
      noteSeen(entry, m.from);
      syncState(true);
    };
  }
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
    expireNotes(nowMs);
    touchRuns(nowMs);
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
    // A hook that can hand a steering note to its agent sends a fresh challenge with the event.
    const nonce = req.headers["x-avw-steer"];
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
      if (typeof nonce === "string" && NONCE_RE.test(nonce)) {
        const note = steerKey && STEER_EVENTS.includes(ev.event) ? takeNote(ev) : null;
        if (note) {
          return sendJson(res, 200, {
            ok: true,
            directive: { text: note.text, proof: signNote(steerKey, nonce, ev.session, note.text) },
          });
        }
      }
      send(res, 204);
    });
  }

  // ---------------------------------------------------------------- Command Composer

  const villageById = (id) => villages.find((v) => v.id === id) ?? null;

  /** Hand over the oldest note waiting for the lead agent that sent `ev`, if any. */
  function takeNote(ev) {
    if (ev.agentId) return null;
    const list = notes.get(ev.session);
    const lead = villagerIdFor(ev);
    const i = list ? list.findIndex((n) => n.lead === lead) : -1;
    if (i < 0) return null;
    const [note] = list.splice(i, 1);
    if (list.length === 0) notes.delete(ev.session);
    const entry = villageById(note.villageId);
    if (entry) {
      entry.state = noteCommand(entry.state, { kind: "note_delivered", who: note.who }, now());
      syncState(true);
    }
    return note;
  }

  /** Drop notes nobody picked up in time. */
  function expireNotes(nowMs) {
    for (const [session, list] of notes) {
      const keep = list.filter((n) => nowMs - n.at <= NOTE_TTL_MS);
      for (const n of list) {
        if (keep.includes(n)) continue;
        const entry = villageById(n.villageId);
        if (entry) {
          entry.state = noteCommand(entry.state, { kind: "note_expired", who: n.who }, now());
        }
      }
      if (keep.length) notes.set(session, keep);
      else notes.delete(session);
    }
  }

  /** Keep runs that report nothing (no hooks in that project) on the map while they work. */
  function touchRuns(nowMs) {
    for (const run of runs.values()) {
      if (nowMs - run.touchedAt < RUN_ALIVE_MS) continue;
      run.touchedAt = nowMs;
      const entry = villageById(run.villageId);
      if (entry) {
        entry.state = noteCommand(
          entry.state,
          { kind: "run_alive", villager: run.villager },
          now(),
        );
      }
    }
  }

  /** A folder's real path when it is a directory, else null. */
  async function realDir(dir) {
    try {
      const real = await realpath(dir);
      return (await stat(real)).isDirectory() ? real : null;
    } catch {
      return null;
    }
  }
  const sameDir = (a, b) =>
    Boolean(a) &&
    Boolean(b) &&
    (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

  /**
   * The village a command is for: named by id or key, or by its folder. A folder must be the root
   * of one of the villages this server shows (after resolving links): never a parent, a subfolder
   * or any other path. Nothing falls back to the first village.
   */
  async function villageForCommand(request) {
    let byRoot = null;
    if (request.root) {
      const real = await realDir(request.root);
      if (real) {
        for (const v of villages) {
          if (sameDir(await realDir(v.root), real)) {
            byRoot = v;
            break;
          }
        }
      }
      if (!byRoot) {
        return {
          error: [403, "unregistered_root", "That folder is not a village this server shows."],
        };
      }
    }
    let byProject = null;
    if (request.project) {
      byProject = villages.find((v) => v.key === request.project || v.id === request.project);
      if (!byProject) return { error: [404, "unknown_project", "No village with that id or key."] };
    }
    if (byRoot && byProject && byRoot !== byProject) {
      return { error: [400, "project_mismatch", '"project" and "root" name different villages.'] };
    }
    const entry = byRoot ?? byProject;
    const cwd = await realDir(entry.root);
    if (!cwd) return { error: [409, "root_missing", "That village's folder is no longer there."] };
    return { entry, cwd };
  }

  const isLeadId = (id) => String(id ?? "").startsWith("lead:");
  const liveLeads = (entry, session) =>
    entry.state.villagers
      .filter(
        (v) =>
          isLeadId(v.id) &&
          v.status !== "done" &&
          (session === undefined || sessionOf(v.id) === session),
      )
      .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)));

  /** Role, label and file context of robot `v`, for a scoped run or a note about it. */
  function contextOf(entry, v) {
    const building = (id) => entry.state.buildings.find((b) => b.id === id)?.name ?? id ?? "";
    const visit = v.visit ?? null;
    const role =
      v.role === "subagent"
        ? `a helper (subagent${v.agentType && v.agentType !== v.name ? `: ${v.agentType}` : ""}) of the lead agent`
        : `${PROVIDER_NAMES[v.provider] ?? v.provider ?? "an AI"} agent`;
    const file = activeFileOf(entry.state, v.id);
    return {
      label: v.name,
      role,
      area: visit ? `${visit.building} in ${visit.name}` : building(v.at),
      file: file?.path ?? "",
      fileVillage: file?.village ?? "",
    };
  }

  /**
   * POST /control/prompt: start a new agent run in a village's folder, or leave a steering note for
   * a running lead agent. The command is never logged, stored in the state or sent to viewers.
   */
  function handleControlPrompt(req, res) {
    if (req.method !== "POST") return send(res, 405, "", { allow: "POST" });
    if (!originOk(req.headers.origin)) {
      return fail(res, 403, "bad_origin", "Commands must come from this village page.");
    }
    return readJson(req, res, (parsed) => {
      commandFor(parsed).then(
        ([code, body]) => sendJson(res, code, body),
        () => fail(res, 500, "command_failed", "The village could not send that command."),
      );
    });
  }

  /** @returns {Promise<[number, Record<string, any>]>} */
  async function commandFor(parsed) {
    const err = (code, errCode, message) => [
      code,
      { ok: false, error: { code: errCode, message } },
    ];
    const checked = sanitizePromptRequest(parsed);
    if (!checked.ok) return [400, checked];
    const request = checked.request;
    const found = await villageForCommand(request);
    if (found.error) return err(...found.error);
    if (request.mode === "steer" && !steerKey) {
      // Load (or create) the signing key first: from here on nothing waits between checking the
      // queue and adding to it, so notes arriving at the same moment cannot overwrite each other.
      steerKey = await loadSteerKey(env, { create: true });
      if (!steerKey) {
        return err(500, "steer_unavailable", "Could not create the steering key in ~/.ultronview.");
      }
    }
    const { entry, cwd } = found;
    let bot = null;
    if (request.target !== "lead") {
      bot = entry.state.villagers.find((v) => v.id === request.target) ?? null;
      if (!bot) return err(404, "unknown_target", "That robot is not in this village any more.");
    }

    if (request.mode === "steer") {
      let lead = null;
      if (!bot) lead = liveLeads(entry)[0] ?? null;
      else if (bot.role === "subagent") lead = liveLeads(entry, sessionOf(bot.id))[0] ?? null;
      else if (isLeadId(bot.id)) lead = bot.status !== "done" ? bot : null;
      else {
        return err(
          409,
          "cannot_steer",
          `${bot.name} cannot take notes: only Claude Code lead agents can. Send it a new run instead.`,
        );
      }
      if (!lead) {
        return err(409, "no_live_lead", "No lead agent is running there. Send a new run instead.");
      }
      const session = sessionOf(lead.id);
      const list = notes.get(session) ?? [];
      if (list.length >= MAX_NOTES) {
        return err(429, "too_many_notes", `${lead.name} already has ${MAX_NOTES} notes waiting.`);
      }
      const about = bot && bot.role === "subagent" ? contextOf(entry, bot) : null;
      list.push({
        text: steeringNote(request.prompt, about),
        at: Date.parse(now()),
        villageId: entry.id,
        lead: lead.id,
        who: lead.name,
      });
      notes.set(session, list);
      entry.state = noteCommand(
        entry.state,
        { kind: "note_queued", villager: lead.id, who: lead.name },
        now(),
      );
      syncState(true);
      return [
        202,
        {
          ok: true,
          kind: "steer",
          project: entry.id,
          session,
          villager: lead.id,
          queued: list.length,
        },
      ];
    }

    // A new run. The lead agent gets your command as typed; any other robot's run is scoped to that
    // robot's role, label and active file.
    if (runs.size + starting >= MAX_RUNS) {
      return err(429, "busy", `${MAX_RUNS} runs are already going. Try again when one finishes.`);
    }
    const provider = request.provider;
    const cli = (resolveCliImpl ?? resolveCli)(provider, { env });
    if (!cli) {
      const bin = provider === "codex" ? "codex" : "claude";
      return err(
        503,
        "cli_missing",
        `${PROVIDER_NAMES[provider]} (${bin}) is not on this computer's PATH. Install it, or set ${bin === "codex" ? "AVW_CODEX_BIN" : "AVW_CLAUDE_BIN"} to its full path.`,
      );
    }
    const scoped = bot && !isLeadId(bot.id) ? contextOf(entry, bot) : null;
    const input = scoped ? scopedPrompt(request.prompt, scoped) : request.prompt;
    const session = newRunSession();
    // Hold its place while the CLI starts, so commands arriving at the same moment cannot pass
    // the limit.
    starting += 1;
    let child;
    try {
      child = await startRun({
        command: cli.command,
        args: [...cli.args, ...cliArgs(provider, { edits: request.edits })],
        cwd,
        env: childEnv(env, { session, port: boundPort }),
        input,
        spawnImpl,
      });
    } catch (e) {
      starting -= 1;
      if (e?.code === "ENOENT") {
        return err(503, "cli_missing", `${PROVIDER_NAMES[provider]} could not be started.`);
      }
      return err(500, "spawn_failed", `${PROVIDER_NAMES[provider]} could not be started.`);
    }
    starting -= 1;
    // Its robot arrives straight away; the run's own hooks (if the project has them) report under
    // the same session, so it stays one robot.
    const start = validateEvent(
      {
        v: 1,
        event: "SessionStart",
        session,
        ...(provider === "codex" ? { provider: "codex" } : {}),
        ...(scoped ? { name: scoped.label } : {}),
      },
      entry.config.gates,
    );
    entry.state = applyEvent(entry.state, start, now(), entry.config);
    const villager = villagerIdFor(start);
    const who =
      entry.state.villagers.find((v) => v.id === villager)?.name ?? PROVIDER_NAMES[provider];
    entry.state = noteCommand(entry.state, { kind: "run", villager, who }, now());
    syncState(true);
    const villageId = entry.id;
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }, RUN_TIMEOUT_MS);
    timer.unref?.();
    runs.set(session, { child, villageId, villager, touchedAt: Date.parse(now()) });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      runs.delete(session);
      const home = villageById(villageId);
      if (!home) return;
      if (code !== 0) {
        home.state = noteCommand(home.state, { kind: "run_error", who, code, signal }, now());
      }
      const end = validateEvent(
        {
          v: 1,
          event: "SessionEnd",
          session,
          ...(provider === "codex" ? { provider: "codex" } : {}),
        },
        home.config.gates,
      );
      home.state = applyEvent(home.state, end, now(), home.config);
      syncState(true);
    });
    return [
      202,
      {
        ok: true,
        kind: "run",
        project: entry.id,
        session,
        villager,
        provider,
        scoped: Boolean(scoped),
      },
    ];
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
      return send(res, 200, contractModule(), {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-store",
      });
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
      if (sub.startsWith("examples/jsm/")) body = rewriteThreeImports(body, sub);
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

  /** Resolve the villages and their configs, and with `readMessages` load their message logs. */
  async function prepare({ readMessages = true } = {}) {
    const specs = await resolveProjectSpecs();
    activeConfig = specs[0].config;
    villages = specs.map((spec) => makeEntry(spec));
    if (readMessages) {
      await Promise.all(
        villages.map(async (entry) => {
          entry.messages = await readLog(entry.root, {
            limit: MEMORY_MESSAGES,
            messageLog: entry.config.messageLog,
          });
        }),
      );
    }
    state = composeState();
  }

  const server = http.createServer((req, res) => {
    if (!hostOk(req.headers.host)) return send(res, 421);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    if (pathname === "/events") return handleEvents(req, res);
    if (pathname === "/fleet/messages") return handleFleetMessages(req, res, url);
    if (pathname === "/control/session") return handleControlSession(req, res, url);
    if (pathname === "/control/decision") return handleControlDecision(req, res, url);
    if (pathname === "/control/prompt") return handleControlPrompt(req, res);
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
    /** Command Composer runs still going: `{ session, village, villager }` (tests, tooling). */
    getRuns: () =>
      [...runs].map(([session, r]) => ({ session, village: r.villageId, villager: r.villager })),
    /** How many steering notes wait for `session` (never their text). */
    countNotes: (session) => notes.get(session)?.length ?? 0,
    ingest,
    /**
     * One public snapshot, without binding a port or starting a timer (`ultronview export`). The
     * villages are resolved, profiled and scanned once, as `listen` does; message logs are never
     * read. With `demo`, the demo loop's first `demoMs` milliseconds and two board messages per
     * village are played in, so the snapshot has robots at work.
     * @param {{ demoMs?: number }} [opts]
     * @returns {Promise<{ state: Record<string, any>, contract: string }>}
     */
    async snapshot({ demoMs = SNAPSHOT_DEMO_MS } = {}) {
      await prepare({ readMessages: false });
      if (scan) await rescan();
      else await Promise.all(villages.map((entry) => refreshFleetFactsFor(entry)));
      if (demo) {
        villages.forEach((entry, idx) => {
          const { steps } = buildDemoScript(entry.config, { neighbor: demoNeighborOf(idx) });
          for (const { at, ev } of steps) if (at <= demoMs) demoEvent(entry, ev);
          const nextMessage = demoMessenger(entry, idx);
          nextMessage();
          nextMessage();
        });
      }
      syncState(true);
      return {
        state: structuredClone(state),
        contract: contractModule({ staticSnapshot: true }),
      };
    },
    /** @returns {Promise<number>} bound port */
    async listen() {
      await prepare();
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
              const neighbor = demoNeighborOf(idx);
              const stopVillage = startDemo((ev) => demoEvent(entry, ev), {
                config: entry.config,
                // Neighbour villages play the same loop a few seconds apart.
                offsetMs: idx * 3500,
                ...(neighbor ? { neighbor } : {}),
              });
              demoStoppers.push(stopVillage);
              const emitDemoMessage = demoMessenger(entry, idx);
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
