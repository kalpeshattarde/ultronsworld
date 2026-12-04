// Pure: derive the AI "company" (org chart) and live communication links from village state.
// Node keys match the 3D/panel bot keys: `${villageId}:${villagerId}`; plus "founder" (you),
// `team:${villageId}` (one team per project), and `ext:${agentId}` for fleet agents not in a village.

export const FOUNDER = "founder";
export const LINK_KINDS = Object.freeze([
  "handoff",
  "question",
  "answer",
  "blocker",
  "done",
  "note",
  "conflict",
]);
const LIVE_MS = 120_000;

const PROVIDER_TITLE = Object.freeze({
  lead: "Tech Lead",
  chatgpt: "Staff Engineer",
  gemini: "Staff Engineer",
  cursor: "Staff Engineer",
  copilot: "Pair Engineer",
  aider: "Pair Engineer",
  local: "Research Engineer",
  antigravity: "Release Engineer",
  commit: "Release Engineer",
});

const AGENT_TYPE_TITLE = [
  [/(ui|design|frontend|ux)/, "Product Designer"],
  [/(security|audit|auth|pentest|redteam)/, "Security Auditor"],
  [/(qa|test|eval|verif)/, "QA Engineer"],
  [/(backend|api|mechanic|server|db|data)/, "Backend Engineer"],
  [/(devops|deploy|infra|ops|release|ci)/, "DevOps Engineer"],
  [/(doc|writer|copy|content)/, "Technical Writer"],
  [/(review|critic)/, "Code Reviewer"],
  [/(plan|architect|research|explore)/, "Architect"],
];

function titleCase(text) {
  return String(text ?? "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

const slug = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Company job title for a villager (shown on org cards and robot tooltips). */
export function orgTitle(bot) {
  if (!bot) return "Agent";
  if (bot.role === "subagent") {
    const type = String(bot.agentType ?? bot.name ?? "").toLowerCase();
    for (const [re, title] of AGENT_TYPE_TITLE) if (re.test(type)) return title;
    return bot.agentType ? `${titleCase(bot.agentType)} Specialist` : "Engineer";
  }
  return Object.hasOwn(PROVIDER_TITLE, bot.role) ? PROVIDER_TITLE[bot.role] : "Engineer";
}

/** Session of a villager id: lead:S, agent:prov:S, sub:S:agent. */
export function sessionOf(id) {
  const parts = String(id ?? "").split(":");
  if (parts[0] === "lead") return parts.slice(1).join(":");
  if (parts[0] === "agent") return parts.slice(2).join(":");
  if (parts[0] === "sub") return parts[1] ?? "";
  return "";
}

/**
 * Org chart: founder -> project teams -> main agents -> subagents.
 * @param {Array<{id:string,name:string,villagers?:any[]}>} villages
 */
export function buildOrg(villages = []) {
  const nodes = [
    { key: FOUNDER, parent: null, kind: "founder", name: "You", title: "Founder & CEO", depth: 0 },
  ];
  const edges = [];
  for (const v of villages) {
    const teamKey = `team:${v.id}`;
    const bots = v.villagers ?? [];
    const working = bots.filter((b) => b.status === "working").length;
    nodes.push({
      key: teamKey,
      parent: FOUNDER,
      kind: "team",
      name: v.name ?? v.id,
      title: `${bots.length} ${bots.length === 1 ? "agent" : "agents"} · ${working} working`,
      villageId: v.id,
      depth: 1,
    });
    edges.push({ from: FOUNDER, to: teamKey, kind: "reports" });
    const mains = bots.filter((b) => b.role !== "subagent");
    const subs = bots.filter((b) => b.role === "subagent");
    const mainKeyBySession = new Map();
    for (const b of mains) {
      const key = `${v.id}:${b.id}`;
      const session = sessionOf(b.id);
      if (session && !mainKeyBySession.has(session)) mainKeyBySession.set(session, key);
      nodes.push(agentNode(b, key, teamKey, v, 2));
      edges.push({ from: teamKey, to: key, kind: "reports" });
    }
    for (const b of subs) {
      const key = `${v.id}:${b.id}`;
      const boss = mainKeyBySession.get(sessionOf(b.id)) ?? teamKey;
      nodes.push(agentNode(b, key, boss, v, boss === teamKey ? 2 : 3));
      edges.push({ from: boss, to: key, kind: "reports" });
    }
  }
  return { nodes, edges };
}

function agentNode(b, key, parent, v, depth) {
  return {
    key,
    parent,
    kind: b.role === "subagent" ? "sub" : "agent",
    name: b.name ?? String(b.id),
    title: orgTitle(b),
    role: b.role,
    status: b.status ?? "idle",
    activity: b.activity ?? "",
    at: b.at,
    villageId: v.id,
    depth,
  };
}

function matchAgent(villagers, villageId, agentId) {
  const id = String(agentId ?? "");
  if (!id) return null;
  if (["founder", "coordinator", "all", "you", "user"].includes(id.toLowerCase())) return FOUNDER;
  const exact = villagers.find((b) => String(b.id) === id);
  if (exact) return `${villageId}:${exact.id}`;
  const s = slug(id);
  const hit = villagers.find((b) => {
    const t = slug(b.agentType);
    const n = slug(b.name);
    return (t && (s === t || s.endsWith(`-${t}`))) || (n && (s === n || s.endsWith(`-${n}`)));
  });
  return hit ? `${villageId}:${hit.id}` : null;
}

/**
 * Live communication links between org nodes, newest first.
 * Sources: server-recorded interactions (`village.links`), fleet board messages, and agents
 * working at the same building (pairing).
 */
export function commLinks(villages = [], { nowMs = Date.now(), ttlMs = LIVE_MS } = {}) {
  const out = [];
  const seen = new Set();
  const push = (link) => {
    if (!link.from || !link.to || link.from === link.to || seen.has(link.id)) return;
    seen.add(link.id);
    out.push(link);
  };
  for (const v of villages) {
    const bots = v.villagers ?? [];
    const ids = new Set(bots.map((b) => String(b.id)));
    const keyOf = (id) => (id === FOUNDER ? FOUNDER : ids.has(String(id)) ? `${v.id}:${id}` : null);
    for (const l of v.links ?? []) {
      const ageMs = nowMs - Date.parse(l.at);
      if (!(ageMs <= ttlMs)) continue;
      push({
        id: `${v.id}|${l.id}`,
        from: keyOf(l.from),
        to: keyOf(l.to),
        kind: LINK_KINDS.includes(l.kind) ? l.kind : "note",
        subject: l.subject ?? "",
        at: l.at,
        ageMs: Math.max(0, ageMs),
        villageId: v.id,
      });
    }
    for (const m of v.fleet?.messages ?? []) {
      const ageMs = nowMs - Date.parse(m.at);
      if (!(ageMs <= ttlMs)) continue;
      push({
        id: `${v.id}|msg|${m.id}`,
        from: matchAgent(bots, v.id, m.from) ?? `ext:${m.from}`,
        to: matchAgent(bots, v.id, m.to) ?? `ext:${m.to}`,
        kind: LINK_KINDS.includes(m.kind) ? m.kind : "note",
        subject: m.subject ?? "",
        at: m.at,
        ageMs: Math.max(0, ageMs),
        villageId: v.id,
        fleet: true,
      });
    }
    const byBuilding = new Map();
    for (const b of bots) {
      if (b.status !== "working" || !b.at) continue;
      if (!byBuilding.has(b.at)) byBuilding.set(b.at, []);
      byBuilding.get(b.at).push(b);
    }
    for (const [at, group] of byBuilding) {
      const sorted = [...group].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
      for (let i = 1; i < sorted.length; i += 1) {
        const name = (v.buildings ?? []).find((x) => x.id === at)?.name ?? at;
        push({
          id: `${v.id}|pair|${sorted[i - 1].id}|${sorted[i].id}`,
          from: `${v.id}:${sorted[i - 1].id}`,
          to: `${v.id}:${sorted[i].id}`,
          kind: "note",
          subject: `Pairing at ${name}`,
          at: null,
          ageMs: 0,
          villageId: v.id,
          pairing: true,
        });
      }
    }
  }
  return out.sort((a, b) => a.ageMs - b.ageMs);
}

/** External fleet participants referenced by links but absent from every village. */
export function externalNodes(links) {
  const ext = new Map();
  for (const l of links) {
    for (const k of [l.from, l.to]) {
      if (k?.startsWith("ext:") && !ext.has(k)) {
        ext.set(k, {
          key: k,
          parent: null,
          kind: "ext",
          name: k.slice(4),
          title: "Fleet agent",
          depth: 2,
        });
      }
    }
  }
  return [...ext.values()];
}
