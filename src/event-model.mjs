// Config-driven state reducer for Agent Village. Pure: no I/O, no clock (callers pass `nowIso`).
// Supports all AI builders (Claude Code, ChatGPT/Codex, Gemini, Antigravity, Cursor, Copilot, Aider, Local LLM).
import { DEFAULT_COMMIT_SIGNATURES, DEFAULT_CONFIG } from "./config.mjs";
import { STATE_VERSION } from "./contract.mjs";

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

const FILE_TOOLS = new Set(["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"]);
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
    })),
    villagers: [],
    gates: Object.fromEntries(gates.map((g) => [g.id, { status: "unknown", at: null }])),
    gateMeta: gates.map((g) => ({ id: g.id, name: g.name })),
    commitLabels: Object.fromEntries(commitSigs.map((s) => [s.id, s.name])),
    git: { branch: null, ahead: 0, behind: 0, recent: [] },
    log: [],
    links: [],
  };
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
  const session = ev.session || "x";
  const isSub = typeof ev.agentId === "string" && ev.agentId.length > 0;
  const provKey = typeof ev.provider === "string" ? ev.provider.toLowerCase() : "";
  const prov = PROVIDER_META[provKey];
  const id = isSub
    ? `sub:${session}:${ev.agentId}`
    : provKey && provKey !== "claude" && provKey !== "claude-code" && provKey !== "lead"
      ? `agent:${provKey}:${session}`
      : `lead:${session}`;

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

/** Apply one sanitised hook or live builder event. Returns a new state. */
export function applyEvent(prev, ev, nowIso, config = DEFAULT_CONFIG) {
  const state = structuredClone(prev);
  state.updatedAt = nowIso;
  if (!ev || typeof ev !== "object") return state;
  const kind = ev.event;
  const names = gateNameMap(config, state);

  if (kind === "SessionEnd") {
    const session = ev.session || "x";
    const provKey = typeof ev.provider === "string" ? ev.provider.toLowerCase() : "";
    const mainId =
      provKey && provKey !== "claude" && provKey !== "claude-code" && provKey !== "lead"
        ? `agent:${provKey}:${session}`
        : `lead:${session}`;
    const lead = state.villagers.find((v) => v.id === mainId);
    state.villagers = state.villagers.filter(
      (v) => v.id !== mainId && !v.id.startsWith(`sub:${session}:`),
    );
    if (lead) addLog(state, nowIso, lead.name, `${lead.name} finished the session`);
    return state;
  }

  const v = villagerFor(state, ev, nowIso);
  const isSub = v.role === "subagent";

  switch (kind) {
    case "SessionStart":
      v.status = "working";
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
        v.status = "waiting";
        v.activity = "Waiting for you";
        addLink(state, nowIso, v.id, FOUNDER_ID, "question", "Waiting for your input");
      }
      break;
    case "PreCompact":
      v.activity = "Tidying up notes";
      break;
    case "PreToolUse":
      onPreTool(state, v, ev, nowIso, config, names);
      break;
    case "PostToolUse":
    case "PostToolUseFailure": {
      const cat = ev.bash?.category;
      if (ev.tool === "Bash" && cat && Object.hasOwn(state.gates, cat)) {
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
      break;
  }
  return state;
}

function onPreTool(state, v, ev, nowIso, config, names) {
  const tool = typeof ev.tool === "string" ? ev.tool : "";
  const buildings = config?.buildings ?? DEFAULT_CONFIG.buildings;
  if (FILE_TOOLS.has(tool)) {
    const rel = typeof ev.path === "string" ? ev.path : "";
    const outside = rel === "(outside repo)" || !rel;
    const at = outside ? fallbackBuildingId(state) : classifyPath(rel, buildings);
    const reading = tool === "Read";
    const file = outside ? "a file outside the repo" : baseName(rel);
    v.at = at;
    v.activity = `${reading ? "Reading" : "Editing"} ${file}`;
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
      const gateLabel = names.get(cat) ?? cat;
      v.at = state.buildings.some((b) => b.id === "proving_ground")
        ? "proving_ground"
        : fallbackBuildingId(state);
      v.activity = `Running ${lower(gateLabel)}`;
      state.gates[cat] = { status: "running", at: nowIso };
      touchBuilding(state, v.at, nowIso);
    } else if (cat === "git_commit" || cat === "git_push") {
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

export function prune(prev, nowIso) {
  const state = structuredClone(prev);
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
  }
  if (Array.isArray(state.links)) {
    state.links = state.links.filter((l) => now - Date.parse(l.at) <= LINK_TTL_MS);
  }
  return state;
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
