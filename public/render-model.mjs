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

export function truncate(text, max) {
  const value = String(text ?? "");
  if (max < 1) return "";
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

export function labelForConnection(mode, demo = false) {
  if (mode === "live" && demo) return CONNECTION_LABEL.liveDemo;
  return Object.hasOwn(CONNECTION_LABEL, mode)
    ? CONNECTION_LABEL[mode]
    : CONNECTION_LABEL.connecting;
}

export function commitByLabel(by, labels = {}) {
  if (labels && typeof labels === "object" && Object.hasOwn(labels, by)) return labels[by];
  if (Object.hasOwn(DEFAULT_BY_LABEL, by)) return DEFAULT_BY_LABEL[by];
  return "Other";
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
