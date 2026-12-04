// Config-driven state reducer for Agent Village. Pure: no I/O, no clock (callers pass `nowIso`).
// Supports all AI builders (Claude Code, ChatGPT/Codex, Gemini, Antigravity, Cursor, Copilot, Aider, Local LLM).
// Also keeps the live guardrails: token / dollar burn, the retry-loop and parallel-edit conflict
// detectors, and the pause / budget / approval state that guarded hooks wait on.
import { DEFAULT_COMMIT_SIGNATURES, DEFAULT_CONFIG } from "./config.mjs";
import { STATE_VERSION } from "./contract.mjs";
import { estimateCostUsd } from "./pricing.mjs";

export const MAX_LOG = 40;
export const MAX_VILLAGERS = 30;
export const MAX_LINKS = 24;
export const LINK_TTL_MS = 120_000;
const SYNC_WINDOW_MS = 45_000;
/** The human who owns the project: top of the agent org chart. */
export const FOUNDER_ID = "founder";
export const MAX_NAME = 40;
export const BUILDING_IDLE_MS = 20_000;
export const DONE_REMOVE_MS = 60_000;
export const STALE_IDLE_MS = 5 * 60_000;
export const STALE_REMOVE_MS = 30 * 60_000;
export const COMMIT_VILLAGER_WINDOW_MS = 24 * 60 * 60_000;

// Guardrails: loop / conflict detection, burn rate, and approval holds.
export const WRITE_TOOLS = Object.freeze(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
/** Consecutive PostToolUseFailure events that flag a retry loop. */
export const LOOP_FAIL_STREAK = 3;
/** Identical (tool, file) or (Bash, gate) calls inside LOOP_REPEAT_WINDOW_MS that flag a loop. */
export const LOOP_REPEAT_COUNT = 5;
export const LOOP_REPEAT_WINDOW_MS = 60_000;
/** Two sessions writing the same file inside this window is a conflict. */
export const CONFLICT_WINDOW_MS = 120_000;
/** Rolling window for cost-per-minute burn rates. */
export const BURN_WINDOW_MS = 5 * 60_000;
export const ALERT_TTL_MS = 5 * 60_000;
/** After Approve / Resume, new loop or conflict alerts show but do not hold the session this long. */
export const ACK_QUIET_MS = 60_000;
export const PENDING_TTL_MS = 60 * 60_000;
export const MAX_PENDING = 8;
/** Burn rate (USD per minute) at which a robot's heat ring turns amber. */
export const HIGH_BURN_USD_PER_MIN = 0.5;
/** A robot visiting a neighbour village flies home after this long without working there. */
export const VISIT_TTL_MS = 45_000;
const MAX_BURN_SAMPLES = 120;
const MAX_WRITE_PATHS = 64;
const MAX_LOOP_SIGNATURES = 24;
const MAX_ALERTS = 12;

const FILE_TOOLS = new Set(["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"]);
const WRITE_SET = new Set(WRITE_TOOLS);
/** Bash categories that are not a configured check (gate). */
const BUILTIN_BASH = new Set(["git_commit", "git_push", "git_other", "npm_other", "other"]);
const TEST_FILE_RE =
  /\.(test|spec)\.[cm]?[jt]sx?$|_test\.(py|go|rs)$|(^|\/)(test|tests|__tests__)\//i;

const PROVIDER_META = {
  claude: { role: "lead", name: "Claude Code" },
  "claude-code": { role: "lead", name: "Claude Code" },
  lead: { role: "lead", name: "Claude Code" },
  chatgpt: { role: "chatgpt", name: "ChatGPT / Codex" },
  codex: { role: "chatgpt", name: "ChatGPT / Codex" },
  openai: { role: "chatgpt", name: "ChatGPT / Codex" },
  gemini: { role: "gemini", name: "Gemini" },
  antigravity: { role: "antigravity", name: "Antigravity" },
  cursor: { role: "cursor", name: "Cursor" },
  copilot: { role: "copilot", name: "Copilot" },
  aider: { role: "aider", name: "Aider" },
  local: { role: "local", name: "Local LLM" },
  ollama: { role: "local", name: "Local LLM" },
  lmstudio: { role: "local", name: "Local LLM" },
};

const own = (obj, key) => Boolean(obj) && typeof obj === "object" && Object.hasOwn(obj, key);
const roundUsd = (n) => Math.round(n * 1e8) / 1e8;
const tokenCount = (v) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
const usd = (n) => `$${(Number(n) || 0).toFixed(2)}`;

/**
 * Which building a repo-relative path belongs to.
 * Test paths / proving_ground paths match first; otherwise first matching building path wins.
 */
export function classifyPath(relPath, buildings = DEFAULT_CONFIG.buildings) {
  const p = String(relPath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
  const pg = buildings.find((b) => b.id === "proving_ground");
  if (pg && (pg.paths.some((prefix) => p.startsWith(prefix)) || TEST_FILE_RE.test(p))) {
    return "proving_ground";
  }
  for (const b of buildings) {
    if (b.id === "proving_ground") continue;
    if ((b.paths ?? []).some((prefix) => p.startsWith(prefix))) return b.id;
  }
  const fallback = buildings.find((b) => b.id === "town_square");
  return fallback ? fallback.id : (buildings[buildings.length - 1]?.id ?? "town_square");
}

function gateNameMap(config, state) {
  const map = new Map();
  for (const g of config?.gates ?? []) map.set(g.id, g.name);
  for (const g of state?.gateMeta ?? []) if (!map.has(g.id)) map.set(g.id, g.name);
  return map;
}

function emptyMetrics() {
  return {
    costUsd: 0,
    tokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    calls: 0,
    unpricedCalls: 0,
    costPerMin: 0,
    tokensPerMin: 0,
  };
}

// `files`: each robot's active file (repo-relative, plus the neighbour village for a visit). Kept
// here, with the detectors' bookkeeping, so full paths never reach the browser: only the server reads
// it, to scope a command you send to that robot.
const emptyTracking = () => ({ burn: {}, loops: {}, writes: {}, files: {} });

/** Older or sample states may lack guardrail fields; add them in place. */
function ensureGuardState(state) {
  if (!state.metrics || typeof state.metrics !== "object") state.metrics = emptyMetrics();
  if (!state.sessions || typeof state.sessions !== "object") state.sessions = {};
  if (!Array.isArray(state.alerts)) state.alerts = [];
  if (!state.tracking || typeof state.tracking !== "object") state.tracking = emptyTracking();
  for (const key of ["burn", "loops", "writes", "files"]) {
    if (!state.tracking[key] || typeof state.tracking[key] !== "object") state.tracking[key] = {};
  }
}

/** Create an initial empty VillageState from config. */
export function createVillage({
  demo = false,
  nowIso = new Date(0).toISOString(),
  config = DEFAULT_CONFIG,
} = {}) {
  const buildings = config?.buildings ?? DEFAULT_CONFIG.buildings;
  const gates = config?.gates ?? DEFAULT_CONFIG.gates;
  const commitSigs = config?.commitSignatures ?? DEFAULT_COMMIT_SIGNATURES;
  return {
    version: STATE_VERSION,
    projectName: config?.projectName ?? DEFAULT_CONFIG.projectName,
    updatedAt: nowIso,
    demo,
    buildings: buildings.map((b) => ({
      id: b.id,
      name: b.name,
      about: b.about ?? "",
      shape: b.shape ?? b.id,
      active: false,
      lastActivityAt: null,
      tasks: { done: 0, review: 0, inProgress: 0, todo: 0 },
      costUsd: 0,
      tokens: 0,
    })),
    villagers: [],
    gates: Object.fromEntries(gates.map((g) => [g.id, { status: "unknown", at: null }])),
    gateMeta: gates.map((g) => ({ id: g.id, name: g.name })),
    commitLabels: Object.fromEntries(commitSigs.map((s) => [s.id, s.name])),
    git: { branch: null, ahead: 0, behind: 0, recent: [] },
    log: [],
    links: [],
    metrics: emptyMetrics(),
    sessions: {},
    alerts: [],
    tracking: emptyTracking(),
  };
}

/**
 * The file robot `id` last worked on: `{ path, village? }` (`village` names the neighbour village
 * for a file it edited on a visit), or null. Reads the private bookkeeping: server side only.
 */
export function activeFileOf(state, id) {
  const f = own(state?.tracking?.files, id) ? state.tracking.files[id] : null;
  return f && typeof f.path === "string" && f.path ? f : null;
}

/** State without the reducer's private detector bookkeeping (what the server sends to browsers). */
export function publicState(state) {
  if (!state || typeof state !== "object" || !("tracking" in state)) return state;
  const { tracking: _tracking, ...rest } = state;
  return rest;
}

/** Record an agent-to-agent (or agent-to-founder) interaction for the Agents graph. */
function addLink(state, at, from, to, kind, subject) {
  if (!from || !to || from === to) return;
  if (!Array.isArray(state.links)) state.links = [];
  const atMs = Date.parse(at) || 0;
  const dup = state.links.find(
    (l) => l.from === from && l.to === to && l.kind === kind && atMs - Date.parse(l.at) < 15_000,
  );
  if (dup) {
    dup.at = at;
    dup.subject = String(subject ?? "").slice(0, 80);
    return;
  }
  state.links.unshift({
    id: `${atMs.toString(36)}-${from}-${to}`.slice(0, 140),
    at,
    from,
    to,
    kind,
    subject: String(subject ?? "").slice(0, 80),
  });
  if (state.links.length > MAX_LINKS) state.links.length = MAX_LINKS;
}

/** Session of a villager id: lead:S, agent:prov:S, sub:S:agent. */
export function sessionOf(id) {
  const parts = String(id ?? "").split(":");
  if (parts[0] === "lead") return parts.slice(1).join(":");
  if (parts[0] === "agent") return parts.slice(2).join(":");
  if (parts[0] === "sub") return parts[1] ?? "";
  return "";
}

const isMainProvider = (provKey) =>
  !provKey || provKey === "claude" || provKey === "claude-code" || provKey === "lead";

function mainVillagerId(session, provKey) {
  return isMainProvider(provKey) ? `lead:${session}` : `agent:${provKey}:${session}`;
}

/** Villager id an event belongs to: `lead:S`, `agent:<provider>:S`, or `sub:S:<agentId>`. */
export function villagerIdFor(ev) {
  const session = ev?.session || "x";
  if (typeof ev?.agentId === "string" && ev.agentId.length > 0) {
    return `sub:${session}:${ev.agentId}`;
  }
  const provKey = typeof ev?.provider === "string" ? ev.provider.toLowerCase() : "";
  return mainVillagerId(session, provKey);
}

/** Manager of a villager: subagents report to their session's main agent, everyone else to you. */
export function managerOf(state, v) {
  if (v?.role !== "subagent") return FOUNDER_ID;
  const session = sessionOf(v.id);
  const boss = state.villagers.find(
    (x) => x.role !== "subagent" && x.id !== v.id && sessionOf(x.id) === session,
  );
  return boss ? boss.id : FOUNDER_ID;
}

const baseName = (p) => String(p).split("/").pop() || String(p);
const capName = (s) => String(s).slice(0, MAX_NAME);

function addLog(state, at, who, text) {
  state.log.unshift({ at, who: capName(who), text: text.slice(0, 120) });
  if (state.log.length > MAX_LOG) state.log.length = MAX_LOG;
}

function touchBuilding(state, id, at) {
  const b = state.buildings.find((x) => x.id === id);
  if (b) {
    b.active = true;
    b.lastActivityAt = at;
  }
}

const isCommitVillager = (v) =>
  v.role === "antigravity" || v.role === "commit" || v.id.startsWith("sig:") || v.id === "ag:1";

function enforceVillagerCap(state) {
  while (state.villagers.length > MAX_VILLAGERS) {
    const removable = state.villagers.filter((v) => !isCommitVillager(v));
    const pool = removable.length ? removable : state.villagers;
    const done = pool.filter((v) => v.status === "done");
    const from = done.length ? done : pool;
    const oldest = from.reduce((a, b) => (a.lastSeenAt <= b.lastSeenAt ? a : b));
    state.villagers.splice(state.villagers.indexOf(oldest), 1);
  }
}

function fallbackBuildingId(state) {
  return (
    state.buildings.find((b) => b.id === "town_square")?.id ??
    state.buildings[0]?.id ??
    "town_square"
  );
}

function villagerFor(state, ev, nowIso) {
  const isSub = typeof ev.agentId === "string" && ev.agentId.length > 0;
  const provKey = typeof ev.provider === "string" ? ev.provider.toLowerCase() : "";
  const prov = PROVIDER_META[provKey];
  const id = villagerIdFor(ev);

  let v = state.villagers.find((x) => x.id === id);
  if (!v) {
    const agentType = isSub && ev.agentType ? ev.agentType : null;
    const role = isSub ? "subagent" : prov ? prov.role : provKey || "lead";
    const defaultName = isSub
      ? capName(agentType ?? "Helper")
      : capName(ev.name || prov?.name || (provKey ? provKey : "Claude Code"));
    v = {
      id,
      name: defaultName,
      role,
      provider: provKey || (isSub ? "subagent" : "claude"),
      agentType,
      at: fallbackBuildingId(state),
      activity: isSub ? "Just arrived" : "Getting started",
      status: "working",
      lastSeenAt: nowIso,
    };
    state.villagers.push(v);
    enforceVillagerCap(state);
  } else if (ev.name) {
    v.name = capName(ev.name);
  }
  v.lastSeenAt = nowIso;
  if (v.status === "idle") v.status = "working";
  return v;
}

const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// ------------------------------------------------------------------ cross-village visits

/**
 * Where in neighbour village `dest` an event sends a robot: the building that owns the file, the
 * Proving Ground for one of its checks, the Gatehouse for a commit; otherwise where the robot
 * already is over there, or that village's square.
 * @param {any} homeState the robot's own village
 * @param {{ id: string, name?: string, state?: any, config?: any }} dest
 * @param {any} ev a validated event (its `target.path` is relative to `dest`'s root)
 * @returns {{ village: string, name: string, at: string, building: string, path?: string }}
 */
export function visitFor(homeState, dest, ev) {
  const buildings = dest?.config?.buildings ?? DEFAULT_CONFIG.buildings;
  const placed = Array.isArray(dest?.state?.buildings) ? dest.state.buildings : buildings;
  const has = (id) => placed.some((b) => b.id === id);
  const tool = typeof ev?.tool === "string" ? ev.tool : "";
  const file = typeof ev?.target?.path === "string" ? ev.target.path : "";
  const cat = ev?.bash?.category;
  let at = null;
  if (FILE_TOOLS.has(tool) && file) at = classifyPath(file, buildings);
  else if (tool === "Bash" && cat && own(dest?.state?.gates, cat) && has("proving_ground"))
    at = "proving_ground";
  else if (tool === "Bash" && (cat === "git_commit" || cat === "git_push") && has("gatehouse"))
    at = "gatehouse";
  if (!at || !has(at)) {
    const id = villagerIdFor(ev);
    const cur = homeState?.villagers?.find((x) => x.id === id)?.visit;
    at =
      cur?.village === dest?.id && has(cur.at)
        ? cur.at
        : (placed.find((b) => b.id === "town_square")?.id ?? placed[0]?.id ?? "town_square");
  }
  const name = capName(dest?.name || dest?.id || "a neighbour village");
  return {
    village: String(dest?.id ?? ""),
    name,
    at,
    building: capName(placed.find((b) => b.id === at)?.name ?? at),
    ...(file ? { path: file } : {}),
  };
}

const visitOf = (ev) =>
  ev?.visit &&
  typeof ev.visit === "object" &&
  typeof ev.visit.village === "string" &&
  ev.visit.village
    ? ev.visit
    : null;

/** Send `v` to (or keep it at) neighbour village `visit`. True when it has just flown over. */
function beginVisit(v, visit, nowIso) {
  const cur = v.visit;
  const same = Boolean(cur) && cur.village === visit.village;
  v.visit = {
    village: visit.village,
    name: capName(visit.name ?? visit.village),
    at: String(visit.at ?? ""),
    building: capName(visit.building ?? visit.at ?? ""),
    since: same ? cur.since : nowIso,
    lastAt: nowIso,
  };
  return !same;
}

/** Bring `v` home from a visit, if it is on one. */
function endVisit(state, v, nowIso) {
  if (!v?.visit) return;
  const name = v.visit.name;
  delete v.visit;
  addLog(state, nowIso, v.name, `${v.name} flew back from ${name}`);
}

/** A tool call while visiting: the robot works on the neighbour's building, not one at home. */
function onVisitTool(state, v, ev, visit, flew, nowIso, names) {
  const tool = typeof ev.tool === "string" ? ev.tool : "";
  const where = visit.name;
  if (FILE_TOOLS.has(tool)) {
    const file = visit.path ? baseName(visit.path) : "a file";
    if (visit.path) {
      state.tracking.files[v.id] = { path: String(visit.path).slice(0, 200), village: visit.name };
    }
    const verb = tool === "Read" ? "read" : "edit";
    v.activity = `${tool === "Read" ? "Reading" : "Editing"} ${file} in ${where}`;
    addLog(
      state,
      nowIso,
      v.name,
      flew ? `${v.name} flew to ${where} to ${verb} ${file}` : `${v.name} is ${lower(v.activity)}`,
    );
    return;
  }
  const cat = ev.bash?.category;
  if (tool === "Bash") {
    if (cat === "git_commit" || cat === "git_push") {
      v.activity = `${cat === "git_commit" ? "Committing" : "Pushing"} changes in ${where}`;
    } else if (cat && !BUILTIN_BASH.has(cat)) {
      v.activity = `Running ${lower(names.get(cat) ?? cat)} in ${where}`;
    } else {
      v.activity = `Running a command in ${where}`;
    }
  } else if (tool === "Grep" || tool === "Glob") {
    v.activity = `Searching ${where}`;
  } else {
    v.activity = `Working in ${where}`;
  }
  addLog(
    state,
    nowIso,
    v.name,
    flew ? `${v.name} flew to ${where}` : `${v.name} is ${lower(v.activity)}`,
  );
}

/**
 * The neighbour village's side of a visit: the building a visitor works on lights up, its log says
 * who came over and what they are doing, and the checks they run there update its Proving Ground.
 * @param {any} prev the visited village's state
 * @param {any} ev the event, with the `visit` that `visitFor` made
 * @param {string} nowIso
 * @param {{ who?: string, from?: string, config?: any }} [opts] the visitor's name and home village
 */
export function noteVisit(prev, ev, nowIso, { who = "A visitor", from = "", config } = {}) {
  const state = structuredClone(prev);
  state.updatedAt = nowIso;
  const visit = visitOf(ev);
  if (!visit) return state;
  const guest = capName(who);
  const label = from ? `${guest} from ${from}` : guest;
  const kind = ev.event;
  const tool = typeof ev.tool === "string" ? ev.tool : "";
  const cat = ev.bash?.category;
  if (tool === "Bash" && cat && own(state.gates, cat)) {
    const gateLabel = gateNameMap(config, state).get(cat) ?? cat;
    if (kind === "PreToolUse") {
      state.gates[cat] = { status: "running", at: nowIso };
      addLog(state, nowIso, guest, `${label} is running ${lower(gateLabel)}`);
    } else if (kind === "PostToolUse" || kind === "PostToolUseFailure") {
      const ok = kind === "PostToolUse";
      state.gates[cat] = { status: ok ? "pass" : "fail", at: nowIso };
      addLog(state, nowIso, guest, `${gateLabel} ${ok ? "passed" : "failed"} (run by ${label})`);
    }
    if (state.buildings.some((b) => b.id === "proving_ground"))
      touchBuilding(state, "proving_ground", nowIso);
    return state;
  }
  if (kind !== "PreToolUse") return state;
  touchBuilding(state, visit.at, nowIso);
  if (FILE_TOOLS.has(tool)) {
    const file = visit.path ? baseName(visit.path) : "a file";
    addLog(state, nowIso, guest, `${label} is ${tool === "Read" ? "reading" : "editing"} ${file}`);
  }
  return state;
}

// ------------------------------------------------------------------ guardrail bookkeeping

function sessionRec(state, session, nowIso) {
  if (!own(state.sessions, session)) {
    state.sessions[session] = {
      costUsd: 0,
      tokens: 0,
      calls: 0,
      costPerMin: 0,
      paused: false,
      budgetUsd: null,
      hold: null,
      quietUntil: null,
      pending: [],
      lastAt: nowIso,
    };
  }
  const rec = state.sessions[session];
  if (!Array.isArray(rec.pending)) rec.pending = [];
  rec.lastAt = nowIso;
  return rec;
}

const ALERT_LABEL = { loop: "Loop", conflict: "Conflict", budget: "Budget" };

function clearAlert(v) {
  delete v.alert;
  delete v.alertReason;
  delete v.alertAt;
  delete v.alertPath;
  delete v.alertWith;
}

/** Flag a villager and, unless the session was just acknowledged, hold its guarded calls. */
function raiseAlert(state, v, kind, reason, nowIso, extra = {}) {
  const fresh = v.alert !== kind || (extra.path && v.alertPath !== extra.path);
  v.alert = kind;
  v.alertReason = String(reason).slice(0, 140);
  v.alertAt = nowIso;
  if (extra.path) v.alertPath = String(extra.path).slice(0, 200);
  else delete v.alertPath;
  if (extra.with) v.alertWith = extra.with;
  else delete v.alertWith;
  if (fresh) addLog(state, nowIso, v.name, `${ALERT_LABEL[kind] ?? "Alert"}: ${v.alertReason}`);
  const session = sessionOf(v.id);
  if (!session || kind === "budget") return;
  const rec = sessionRec(state, session, nowIso);
  const quiet = rec.quietUntil && Date.parse(nowIso) < Date.parse(rec.quietUntil);
  if (!quiet) rec.hold = { kind, reason: v.alertReason, at: nowIso };
}

function loopRec(state, id) {
  const loops = state.tracking.loops;
  if (!own(loops, id) || typeof loops[id] !== "object") loops[id] = { fails: 0, repeats: {} };
  return loops[id];
}

/** What counts as "the same call again": a file tool on one real path, or one Bash gate. */
function loopSignature(state, ev) {
  const tool = typeof ev.tool === "string" ? ev.tool : "";
  const visit = visitOf(ev);
  if (visit) {
    // Work in a neighbour village: the same file there, or the same check there.
    if (FILE_TOOLS.has(tool)) return visit.path ? `${tool}|${visit.village}/${visit.path}` : null;
    const cat = ev.bash?.category;
    const check = tool === "Bash" && cat && !BUILTIN_BASH.has(cat);
    return check ? `Bash|${visit.village}/${cat}` : null;
  }
  if (FILE_TOOLS.has(tool)) {
    const p = typeof ev.path === "string" ? ev.path : "";
    return p && p !== "(outside repo)" ? `${tool}|${p}` : null;
  }
  const cat = ev.bash?.category;
  if (tool === "Bash" && cat && own(state.gates, cat)) return `Bash|${cat}`;
  return null;
}

function resetLoop(state, v) {
  if (own(state.tracking.loops, v.id)) state.tracking.loops[v.id] = { fails: 0, repeats: {} };
  if (v.alert === "loop") clearAlert(v);
}

function trackLoop(state, v, ev, nowIso, names) {
  const kind = ev.event;
  const nowMs = Date.parse(nowIso) || 0;
  const cat = ev.bash?.category;
  const isGate = ev.tool === "Bash" && cat && own(state.gates, cat);
  if (kind === "UserPromptSubmit") {
    // A new request from the user ends the retry loop and any hold it put on the session.
    resetLoop(state, v);
    const session = sessionOf(v.id);
    const sess = own(state.sessions, session) ? state.sessions[session] : null;
    if (sess?.hold?.kind === "loop" && !sess.pending?.length) sess.hold = null;
    return;
  }
  const rec = loopRec(state, v.id);
  if (kind === "PostToolUseFailure") {
    rec.fails = (rec.fails | 0) + 1;
    if (rec.fails >= LOOP_FAIL_STREAK) {
      const what = isGate ? (names.get(cat) ?? cat) : ev.tool || "tool";
      raiseAlert(state, v, "loop", `${rec.fails} failures in a row (last: ${what})`, nowIso);
    }
    return;
  }
  if (kind === "PostToolUse") {
    rec.fails = 0;
    if (isGate) {
      rec.repeats = {};
      if (v.alert === "loop") clearAlert(v);
    }
    return;
  }
  if (kind !== "PreToolUse") return;
  if (ev.tool === "Bash" && (cat === "git_commit" || cat === "git_push")) {
    rec.repeats = {};
    if (v.alert === "loop") clearAlert(v);
    return;
  }
  const sig = loopSignature(state, ev);
  if (!sig) return;
  if (!rec.repeats || typeof rec.repeats !== "object") rec.repeats = {};
  const prev = own(rec.repeats, sig) && Array.isArray(rec.repeats[sig]) ? rec.repeats[sig] : [];
  const hits = [...prev.filter((t) => nowMs - t <= LOOP_REPEAT_WINDOW_MS), nowMs].slice(-8);
  rec.repeats[sig] = hits;
  const sigs = Object.keys(rec.repeats);
  if (sigs.length > MAX_LOOP_SIGNATURES) {
    sigs
      .sort((a, b) => (rec.repeats[a].at(-1) ?? 0) - (rec.repeats[b].at(-1) ?? 0))
      .slice(0, sigs.length - MAX_LOOP_SIGNATURES)
      .forEach((k) => delete rec.repeats[k]);
  }
  if (hits.length >= LOOP_REPEAT_COUNT) {
    const secs = Math.max(1, Math.round((nowMs - hits[0]) / 1000));
    const visitPath = visitOf(ev)?.path;
    const target = isGate
      ? (names.get(cat) ?? cat)
      : `${ev.tool} ${baseName(visitPath ?? ev.path)}`;
    raiseAlert(
      state,
      v,
      "loop",
      `${target} repeated ${hits.length}x in ${secs}s with no passing check or commit`,
      nowIso,
    );
  }
}

function trackConflict(state, v, ev, nowIso) {
  const tool = typeof ev.tool === "string" ? ev.tool : "";
  const rel = typeof ev.path === "string" ? ev.path : "";
  if (!WRITE_SET.has(tool) || !rel || rel === "(outside repo)") return;
  const session = ev.session || "x";
  const nowMs = Date.parse(nowIso) || 0;
  const writes = state.tracking.writes;
  const recent = (own(writes, rel) && Array.isArray(writes[rel]) ? writes[rel] : []).filter(
    (w) => nowMs - w.at <= CONFLICT_WINDOW_MS,
  );
  const others = recent.filter((w) => w.session !== session);
  writes[rel] = [...others, { session, villagerId: v.id, at: nowMs }].slice(-8);
  const paths = Object.keys(writes);
  if (paths.length > MAX_WRITE_PATHS) {
    paths
      .sort((a, b) => (writes[a].at(-1)?.at ?? 0) - (writes[b].at(-1)?.at ?? 0))
      .slice(0, paths.length - MAX_WRITE_PATHS)
      .forEach((k) => delete writes[k]);
  }
  const latestBySession = new Map();
  for (const w of others) latestBySession.set(w.session, w);
  const file = baseName(rel);
  for (const w of latestBySession.values()) {
    const other = state.villagers.find((x) => x.id === w.villagerId);
    const otherName = other?.name ?? "another agent";
    raiseAlert(state, v, "conflict", `${file} is also being edited by ${otherName}`, nowIso, {
      path: rel,
      with: w.villagerId,
    });
    if (other) {
      raiseAlert(state, other, "conflict", `${file} is also being edited by ${v.name}`, nowIso, {
        path: rel,
        with: v.id,
      });
    }
    addLink(state, nowIso, v.id, w.villagerId, "conflict", `Both editing ${file}`);
  }
}

function pushSample(burn, key, atMs, cost, tokens) {
  const list = own(burn, key) && Array.isArray(burn[key]) ? burn[key] : [];
  list.push([atMs, cost, tokens]);
  if (list.length > MAX_BURN_SAMPLES) list.splice(0, list.length - MAX_BURN_SAMPLES);
  burn[key] = list;
}

/** Spend per minute over the rolling window (at least one minute, so one call reads as its cost). */
function rateOf(samples, nowMs) {
  const live = samples.filter(([t]) => nowMs - t <= BURN_WINDOW_MS);
  if (live.length === 0) return { live, costPerMin: 0, tokensPerMin: 0 };
  const oldest = live.reduce((m, [t]) => Math.min(m, t), Infinity);
  const minutes = Math.max(1, (nowMs - oldest) / 60_000);
  const cost = live.reduce((s, x) => s + x[1], 0);
  const toks = live.reduce((s, x) => s + x[2], 0);
  return {
    live,
    costPerMin: Math.round((cost / minutes) * 1e4) / 1e4,
    tokensPerMin: Math.round(toks / minutes),
  };
}

function refreshBurn(state, nowMs) {
  const burn = state.tracking.burn;
  const rates = new Map();
  for (const key of Object.keys(burn)) {
    const r = rateOf(Array.isArray(burn[key]) ? burn[key] : [], nowMs);
    if (r.live.length === 0) delete burn[key];
    else {
      burn[key] = r.live;
      rates.set(key, r);
    }
  }
  const global = rates.get("*");
  state.metrics.costPerMin = global?.costPerMin ?? 0;
  state.metrics.tokensPerMin = global?.tokensPerMin ?? 0;
  for (const [session, rec] of Object.entries(state.sessions)) {
    rec.costPerMin = rates.get(`s:${session}`)?.costPerMin ?? 0;
  }
  for (const v of state.villagers) {
    const r = rates.get(`v:${v.id}`);
    if (r) v.costPerMin = r.costPerMin;
    else if (v.costPerMin) v.costPerMin = 0;
  }
}

function applyUsage(state, v, ev, nowIso) {
  const session = ev.session || "x";
  const rec = sessionRec(state, session, nowIso);
  const raw = ev.usage;
  if (raw && typeof raw === "object") {
    const u = {
      model: typeof raw.model === "string" && raw.model ? raw.model : null,
      inputTokens: tokenCount(raw.inputTokens),
      outputTokens: tokenCount(raw.outputTokens),
      cacheReadTokens: tokenCount(raw.cacheReadTokens),
      cacheWriteTokens: tokenCount(raw.cacheWriteTokens),
      costUsd: typeof raw.costUsd === "number" && raw.costUsd >= 0 ? raw.costUsd : null,
    };
    const estimate = u.costUsd ?? estimateCostUsd(u.model, u);
    const cost = estimate ?? 0;
    const tokens = u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens;
    const m = state.metrics;
    m.costUsd = roundUsd(m.costUsd + cost);
    m.tokens += tokens;
    m.inputTokens += u.inputTokens;
    m.outputTokens += u.outputTokens;
    m.cacheReadTokens += u.cacheReadTokens;
    m.cacheWriteTokens += u.cacheWriteTokens;
    m.calls += 1;
    if (estimate === null) m.unpricedCalls += 1;
    rec.costUsd = roundUsd(rec.costUsd + cost);
    rec.tokens += tokens;
    rec.calls += 1;
    const prev = v.usage ?? { costUsd: 0, tokens: 0, calls: 0, model: null };
    v.usage = {
      costUsd: roundUsd(prev.costUsd + cost),
      tokens: prev.tokens + tokens,
      calls: prev.calls + 1,
      model: u.model ?? prev.model ?? null,
    };
    const b = state.buildings.find((x) => x.id === v.at);
    if (b) {
      b.costUsd = roundUsd((b.costUsd || 0) + cost);
      b.tokens = (b.tokens || 0) + tokens;
    }
    const atMs = Date.parse(nowIso) || 0;
    const burn = state.tracking.burn;
    pushSample(burn, "*", atMs, cost, tokens);
    pushSample(burn, `s:${session}`, atMs, cost, tokens);
    pushSample(burn, `v:${v.id}`, atMs, cost, tokens);
    if (typeof rec.budgetUsd === "number" && rec.costUsd >= rec.budgetUsd) {
      raiseAlert(
        state,
        v,
        "budget",
        `Budget cap ${usd(rec.budgetUsd)} reached (${usd(rec.costUsd)} spent)`,
        nowIso,
      );
    }
  }
  if (ev.alert === "budget") {
    raiseAlert(state, v, "budget", "Usage proxy stopped API calls: budget cap reached", nowIso);
  } else if (ev.alert === "loop") {
    raiseAlert(state, v, "loop", "Usage proxy stopped a runaway burst of API calls", nowIso);
  }
}

/**
 * Should a guarded tool call in this session wait for the user?
 * @returns {{ hold: boolean, kind: string | null, reason: string | null }}
 */
export function gateDecision(state, session) {
  const rec = own(state?.sessions, session) ? state.sessions[session] : null;
  if (!rec) return { hold: false, kind: null, reason: null };
  if (rec.paused) return { hold: true, kind: "paused", reason: "Paused from Agent Village" };
  if (typeof rec.budgetUsd === "number" && rec.costUsd >= rec.budgetUsd) {
    return {
      hold: true,
      kind: "budget",
      reason: `Budget cap ${usd(rec.budgetUsd)} reached (${usd(rec.costUsd)} spent)`,
    };
  }
  if (rec.hold) return { hold: true, kind: rec.hold.kind, reason: rec.hold.reason };
  return { hold: false, kind: null, reason: null };
}

/** A tool call that is waiting for Approve / Block, or null. */
export function pendingCall(state, session, callId) {
  const rec = own(state?.sessions, session) ? state.sessions[session] : null;
  return rec?.pending?.find((p) => p.callId === callId) ?? null;
}

function holdIfNeeded(state, v, ev, nowIso) {
  const callId = ev.control?.callId;
  if (!ev.control?.gatePending || !callId) return;
  const session = ev.session || "x";
  const decision = gateDecision(state, session);
  if (!decision.hold) return;
  const rec = sessionRec(state, session, nowIso);
  // A call held while working next door names the neighbour's file, not "(outside repo)".
  const file = visitOf(ev)?.path ?? (typeof ev.path === "string" ? ev.path : "");
  const what = file ? baseName(file) : ev.bash?.category ? String(ev.bash.category) : "";
  const waitMs = Math.min(ev.control.waitMs ?? PENDING_TTL_MS, PENDING_TTL_MS);
  rec.pending = [
    ...rec.pending.filter((p) => p.callId !== callId),
    {
      callId,
      villagerId: v.id,
      tool: String(ev.tool ?? "tool").slice(0, 40),
      target: what.slice(0, 80),
      kind: decision.kind,
      reason: decision.reason,
      at: nowIso,
      until: new Date((Date.parse(nowIso) || 0) + waitMs).toISOString(),
    },
  ].slice(-MAX_PENDING);
  v.status = "waiting";
  v.activity = `Waiting for approval: ${ev.tool ?? "tool"}${what ? ` ${what}` : ""}`.slice(0, 100);
  addLog(state, nowIso, v.name, `${v.name} is waiting for your approval (${decision.kind})`);
  addLink(state, nowIso, v.id, FOUNDER_ID, "question", `Approve ${ev.tool ?? "tool call"}?`);
}

/** Rebuild the banner list from villager alerts and waiting approvals. */
function deriveAlerts(state) {
  const out = [];
  const byKey = new Map();
  for (const v of state.villagers) {
    if (!v.alert) continue;
    const key =
      v.alert === "conflict" && v.alertPath ? `conflict|${v.alertPath}` : `${v.alert}|${v.id}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.villagers.push(v.id);
      existing.names.push(v.name);
      if (v.alertAt > existing.at) existing.at = v.alertAt;
      continue;
    }
    const entry = {
      id: key,
      kind: v.alert,
      villagers: [v.id],
      names: [v.name],
      reason:
        v.alert === "conflict" && v.alertPath
          ? `Parallel edits on ${v.alertPath}`
          : (v.alertReason ?? ""),
      at: v.alertAt ?? state.updatedAt,
      ...(v.alertPath ? { path: v.alertPath } : {}),
    };
    byKey.set(key, entry);
    out.push(entry);
  }
  for (const [session, rec] of Object.entries(state.sessions)) {
    if (!rec.pending?.length) continue;
    const ids = [...new Set(rec.pending.map((p) => p.villagerId))];
    const names = ids.map((id) => state.villagers.find((x) => x.id === id)?.name ?? id);
    const first = rec.pending[0];
    out.push({
      id: `approval|${session}`,
      kind: "approval",
      session,
      villagers: ids,
      names,
      reason: `${rec.pending.length} tool ${rec.pending.length === 1 ? "call is" : "calls are"} waiting for approval (${first.kind})`,
      at: rec.pending.at(-1).at,
    });
  }
  state.alerts = out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, MAX_ALERTS);
}

// ------------------------------------------------------------------ reducer

/** Apply one sanitised hook or live builder event. Returns a new state. */
export function applyEvent(prev, ev, nowIso, config = DEFAULT_CONFIG) {
  const state = structuredClone(prev);
  state.updatedAt = nowIso;
  if (!ev || typeof ev !== "object") return state;
  ensureGuardState(state);
  const kind = ev.event;
  const names = gateNameMap(config, state);
  // Set by the server when the robot works in a neighbour village (see `visitFor`).
  const visit = visitOf(ev);

  if (kind === "SessionEnd" && visit) {
    // A linked session that ended over in the neighbour village: its robots fly home, and the
    // session here carries on.
    const session = ev.session || "x";
    for (const v of state.villagers) {
      if (sessionOf(v.id) === session && v.visit?.village === visit.village)
        endVisit(state, v, nowIso);
    }
    return state;
  }

  if (kind === "SessionEnd") {
    const session = ev.session || "x";
    const provKey = typeof ev.provider === "string" ? ev.provider.toLowerCase() : "";
    const mainId = mainVillagerId(session, provKey);
    const lead = state.villagers.find((v) => v.id === mainId);
    const gone = state.villagers.filter(
      (v) => v.id === mainId || v.id.startsWith(`sub:${session}:`),
    );
    state.villagers = state.villagers.filter((v) => !gone.includes(v));
    for (const v of gone) {
      delete state.tracking.loops[v.id];
      delete state.tracking.burn[`v:${v.id}`];
      delete state.tracking.files[v.id];
    }
    // A finished session no longer edits anything: its writes cannot start new conflicts, and a
    // conflict with one of its robots ends unless another live session still writes that file.
    const writes = state.tracking.writes;
    for (const [rel, list] of Object.entries(writes)) {
      const keep = (Array.isArray(list) ? list : []).filter((w) => w.session !== session);
      if (keep.length) writes[rel] = keep;
      else delete writes[rel];
    }
    const goneIds = new Set(gone.map((v) => v.id));
    for (const v of state.villagers) {
      if (v.alert !== "conflict" || !goneIds.has(v.alertWith)) continue;
      const mine = sessionOf(v.id);
      const others = (own(writes, v.alertPath) ? writes[v.alertPath] : []).filter(
        (w) => w.session !== mine && state.villagers.some((x) => x.id === w.villagerId),
      );
      if (others.length) v.alertWith = others[others.length - 1].villagerId;
      else clearAlert(v);
    }
    if (own(state.sessions, session) && !state.villagers.some((v) => sessionOf(v.id) === session)) {
      delete state.sessions[session];
      delete state.tracking.burn[`s:${session}`];
    }
    if (lead) addLog(state, nowIso, lead.name, `${lead.name} finished the session`);
    refreshBurn(state, Date.parse(nowIso) || 0);
    deriveAlerts(state);
    return state;
  }

  const v = villagerFor(state, ev, nowIso);
  const isSub = v.role === "subagent";
  if (ev.owner && typeof ev.owner === "object" && ev.owner.id) {
    v.owner = { id: String(ev.owner.id), name: String(ev.owner.name ?? ev.owner.id) };
  }
  sessionRec(state, ev.session || "x", nowIso);
  const flew =
    visit && kind !== "Stop" && kind !== "SubagentStop" ? beginVisit(v, visit, nowIso) : false;

  switch (kind) {
    case "SessionStart":
      v.status = "working";
      if (visit) {
        v.activity = `Working in ${visit.name}`;
        break;
      }
      v.activity = "Getting started";
      addLog(state, nowIso, v.name, `${v.name} arrived in the village`);
      if (!isSub) addLink(state, nowIso, FOUNDER_ID, v.id, "handoff", "Joined the team");
      break;
    case "SubagentStart":
      v.status = "working";
      v.at = fallbackBuildingId(state);
      v.activity = "Just arrived";
      addLog(state, nowIso, v.name, `${v.name} joined to help`);
      addLink(state, nowIso, managerOf(state, v), v.id, "handoff", `Assigned: ${v.name}`);
      break;
    case "SubagentStop":
      endVisit(state, v, nowIso);
      v.status = "done";
      v.activity = "Finished";
      addLog(state, nowIso, v.name, `${v.name} finished`);
      addLink(state, nowIso, v.id, managerOf(state, v), "done", "Finished and reported back");
      break;
    case "UserPromptSubmit":
      if (!isSub) {
        v.status = "working";
        v.activity = "Thinking about your request";
        addLink(state, nowIso, FOUNDER_ID, v.id, "handoff", "New request from you");
      }
      break;
    case "Stop":
      if (!isSub) {
        // Its turn is over: a robot working in a neighbour village flies home to wait for you.
        endVisit(state, v, nowIso);
        v.status = "waiting";
        v.activity = "Waiting for you";
        addLink(state, nowIso, v.id, FOUNDER_ID, "question", "Waiting for your input");
      }
      break;
    case "PreCompact":
      v.activity = "Tidying up notes";
      break;
    case "PreToolUse":
      if (visit) onVisitTool(state, v, ev, visit, flew, nowIso, names);
      else onPreTool(state, v, ev, nowIso, config, names);
      break;
    case "PostToolUse":
    case "PostToolUseFailure": {
      const cat = ev.bash?.category;
      // A check run in a neighbour village is that village's result, not this one's.
      if (!visit && ev.tool === "Bash" && cat && Object.hasOwn(state.gates, cat)) {
        const ok = kind === "PostToolUse";
        state.gates[cat] = { status: ok ? "pass" : "fail", at: nowIso };
        const gateLabel = names.get(cat) ?? cat;
        addLog(state, nowIso, v.name, `${gateLabel} ${ok ? "passed" : "failed"}`);
        if (!ok)
          addLink(state, nowIso, v.id, managerOf(state, v), "blocker", `${gateLabel} failed`);
        else if (isSub)
          addLink(state, nowIso, v.id, managerOf(state, v), "done", `${gateLabel} passed`);
        touchBuilding(state, "proving_ground", nowIso);
      }
      break;
    }
    default:
      // "Usage" (and anything else valid) only updates metrics below.
      break;
  }

  if (flew && kind !== "PreToolUse")
    addLog(state, nowIso, v.name, `${v.name} flew to ${visit.name}`);

  trackLoop(state, v, ev, nowIso, names);
  if (kind === "PreToolUse" && !visit) trackConflict(state, v, ev, nowIso);
  if (ev.usage || ev.alert) applyUsage(state, v, ev, nowIso);
  if (kind === "PreToolUse") holdIfNeeded(state, v, ev, nowIso);
  refreshBurn(state, Date.parse(nowIso) || 0);
  deriveAlerts(state);
  return state;
}

function onPreTool(state, v, ev, nowIso, config, names) {
  const tool = typeof ev.tool === "string" ? ev.tool : "";
  const buildings = config?.buildings ?? DEFAULT_CONFIG.buildings;
  if (FILE_TOOLS.has(tool)) {
    // Back to work on its own village's files: a visiting robot flies home first.
    endVisit(state, v, nowIso);
    const rel = typeof ev.path === "string" ? ev.path : "";
    const outside = rel === "(outside repo)" || !rel;
    const at = outside ? fallbackBuildingId(state) : classifyPath(rel, buildings);
    const reading = tool === "Read";
    const file = outside ? "a file outside the repo" : baseName(rel);
    v.at = at;
    v.activity = `${reading ? "Reading" : "Editing"} ${file}`;
    // Its active file: the context a command sent to this robot is scoped to (server side only).
    if (outside) delete state.tracking.files[v.id];
    else state.tracking.files[v.id] = { path: rel.slice(0, 200) };
    const b = state.buildings.find((x) => x.id === at);
    if (b?.lastBy && b.lastBy !== v.id && b.lastActivityAt) {
      const other = state.villagers.find((x) => x.id === b.lastBy && x.status !== "done");
      if (other && Date.parse(nowIso) - Date.parse(b.lastActivityAt) <= SYNC_WINDOW_MS) {
        addLink(state, nowIso, v.id, other.id, "note", `Syncing on ${b.name}`);
      }
    }
    touchBuilding(state, at, nowIso);
    if (b) b.lastBy = v.id;
    addLog(state, nowIso, v.name, `${v.name} is ${lower(v.activity)}`);
    return;
  }
  if (tool === "Bash") {
    const cat = ev.bash?.category ?? "other";
    if (Object.hasOwn(state.gates, cat)) {
      endVisit(state, v, nowIso);
      const gateLabel = names.get(cat) ?? cat;
      v.at = state.buildings.some((b) => b.id === "proving_ground")
        ? "proving_ground"
        : fallbackBuildingId(state);
      v.activity = `Running ${lower(gateLabel)}`;
      state.gates[cat] = { status: "running", at: nowIso };
      touchBuilding(state, v.at, nowIso);
    } else if (cat === "git_commit" || cat === "git_push") {
      endVisit(state, v, nowIso);
      v.at = state.buildings.some((b) => b.id === "gatehouse")
        ? "gatehouse"
        : fallbackBuildingId(state);
      v.activity = cat === "git_commit" ? "Committing changes" : "Pushing changes";
      touchBuilding(state, v.at, nowIso);
    } else if (cat === "git_other") {
      v.activity = "Checking git";
    } else {
      v.activity = "Running a command";
    }
    addLog(state, nowIso, v.name, `${v.name} is ${lower(v.activity)}`);
    return;
  }
  if (tool === "Grep" || tool === "Glob") {
    v.activity = "Searching the code";
    return;
  }
  v.activity = tool === "Task" || tool === "Agent" ? "Handing out work" : "Working";
}

/**
 * Apply a Pause / Resume / Approve / Block / Budget command from the UI to one session.
 * Returns the new state and the guarded calls it resolved (for hooks polling /control/decision).
 * @param {any} prev
 * @param {{ session: string, action: string, budgetUsd?: number | null, callId?: string }} cmd
 * @param {string} nowIso
 */
export function applyControl(prev, cmd, nowIso) {
  if (!own(prev?.sessions, cmd?.session)) {
    return { state: prev, resolved: [], error: "unknown_session" };
  }
  const state = structuredClone(prev);
  ensureGuardState(state);
  state.updatedAt = nowIso;
  const { session, action, callId } = cmd;
  const rec = sessionRec(state, session, nowIso);
  const nowMs = Date.parse(nowIso) || 0;
  const members = state.villagers.filter((v) => sessionOf(v.id) === session);
  const who = members.find((v) => v.role !== "subagent") ?? members[0];
  const label = who?.name ?? "Session";
  /** @type {Array<{ callId: string, decision: "approve" | "block", reason: string }>} */
  const resolved = [];
  /** Resolve the named call (or every waiting call when `only` is null). */
  const resolve = (decision, reason, only = callId ?? null) => {
    const keep = [];
    for (const p of rec.pending) {
      if (only && p.callId !== only) keep.push(p);
      else resolved.push({ callId: p.callId, decision, reason });
    }
    rec.pending = keep;
  };
  const acknowledge = () => {
    rec.hold = null;
    rec.quietUntil = new Date(nowMs + ACK_QUIET_MS).toISOString();
    for (const v of members) resetLoop(state, v);
  };

  if (cmd.budgetUsd !== undefined) {
    rec.budgetUsd = cmd.budgetUsd;
    if (cmd.budgetUsd === null || rec.costUsd < cmd.budgetUsd) {
      for (const v of members) if (v.alert === "budget") clearAlert(v);
    }
  }
  switch (action) {
    case "pause":
      rec.paused = true;
      addLog(state, nowIso, "You", `Paused ${label}`);
      addLink(state, nowIso, FOUNDER_ID, who?.id, "blocker", "Paused by you");
      break;
    case "resume":
      rec.paused = false;
      acknowledge();
      resolve("approve", "Resumed from Agent Village");
      addLog(state, nowIso, "You", `Resumed ${label}`);
      addLink(state, nowIso, FOUNDER_ID, who?.id, "handoff", "Resumed by you");
      break;
    case "approve":
      acknowledge();
      resolve("approve", "Approved from Agent Village");
      addLog(state, nowIso, "You", `Approved ${label}'s next step`);
      addLink(state, nowIso, FOUNDER_ID, who?.id, "answer", "Approved");
      break;
    case "block":
      resolve("block", "the user pressed Block in Agent Village");
      addLog(state, nowIso, "You", `Blocked ${label}'s tool call`);
      addLink(state, nowIso, FOUNDER_ID, who?.id, "blocker", "Blocked by you");
      break;
    case "budget":
      addLog(
        state,
        nowIso,
        "You",
        cmd.budgetUsd === null
          ? `Removed ${label}'s budget cap`
          : `Set ${label}'s budget cap to ${usd(cmd.budgetUsd)}`,
      );
      break;
    default:
      break;
  }
  // Calls only wait while something holds the session: once nothing does (approved, resumed,
  // budget raised), every waiting call in it may continue.
  if (action !== "block" && rec.pending.length && !gateDecision(state, session).hold) {
    resolve(
      "approve",
      action === "budget" ? "Budget cap raised from Agent Village" : "Released from Agent Village",
      null,
    );
  }
  if (resolved.length && rec.pending.length === 0) {
    for (const v of members) {
      if (v.status === "waiting" && String(v.activity).startsWith("Waiting for approval")) {
        v.status = "working";
        v.activity = resolved.at(-1).decision === "approve" ? "Approved, continuing" : "Blocked";
      }
    }
  }
  deriveAlerts(state);
  return { state, resolved };
}

/**
 * Record a command you sent from the Command Composer. Only who and what happened: the command's
 * text never enters the village state, its log or the stream.
 *  - `run`: you started a new agent run (`who` names the robot it brings in)
 *  - `run_alive`: that run's process is still going (keeps a run without hooks on the map)
 *  - `run_error`: the run's process ended with a non-zero exit `code` (or a `signal`)
 *  - `note_queued` / `note_delivered` / `note_expired`: a steering note for lead agent `villager`
 *    was queued, handed over at its next step, or dropped unread. (How many wait is not kept
 *    here: the server counts its note queue when it publishes the state.)
 * @param {any} prev
 * @param {{ kind: string, villager?: string, who?: string, code?: number | null, signal?: string | null }} cmd
 * @param {string} nowIso
 */
export function noteCommand(prev, cmd, nowIso) {
  const state = structuredClone(prev);
  ensureGuardState(state);
  const who = capName(cmd?.who || "the agent");
  const v = state.villagers.find((x) => x.id === cmd?.villager) ?? null;
  switch (cmd?.kind) {
    case "run":
      state.updatedAt = nowIso;
      addLog(state, nowIso, "You", `You sent ${who} a new task`);
      if (v) addLink(state, nowIso, FOUNDER_ID, v.id, "handoff", "New task from you");
      break;
    case "run_alive":
      // No state.updatedAt bump: this only keeps a silent run from being cleared as stale.
      if (v && v.status !== "done") {
        v.lastSeenAt = nowIso;
        if (v.status === "idle") v.status = "working";
      }
      break;
    case "run_error": {
      state.updatedAt = nowIso;
      const how = cmd.signal ? `was stopped (${String(cmd.signal).slice(0, 12)})` : null;
      const code = Number.isInteger(cmd.code) ? cmd.code : null;
      addLog(
        state,
        nowIso,
        who,
        `${who}'s task ${how ?? `stopped with an error${code === null ? "" : ` (exit ${code})`}`}`,
      );
      break;
    }
    case "note_queued":
      state.updatedAt = nowIso;
      addLog(state, nowIso, "You", `You left a note for ${who}`);
      if (v) addLink(state, nowIso, FOUNDER_ID, v.id, "handoff", "Note from you");
      break;
    case "note_delivered":
      state.updatedAt = nowIso;
      addLog(state, nowIso, who, `${who} picked up your note`);
      break;
    case "note_expired":
      state.updatedAt = nowIso;
      addLog(state, nowIso, who, `Your note for ${who} expired before it was picked up`);
      break;
    default:
      break;
  }
  return state;
}

export function prune(prev, nowIso) {
  const state = structuredClone(prev);
  ensureGuardState(state);
  const now = Date.parse(nowIso);
  for (const b of state.buildings) {
    if (b.active && (!b.lastActivityAt || now - Date.parse(b.lastActivityAt) > BUILDING_IDLE_MS))
      b.active = false;
  }
  state.villagers = state.villagers.filter((v) => {
    if (isCommitVillager(v)) return true;
    const age = now - Date.parse(v.lastSeenAt);
    if (v.status === "done") return age <= DONE_REMOVE_MS;
    return age <= STALE_REMOVE_MS;
  });
  for (const v of state.villagers) {
    if (
      !isCommitVillager(v) &&
      v.status === "working" &&
      now - Date.parse(v.lastSeenAt) > STALE_IDLE_MS
    )
      v.status = "idle";
    // No work over in the neighbour village for a while: the visitor flies home.
    if (v.visit && !(now - Date.parse(v.visit.lastAt) <= VISIT_TTL_MS)) endVisit(state, v, nowIso);
  }
  if (Array.isArray(state.links)) {
    state.links = state.links.filter((l) => now - Date.parse(l.at) <= LINK_TTL_MS);
  }
  pruneGuardrails(state, now);
  return state;
}

function pruneGuardrails(state, now) {
  const { tracking } = state;
  const ids = new Set(state.villagers.map((v) => v.id));
  for (const [rel, list] of Object.entries(tracking.writes)) {
    const keep = (Array.isArray(list) ? list : []).filter((w) => now - w.at <= CONFLICT_WINDOW_MS);
    if (keep.length) tracking.writes[rel] = keep;
    else delete tracking.writes[rel];
  }
  for (const [id, rec] of Object.entries(tracking.loops)) {
    if (!ids.has(id)) {
      delete tracking.loops[id];
      continue;
    }
    for (const [sig, hits] of Object.entries(rec.repeats ?? {})) {
      const keep = (Array.isArray(hits) ? hits : []).filter(
        (t) => now - t <= LOOP_REPEAT_WINDOW_MS,
      );
      if (keep.length) rec.repeats[sig] = keep;
      else delete rec.repeats[sig];
    }
  }
  for (const v of state.villagers) {
    if (!v.alert) continue;
    const age = now - Date.parse(v.alertAt ?? "");
    if (v.alert === "budget") {
      const rec = own(state.sessions, sessionOf(v.id)) ? state.sessions[sessionOf(v.id)] : null;
      const over = rec && typeof rec.budgetUsd === "number" && rec.costUsd >= rec.budgetUsd;
      if (!over && !(age <= ALERT_TTL_MS)) clearAlert(v);
    } else if (!(age <= (v.alert === "conflict" ? CONFLICT_WINDOW_MS : ALERT_TTL_MS))) {
      clearAlert(v);
    }
  }
  for (const [session, rec] of Object.entries(state.sessions)) {
    const members = state.villagers.filter((v) => sessionOf(v.id) === session);
    // A waiting call expires when its hook stops waiting (`until`), so the UI never offers to approve
    // a call nobody is waiting on.
    rec.pending = (rec.pending ?? []).filter((p) => {
      const until = Date.parse(p.until ?? "");
      return Number.isFinite(until) ? now <= until : now - Date.parse(p.at) <= PENDING_TTL_MS;
    });
    for (const v of members) {
      const asking =
        v.status === "waiting" && String(v.activity).startsWith("Waiting for approval");
      if (asking && !rec.pending.some((p) => p.villagerId === v.id)) {
        v.activity = "Approval request expired";
      }
    }
    // A loop / conflict hold lasts while its alert is up, or while calls still wait on it.
    if (rec.hold && rec.pending.length === 0 && !members.some((v) => v.alert === rec.hold.kind)) {
      rec.hold = null;
    }
    if (rec.quietUntil && now >= Date.parse(rec.quietUntil)) rec.quietUntil = null;
    const idle = !(now - Date.parse(rec.lastAt) <= STALE_REMOVE_MS);
    if (members.length === 0 && rec.pending.length === 0 && idle) {
      delete state.sessions[session];
      delete tracking.burn[`s:${session}`];
    }
  }
  for (const key of Object.keys(tracking.burn)) {
    if (key.startsWith("v:") && !ids.has(key.slice(2))) delete tracking.burn[key];
  }
  for (const id of Object.keys(tracking.files)) if (!ids.has(id)) delete tracking.files[id];
  refreshBurn(state, now);
  deriveAlerts(state);
}

function signatureRole(sigId) {
  if (sigId === "antigravity") return "antigravity";
  if (PROVIDER_META[sigId]) return PROVIDER_META[sigId].role;
  return "commit";
}

/**
 * Merge repo-scan results: task counts, git info, commit-signature villagers, and live dirty-file highlights.
 */
export function applyRepoScan(
  prev,
  scan,
  nowIso = new Date().toISOString(),
  config = DEFAULT_CONFIG,
) {
  const state = structuredClone(prev);
  for (const b of state.buildings) {
    const t = scan.tasks?.[b.id];
    if (t) {
      b.tasks = {
        done: t.done | 0,
        review: t.review | 0,
        inProgress: t.inProgress | 0,
        todo: t.todo | 0,
      };
    }
  }
  for (const buildingId of scan.activeBuildings ?? []) {
    touchBuilding(state, buildingId, nowIso);
  }
  state.git = {
    branch: scan.branch ?? null,
    ahead: scan.ahead | 0,
    behind: scan.behind | 0,
    recent: (scan.recent ?? []).slice(0, 20),
  };

  const sigs = (config?.commitSignatures ?? DEFAULT_COMMIT_SIGNATURES).filter((s) => s.villager);
  const now = Date.parse(nowIso);
  const gatehouseId = state.buildings.some((b) => b.id === "gatehouse")
    ? "gatehouse"
    : fallbackBuildingId(state);

  for (const sig of sigs) {
    const villagerId = sig.id === "antigravity" ? "ag:1" : `sig:${sig.id}`;
    const role = signatureRole(sig.id);
    const latest = state.git.recent.find((r) => r.by === sig.id);
    const iso =
      scan.newestBySignature?.[sig.id] ??
      (sig.id === "antigravity" ? scan.newestAntigravityAt : null);
    const when = iso ? Date.parse(iso) : NaN;
    let existing = state.villagers.find((v) => v.id === villagerId);
    const fresh = latest && Number.isFinite(when) && now - when <= COMMIT_VILLAGER_WINDOW_MS;

    if (fresh) {
      if (!existing) {
        existing = {
          id: villagerId,
          name: sig.name,
          role,
          provider: sig.id,
          agentType: null,
          at: gatehouseId,
          activity: "",
          status: "idle",
          lastSeenAt: nowIso,
        };
        state.villagers.push(existing);
      }
      existing.name = sig.name;
      existing.role = role;
      existing.at = gatehouseId;
      let cleaned = latest.subject;
      for (const pat of sig.patterns ?? [sig.pattern]) {
        cleaned = cleaned.split(pat).join(" ");
      }
      cleaned = cleaned.replace(/\s+/g, " ").trim();
      existing.activity = `Committed: ${cleaned}`.slice(0, 100);
      existing.status = now - when <= 10 * 60_000 ? "working" : "waiting";
      existing.lastSeenAt = new Date(when).toISOString();
    } else if (existing) {
      existing.status = "idle";
    }
  }

  enforceVillagerCap(state);
  return state;
}
