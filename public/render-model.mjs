// Pure view helpers for the village page. No DOM and no network: tests import this directly.
import { TILES, fanOffset, resolveBuildingId } from "./layout.mjs";
import { themedToolLabel } from "./project-theme.mjs";

const GATE_VIEW = Object.freeze({
  pass: Object.freeze({ label: "Pass", token: "ok", shape: "circle" }),
  fail: Object.freeze({ label: "Fail", token: "stop", shape: "square" }),
  running: Object.freeze({ label: "Running", token: "warn", shape: "triangle" }),
  unknown: Object.freeze({ label: "Not run yet", token: "muted", shape: "ring" }),
});

const STATUS_VIEW = Object.freeze({
  working: Object.freeze({ label: "Working", token: "run" }),
  waiting: Object.freeze({ label: "Waiting", token: "warn" }),
  idle: Object.freeze({ label: "Idle", token: "muted" }),
  done: Object.freeze({ label: "Done", token: "ok" }),
});

const CONNECTION_LABEL = Object.freeze({
  live: "Live",
  reconnecting: "Reconnecting",
  sample: "Sample data",
  liveDemo: "Live demo",
  showcase: "Snapshot",
  showcaseDemo: "Demo snapshot",
  connecting: "Connecting",
  unavailable: "No data",
});

const DEFAULT_BY_LABEL = Object.freeze({
  "claude-code": "Claude Code",
  antigravity: "Antigravity",
  chatgpt: "ChatGPT / Codex",
  gemini: "Gemini",
  cursor: "Cursor",
  copilot: "Copilot",
  aider: "Aider",
  local: "Local LLM",
});

const PROVIDER_ROLE_LABELS = Object.freeze({
  lead: "Lead builder",
  subagent: "Subagent",
  antigravity: "Antigravity",
  chatgpt: "ChatGPT / Codex",
  gemini: "Gemini",
  cursor: "Cursor",
  copilot: "Copilot",
  aider: "Aider",
  local: "Local LLM",
});

export function buildingLevel(tasks) {
  const done = Number(tasks?.done);
  return Number.isFinite(done) && done > 0 ? Math.floor(done) : 0;
}

export function taskTotal(tasks) {
  return ["done", "review", "inProgress", "todo"].reduce((sum, key) => {
    const n = Number(tasks?.[key]);
    return sum + (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  }, 0);
}

export function taskSummary(tasks) {
  const n = (key) => {
    const value = Number(tasks?.[key]);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  };
  return `Done ${n("done")} · Review ${n("review")} · In progress ${n("inProgress")} · To do ${n("todo")}`;
}

export function gateView(gate) {
  const key = Object.hasOwn(GATE_VIEW, gate?.status) ? gate.status : "unknown";
  return { status: key, ...GATE_VIEW[key] };
}

export function gateRows(gates, names = {}) {
  return Object.entries(gates ?? {}).map(([id, gate]) => ({
    id,
    name: Object.hasOwn(names, id) ? names[id] : id,
    at: gate?.at ?? null,
    ...gateView(gate),
  }));
}

export function statusView(status) {
  return Object.hasOwn(STATUS_VIEW, status)
    ? { status, ...STATUS_VIEW[status] }
    : { status: "idle", ...STATUS_VIEW.idle };
}

export function providerRoleLabel(v) {
  if (!v) return "Builder";
  if (Object.hasOwn(PROVIDER_ROLE_LABELS, v.role)) return PROVIDER_ROLE_LABELS[v.role];
  if (v.provider && Object.hasOwn(PROVIDER_ROLE_LABELS, v.provider)) {
    return PROVIDER_ROLE_LABELS[v.provider];
  }
  return v.name || "Builder";
}

/**
 * Pick an engineering animation topic from agent type, building, and activity
 * (inspired by aitmpl.com functional categories).
 * @returns {"mechanic"|"security"|"designer"|"tester"|"ai"|"devops"|"writer"}
 */
export function topicForVillager(v) {
  const text =
    `${v?.agentType ?? ""} ${v?.name ?? ""} ${v?.at ?? ""} ${v?.activity ?? ""}`.toLowerCase();
  if (/\b(guard|guard_tower|security|auth|audit|pii|inject|redteam|shield)\b/.test(text))
    return "security";
  if (
    /\b(test|tester|qa|eval|evals|proving|proving_ground|vitest|pytest|lint|typecheck|check)\b/.test(
      text,
    )
  )
    return "tester";
  if (
    /\b(ui|web|design|designer|frontend|extension|market|market_hall|workshop|css|layout)\b/.test(
      text,
    )
  )
    return "designer";
  if (/\b(llm|rag|prompt|ai|model|local|ollama|gemini|chatgpt|codex|claude)\b/.test(text)) {
    if (/\b(git|commit|committing|push|gatehouse|deploy|release|ci|ops)\b/.test(text))
      return "devops";
    if (/\b(doc|docs|archive|plan|guide|readme|write|writing|reviewing)\b/.test(text))
      return "writer";
    if (/\b(engine|engine_house|db|sql|vault|api|backend|migration|service)\b/.test(text))
      return "mechanic";
    return "ai";
  }
  if (/\b(git|commit|committing|push|gatehouse|deploy|release|ci|ops)\b/.test(text))
    return "devops";
  if (/\b(doc|docs|archive|plan|guide|readme|research|write|writing)\b/.test(text)) return "writer";
  return "mechanic";
}

const TOPIC_TOOL_LABEL = Object.freeze({
  mechanic: "Torque wrench & arc welder",
  security: "Hex shield & laser scanner",
  designer: "Holographic UI slate & stylus",
  tester: "Oscilloscope & gauge rig",
  ai: "Neural lattice projector",
  devops: "Git crane & deploy beacon",
  writer: "Blueprint codex & quill",
});

export function toolLabelForTopic(topic, themeId) {
  if (themeId) return themedToolLabel(topic, themeId);
  return Object.hasOwn(TOPIC_TOOL_LABEL, topic)
    ? TOPIC_TOOL_LABEL[topic]
    : TOPIC_TOOL_LABEL.mechanic;
}

export function formatAgo(iso, now = Date.now()) {
  if (!iso) return "never";
  const then = Date.parse(iso);
  const nowMs =
    now instanceof Date ? now.getTime() : typeof now === "string" ? Date.parse(now) : Number(now);
  if (Number.isNaN(then) || Number.isNaN(nowMs)) return "never";
  const seconds = Math.floor((nowMs - then) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

function compareIds(a, b) {
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function villagerTargets(state, tiles = TILES) {
  const list = Array.isArray(state?.villagers)
    ? [...state.villagers].sort((a, b) => compareIds(a?.id, b?.id))
    : [];
  const groups = new Map();
  for (const villager of list) {
    const at = resolveBuildingId(villager?.at, tiles);
    if (!groups.has(at)) groups.set(at, []);
    groups.get(at).push(villager);
  }
  const out = [];
  for (const [at, members] of groups) {
    const base = tiles[at];
    if (!base) continue;
    members.forEach((villager, index) => {
      const offset = fanOffset(index, members.length);
      out.push({
        id: String(villager.id),
        at,
        col: base.col + offset.dc,
        row: base.row + offset.dr,
      });
    });
  }
  return out.sort((a, b) => compareIds(a.id, b.id));
}

/**
 * Fan offset for robots visiting from another village: the quarter next to the one the village's
 * own robots fan out into, so visitors stand beside them rather than on top of them.
 */
export function visitorOffset(index, count) {
  const own = fanOffset(index, count);
  return { dc: -own.dr, dr: own.dc };
}

/**
 * Where robots visiting a neighbour village stand: beside the building they are working on over
 * there, given in their home village's grid frame (all islands share one grid, so the neighbour's
 * cells are an offset away). Keyed `"<home village id>:<villager id>"`.
 * @param {Array<{ id: string, villagers?: any[] }>} villages
 * @param {Map<string, Record<string, {col:number,row:number}>>} tilesById each village's tiles
 * @param {Array<{ originCol: number, originRow: number }>} islands index-aligned with `villages`
 * @returns {Map<string, { col: number, row: number, space: string, at: string, village: string }>}
 */
export function visitorTargets(villages, tilesById, islands) {
  const list = Array.isArray(villages) ? villages : [];
  const index = new Map(list.map((v, i) => [v?.id, i]));
  const groups = new Map();
  for (const v of list) {
    for (const bot of v?.villagers ?? []) {
      const to = bot?.visit?.village;
      if (typeof to !== "string" || to === v.id || !index.has(to)) continue;
      const tiles = tilesById?.get(to) ?? TILES;
      const at = resolveBuildingId(bot.visit.at, tiles);
      if (!tiles[at]) continue;
      const key = `${to}:${at}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ home: v.id, id: String(bot.id), to, at, tiles });
    }
  }
  const out = new Map();
  for (const members of groups.values()) {
    members.sort((a, b) => compareIds(`${a.home}:${a.id}`, `${b.home}:${b.id}`));
    members.forEach((m, k) => {
      const tile = m.tiles[m.at];
      const off = visitorOffset(k, members.length);
      const from = islands?.[index.get(m.home)] ?? { originCol: 0, originRow: 0 };
      const there = islands?.[index.get(m.to)] ?? from;
      out.set(`${m.home}:${m.id}`, {
        col: tile.col + off.dc + (there.originCol - from.originCol),
        row: tile.row + off.dr + (there.originRow - from.originRow),
        space: m.to,
        at: m.at,
        village: m.to,
      });
    });
  }
  return out;
}

/**
 * Where a robot is, for cards and lists: the neighbour village and building it is visiting, else
 * its building (with its village's name when several villages are shown).
 * @param {any} bot a villager (its `visit` comes from the server)
 * @param {{ villageName?: string, buildingName?: string, multi?: boolean }} [opts]
 */
export function whereLabel(bot, { villageName = "", buildingName = "", multi = false } = {}) {
  const visit = bot?.visit;
  if (visit && typeof visit === "object" && visit.name) {
    return `Visiting ${visit.name} / ${visit.building || visit.at || "the square"}`;
  }
  const place = buildingName || bot?.at || "";
  return multi && villageName && place ? `${villageName} / ${place}` : place;
}

export function truncate(text, max) {
  const value = String(text ?? "");
  if (max < 1) return "";
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

export function labelForConnection(mode, demo = false) {
  if (mode === "live" && demo) return CONNECTION_LABEL.liveDemo;
  if (mode === "showcase" && demo) return CONNECTION_LABEL.showcaseDemo;
  return Object.hasOwn(CONNECTION_LABEL, mode)
    ? CONNECTION_LABEL[mode]
    : CONNECTION_LABEL.connecting;
}

/**
 * The note over a static showcase (`ultronview export`): the day its snapshot was taken (UTC), and
 * that nothing on the page reaches an agent.
 * @param {{ updatedAt?: string, demo?: boolean } | null | undefined} state
 */
export function showcaseNote(state) {
  const at = Date.parse(state?.updatedAt ?? "");
  const when = Number.isFinite(at) ? ` from ${new Date(at).toISOString().slice(0, 10)}` : "";
  const demo = state?.demo ? " The builders are scripted; task levels and git are real." : "";
  return `Read-only snapshot${when}, exported with UltronView. Nothing on this page reaches an agent.${demo}`;
}

export function commitByLabel(by, labels = {}) {
  if (labels && typeof labels === "object" && Object.hasOwn(labels, by)) return labels[by];
  if (Object.hasOwn(DEFAULT_BY_LABEL, by)) return DEFAULT_BY_LABEL[by];
  return "Other";
}

// ------------------------------------------------------------------ token burn & guardrails

/** Burn rate (USD per minute) at which a robot's heat ring and the burn pill turn amber. */
export const HIGH_BURN_USD_PER_MIN = 0.5;

const ALERT_VIEW = Object.freeze({
  loop: Object.freeze({ label: "Loop", token: "stop" }),
  conflict: Object.freeze({ label: "Conflict", token: "stop" }),
  budget: Object.freeze({ label: "Budget", token: "warn" }),
  approval: Object.freeze({ label: "Needs approval", token: "warn" }),
});

const positive = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** "$1.84", "<$0.01", "$12.3k". */
export function formatUsd(value) {
  const n = positive(value);
  if (n === 0) return "$0.00";
  if (n < 0.01) return "<$0.01";
  if (n >= 10_000) return `$${(n / 1000).toFixed(1)}k`;
  return `$${n.toFixed(2)}`;
}

/** "950", "412k", "1.2M". */
export function formatTokens(value) {
  const n = Math.floor(positive(value));
  if (n < 1000) return String(n);
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** Label and colour token for an alert kind, or null for unknown kinds. */
export function alertView(kind) {
  return Object.hasOwn(ALERT_VIEW, kind) ? { kind, ...ALERT_VIEW[kind] } : null;
}

/**
 * Heat of a robot's ground ring: "alert" (loop or conflict, flashing crimson), "high" (fast burn or a
 * budget cap hit, amber), "normal" (spending), or "none" (no usage seen).
 */
export function heatLevel(v, threshold = HIGH_BURN_USD_PER_MIN) {
  if (v?.alert === "loop" || v?.alert === "conflict") return "alert";
  if (v?.alert === "budget" || positive(v?.costPerMin) >= threshold) return "high";
  if (positive(v?.usage?.costUsd) > 0 || positive(v?.usage?.tokens) > 0) return "normal";
  return "none";
}

/** "$1.84 · $0.62/min · 412k tokens · claude-opus-5-5", or null before any usage. */
export function usageLine(v) {
  const u = v?.usage;
  if (!u || (!positive(u.costUsd) && !positive(u.tokens))) return null;
  const parts = [formatUsd(u.costUsd)];
  if (positive(v.costPerMin)) parts.push(`${formatUsd(v.costPerMin)}/min`);
  parts.push(`${formatTokens(u.tokens)} tokens`);
  if (typeof u.model === "string" && u.model) parts.push(u.model);
  return parts.join(" · ");
}

/** Header burn pill content. */
export function burnView(metrics, threshold = HIGH_BURN_USD_PER_MIN) {
  const m = metrics ?? {};
  const calls = Math.floor(positive(m.calls));
  const unpriced = Math.floor(positive(m.unpricedCalls));
  return {
    show: calls > 0 || positive(m.costUsd) > 0,
    total: formatUsd(m.costUsd),
    rate: `${formatUsd(m.costPerMin)}/min`,
    level: positive(m.costPerMin) >= threshold ? "high" : "normal",
    title:
      `${formatUsd(m.costUsd)} spent over ${calls} model ${calls === 1 ? "call" : "calls"} ` +
      `(${formatTokens(m.tokens)} tokens)` +
      (unpriced ? `, ${unpriced} at unknown prices` : "") +
      ". Burn rate is averaged over the last 5 minutes.",
  };
}

const METRIC_KEYS = [
  "costUsd",
  "tokens",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "calls",
  "unpricedCalls",
  "costPerMin",
  "tokensPerMin",
];

/** Sum the burn metrics of several villages (combined neighbour view). */
export function combinedMetrics(villages) {
  const out = Object.fromEntries(METRIC_KEYS.map((k) => [k, 0]));
  for (const v of Array.isArray(villages) ? villages : []) {
    for (const k of METRIC_KEYS) out[k] += positive(v?.metrics?.[k]);
  }
  out.costUsd = Math.round(out.costUsd * 1e8) / 1e8;
  out.costPerMin = Math.round(out.costPerMin * 1e4) / 1e4;
  return out;
}

/** Session id inside a villager id (lead:S, agent:<provider>:S, sub:S:<agent>); "" for commit robots. */
export function sessionOfId(id) {
  const parts = String(id ?? "").split(":");
  if (parts[0] === "lead") return parts.slice(1).join(":");
  if (parts[0] === "agent") return parts.slice(2).join(":");
  if (parts[0] === "sub") return parts[1] ?? "";
  return "";
}

/**
 * Pause / Resume / Approve / Block / budget controls for a builder row, or null when the robot has no
 * controllable session (subagents are controlled through their session's main agent).
 */
export function controlView(v, sessions) {
  if (!v || v.role === "subagent") return null;
  const session = sessionOfId(v.id);
  if (!session || !sessions || typeof sessions !== "object" || !Object.hasOwn(sessions, session)) {
    return null;
  }
  const rec = sessions[session] ?? {};
  const pending = Array.isArray(rec.pending) ? rec.pending : [];
  return {
    session,
    paused: Boolean(rec.paused),
    budgetUsd: typeof rec.budgetUsd === "number" ? rec.budgetUsd : null,
    costUsd: positive(rec.costUsd),
    hold: rec.hold && typeof rec.hold === "object" ? rec.hold : null,
    pending,
    canApprove: pending.length > 0 || Boolean(rec.hold),
    canBlock: pending.length > 0,
    /** Steering notes from the Command Composer that wait for this agent's next step. */
    notes: Math.max(0, Math.floor(Number(rec.notes) || 0)),
  };
}

/** Alert banner rows (newest first), each pointing at the first robot involved. */
export function alertItems(alerts, limit = 4) {
  const out = [];
  for (const a of Array.isArray(alerts) ? alerts : []) {
    const view = alertView(a?.kind);
    if (!view) continue;
    const names = Array.isArray(a.names) ? a.names.filter(Boolean) : [];
    out.push({
      id: String(a.id ?? a.kind),
      kind: a.kind,
      label: view.label,
      token: view.token,
      text: `${names.length ? names.join(" + ") : "An agent"}: ${a.reason ?? ""}`,
      villager: Array.isArray(a.villagers) && a.villagers.length ? String(a.villagers[0]) : null,
      session: typeof a.session === "string" ? a.session : null,
      villageId: typeof a.villageId === "string" ? a.villageId : null,
    });
    if (out.length >= limit) break;
  }
  return out;
}

const atOf = (a) => (typeof a?.at === "string" ? a.at : "");

/** Every village's alerts, each tagged with its village id, newest first (the banner). */
export function combinedAlerts(villages) {
  const out = [];
  for (const v of Array.isArray(villages) ? villages : []) {
    if (!v || typeof v.id !== "string") continue;
    for (const a of Array.isArray(v.alerts) ? v.alerts : []) {
      if (!a || typeof a !== "object") continue;
      out.push({ ...a, id: `${v.id}|${a.id ?? a.kind}`, villageId: v.id });
    }
  }
  // Array sort is stable, so alerts raised at the same moment keep their village order.
  return out.sort((a, b) => (atOf(a) < atOf(b) ? 1 : atOf(a) > atOf(b) ? -1 : 0));
}

/**
 * Sessions of several villages merged by id, for the combined view. One session can work in more
 * than one project: its spend adds up and its waiting calls are listed together.
 */
export function mergeSessions(villages) {
  const out = {};
  for (const v of Array.isArray(villages) ? villages : []) {
    const sessions = v?.sessions;
    if (!sessions || typeof sessions !== "object") continue;
    for (const [id, rec] of Object.entries(sessions)) {
      if (!rec || typeof rec !== "object") continue;
      const pending = Array.isArray(rec.pending) ? rec.pending : [];
      const cur = out[id];
      if (!cur) {
        out[id] = { ...rec, pending: [...pending] };
        continue;
      }
      cur.paused = Boolean(cur.paused || rec.paused);
      if (typeof cur.budgetUsd !== "number" && typeof rec.budgetUsd === "number") {
        cur.budgetUsd = rec.budgetUsd;
      }
      cur.costUsd = Math.round((positive(cur.costUsd) + positive(rec.costUsd)) * 1e8) / 1e8;
      cur.costPerMin =
        Math.round((positive(cur.costPerMin) + positive(rec.costPerMin)) * 1e4) / 1e4;
      cur.hold = cur.hold ?? rec.hold ?? null;
      cur.pending.push(...pending);
    }
  }
  return out;
}

/**
 * The scene key (`${villageId}:${villagerId}`) of a robot named by a panel row, a banner or the org
 * chart. Villager ids contain ":" themselves (`lead:S`), so a raw id is told from a full key by
 * matching the known robots, never by looking for ":". Unknown raw ids get the fallback village.
 */
export function resolveBotKey(raw, villages, fallbackVillageId = null) {
  const key = String(raw ?? "");
  const list = (Array.isArray(villages) ? villages : []).filter((v) => v && v.id !== undefined);
  for (const v of list) {
    for (const b of v.villagers ?? []) if (`${v.id}:${b?.id}` === key) return key;
  }
  const home = list.find((v) => v.id === fallbackVillageId);
  for (const v of home ? [home, ...list.filter((x) => x !== home)] : list) {
    if ((v.villagers ?? []).some((b) => String(b?.id) === key)) return `${v.id}:${key}`;
  }
  const prefix = fallbackVillageId ?? list[0]?.id;
  return prefix === undefined || prefix === null ? key : `${prefix}:${key}`;
}

/**
 * Robots joined by an edit conflict, one pair per conflict: [[keyA, keyB], ...] (keys sorted), for
 * the warning beams. Reads frame robots (`_botKey`, `conflictWith`); both robots must be on screen.
 */
export function conflictPairs(villages, limit = 6) {
  const list = Array.isArray(villages) ? villages : [];
  const known = new Set();
  for (const v of list) for (const b of v?.villagers ?? []) if (b?._botKey) known.add(b._botKey);
  const seen = new Set();
  const out = [];
  for (const v of list) {
    for (const b of v?.villagers ?? []) {
      const a = b?._botKey;
      const c = b?.conflictWith;
      if (!a || typeof c !== "string" || a === c || !known.has(c)) continue;
      const pair = a < c ? [a, c] : [c, a];
      const id = pair.join("|");
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(pair);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

const HEAT_STRENGTH = Object.freeze({ normal: 0.7, high: 0.95, alert: 1 });

/**
 * Opacity of a heat ring at time `t` (seconds): steady for "normal" and "high", a 2 Hz flash for
 * "alert" (steady under reduced motion), 0 for "none".
 */
export function heatPulse(level, t = 0, reducedMotion = false) {
  if (!Object.hasOwn(HEAT_STRENGTH, level)) return 0;
  if (level !== "alert" || reducedMotion) return HEAT_STRENGTH[level];
  return 0.3 + 0.7 * (0.5 + 0.5 * Math.cos(t * Math.PI * 4));
}

export function sortLog(log, limit = 50) {
  const valid = (Array.isArray(log) ? log : []).filter(
    (entry) => entry && !Number.isNaN(Date.parse(entry.at)),
  );
  return valid
    .map((entry, index) => ({ entry, index, time: Date.parse(entry.at) }))
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map((item) => item.entry);
}
