// Pure helpers for the Fleet view. Project-agnostic: accepts any squad list from server/config.
import { FLEET_SQUADS } from "./fleet-squads.mjs";
import { easeInOutCubic } from "./motion.mjs";
import { fanOffset, isoPoint } from "./layout.mjs";

export const COVERAGE_ORDER = Object.freeze(["built", "partial", "gap", "not_needed"]);
export const COVERAGE_LABEL = Object.freeze({
  built: "Built",
  partial: "Partial",
  gap: "Gap",
  not_needed: "Not needed",
});

export const RUN_MS = 2000;
export const HIGHLIGHT_MS = 1500;
export const FRESH_MS = 20000;
const SEEN_MAX = 200;
export const HIT_RADIUS = 80;
export const HALL_ID = "hall";
export const WIDE_MIN_CSS_WIDTH = 480;

const FOUR_WIDE = [
  [-155, -105],
  [155, -105],
  [-155, 105],
  [155, 105],
];
const FOUR_NARROW = [
  [-130, -145],
  [130, -145],
  [-130, 145],
  [130, 145],
];

const HALL_SHAPES = [
  "pump_house",
  "lantern_tower",
  "library",
  "dispatch_office",
  "judging_stand",
  "switchyard",
  "watch_post",
  "launch_yard",
];

function count(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function slotFor(index, total, wide) {
  if (total <= 4) {
    const list = wide ? FOUR_WIDE : FOUR_NARROW;
    return list[index % list.length];
  }
  const cols = wide ? 4 : 2;
  const rows = Math.ceil(total / cols);
  const col = index % cols;
  const row = Math.floor(index / cols);
  const xStep = wide ? 140 : 280;
  const yStep = wide ? 220 : 170;
  const x = (col - (cols - 1) / 2) * xStep;
  // Leave a center aisle around y = 0 when there is an even number of rows
  const yCenter = (rows - 1) / 2;
  const rawY = (row - yCenter) * yStep;
  const y = wide ? (rows === 2 ? (row === 0 ? -120 : 100) : rawY) : rawY;
  return [x, y];
}

/**
 * Compute district centres and world bounding box for any number of squads (0, 2, 4, 8, ...).
 */
export function fleetLayout(wide, squads = FLEET_SQUADS) {
  const list = Array.isArray(squads) ? squads : [];
  const tiles = {};
  list.forEach((s, i) => {
    const [x, y] = slotFor(i, list.length, wide);
    tiles[s.id] = { x, y };
  });
  tiles[HALL_ID] = wide && list.length > 4 ? { x: 0, y: -10 } : { x: 0, y: 0 };
  const xs = Object.values(tiles).map((p) => p.x);
  const ys = Object.values(tiles).map((p) => p.y);
  const minX = (xs.length ? Math.min(...xs) : 0) - 95;
  const maxX = (xs.length ? Math.max(...xs) : 0) + 95;
  const minY = (ys.length ? Math.min(...ys) : 0) - 165;
  const maxY = (ys.length ? Math.max(...ys) : 0) + 120;
  return Object.freeze({
    wide: Boolean(wide),
    tiles: Object.freeze(tiles),
    world: Object.freeze({ minX, minY, width: maxX - minX, height: maxY - minY }),
  });
}

export function layoutForWidth(cssWidth, squads = FLEET_SQUADS) {
  return fleetLayout(Number(cssWidth) >= WIDE_MIN_CSS_WIDTH, squads);
}

/** The squad an agent belongs to: `fleet-<squad-dashes>-...` maps to the squad id. */
export function squadOfAgent(agentId, squads = FLEET_SQUADS) {
  const id = String(agentId ?? "");
  if (!id.startsWith("fleet-") || !Array.isArray(squads)) return null;
  let best = null;
  for (const squad of squads) {
    const prefix = `fleet-${String(squad.id).replace(/_/g, "-")}`;
    const matches = id === prefix || id.startsWith(`${prefix}-`);
    if (matches && (!best || prefix.length > best.length))
      best = { id: squad.id, length: prefix.length };
  }
  return best ? best.id : null;
}

export function leadIdOf(squadId) {
  return `fleet-${String(squadId).replace(/_/g, "-")}-lead`;
}

export function endpointOf(id, tiles, squads = FLEET_SQUADS) {
  const key = String(id ?? "");
  if (key === "coordinator" || key === "founder") return HALL_ID;
  if (key !== HALL_ID && Object.hasOwn(tiles, key)) return key;
  const squad = squadOfAgent(key, squads);
  return squad && Object.hasOwn(tiles, squad) ? squad : null;
}

export function messageRoute(msg, tiles, squads = FLEET_SQUADS) {
  const from = endpointOf(msg?.from, tiles, squads);
  if (!from) return null;
  const squadIds = Object.keys(tiles).filter((k) => k !== HALL_ID);
  if (msg?.to === "all") {
    const to = squadIds.filter((id) => id !== from);
    return to.length ? { from, to } : null;
  }
  const dest = endpointOf(msg?.to, tiles, squads);
  if (!dest || dest === from) return null;
  return { from, to: [dest] };
}

export function coverageCounts(coverage) {
  const out = {};
  let sum = 0;
  for (const status of COVERAGE_ORDER) {
    out[status] = count(coverage?.[status]);
    sum += out[status];
  }
  const given = Number(coverage?.total);
  out.total = Number.isFinite(given) && given >= 0 ? Math.floor(given) : sum;
  return out;
}

export function coverageBar(coverage, width = 100) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  const counts = COVERAGE_ORDER.map((status) => count(coverage?.[status]));
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return [{ status: "none", width: w }];
  const quotient = counts.map((c) => Math.floor((c * w) / total));
  const remainder = counts.map((c) => (c * w) % total);
  let left = w - quotient.reduce((a, b) => a + b, 0);
  const order = counts
    .map((c, i) => i)
    .filter((i) => counts[i] > 0)
    .sort((a, b) => remainder[b] - remainder[a] || a - b);
  for (const i of order) {
    if (left <= 0) break;
    quotient[i] += 1;
    left -= 1;
  }
  return COVERAGE_ORDER.map((status, i) => ({ status, width: quotient[i] }));
}

export function coverageSentence(coverage) {
  const c = coverageCounts(coverage);
  const parts = COVERAGE_ORDER.map((s) => `${COVERAGE_LABEL[s]} ${c[s]}`);
  return `Built ${c.built} of ${c.total}. ${parts.slice(1).join(". ")}.`;
}

const KIND_STYLE = Object.freeze({
  handoff: Object.freeze({ label: "Handoff", token: "run", shape: "square" }),
  question: Object.freeze({ label: "Question", token: "warn", shape: "triangle" }),
  answer: Object.freeze({ label: "Answer", token: "ag", shape: "circle" }),
  blocker: Object.freeze({ label: "Blocker", token: "stop", shape: "bar" }),
  done: Object.freeze({ label: "Done", token: "ok", shape: "check" }),
  note: Object.freeze({ label: "Note", token: "muted", shape: "ring" }),
});

export function kindStyle(kind) {
  const key = Object.hasOwn(KIND_STYLE, kind) ? kind : "note";
  return { kind: key, ...KIND_STYLE[key] };
}

export function displayName(id, squads = FLEET_SQUADS) {
  const key = String(id ?? "");
  if (key === "coordinator") return "Coordinator";
  if (key === "founder") return "Founder";
  if (key === "all") return "All squads";
  const squad = (squads ?? []).find((s) => s.id === key);
  if (squad) return squad.name;
  if (key.startsWith("fleet-")) {
    const words = key.slice("fleet-".length).split("-").filter(Boolean).join(" ");
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
  }
  return key;
}

/** Merge configured squads with live `fleetState`. */
export function squadViews(fleetState, configuredSquads) {
  const stateRows = Array.isArray(fleetState?.squads) ? fleetState.squads : [];
  const baseList =
    Array.isArray(configuredSquads) && configuredSquads.length > 0 ? configuredSquads : stateRows;
  const bySquad = new Map(stateRows.map((s) => [String(s?.id), s]));
  return baseList.map((base, i) => {
    const row = bySquad.get(base.id);
    const active = Array.isArray(row?.active) ? row.active.map((v) => String(v)) : [];
    const lead = leadIdOf(base.id);
    return {
      id: base.id,
      name: base.name ?? base.id,
      focus: base.focus ?? row?.focus ?? "",
      shape: base.shape ?? row?.shape ?? HALL_SHAPES[i % HALL_SHAPES.length],
      tone: base.tone ?? row?.tone ?? (i % 8) + 1,
      hasData: Boolean(row),
      members: count(row?.members),
      coverage: coverageCounts(row?.coverage),
      active,
      leadId: lead,
      leadActive: active.includes(lead),
      specialistsActive: active.filter((id) => id !== lead),
    };
  });
}

export function districtLabel(view) {
  const c = view.coverage;
  return `${view.name}, ${view.members} members, built ${c.built} of ${c.total}, partial ${c.partial}, gap ${c.gap}, not needed ${c.not_needed}`;
}

export function memberSpot(index, count) {
  const offset = fanOffset(index, count);
  const point = isoPoint(offset.dc, offset.dr);
  return { x: point.x * 1.2, y: point.y * 1.2 };
}

export function freshMessages(messages, now, maxAgeMs = FRESH_MS) {
  const list = Array.isArray(messages) ? messages : [];
  return list.filter((m) => {
    const t = Date.parse(m?.at);
    if (!Number.isFinite(t)) return false;
    const age = now - t;
    return age >= 0 && age <= maxAgeMs;
  });
}

export function districtAt(x, y, tiles) {
  let best = null;
  let bestD = HIT_RADIUS;
  for (const id of Object.keys(tiles ?? {})) {
    if (id === HALL_ID) continue;
    const d = Math.hypot(x - tiles[id].x, y - tiles[id].y);
    if (d <= bestD) {
      best = id;
      bestD = d;
    }
  }
  return best;
}

export function fleetToCss(x, y, world, scale) {
  return { x: (x - world.minX) * scale, y: (y - world.minY) * scale };
}

export function cssToFleet(px, py, world, scale) {
  return { x: px / scale + world.minX, y: py / scale + world.minY };
}

export function createFleetMotion() {
  const runners = [];
  const seen = new Set();
  const highlights = new Map();

  function remember(id) {
    seen.add(id);
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
  }

  return {
    update(messages, now, reduced, tiles, squads = FLEET_SQUADS) {
      for (const m of freshMessages(messages, now)) {
        if (!m?.id || seen.has(m.id)) continue;
        remember(m.id);
        const route = messageRoute(m, tiles, squads);
        if (!route) continue;
        const kind = kindStyle(m.kind).kind;
        for (const to of route.to) {
          if (reduced) highlights.set(to, now + HIGHLIGHT_MS);
          else runners.push({ from: route.from, to, kind, t0: now });
        }
      }
    },

    frame(now, tiles) {
      for (let i = runners.length - 1; i >= 0; i -= 1) {
        if (now - runners[i].t0 >= RUN_MS) runners.splice(i, 1);
      }
      return runners
        .filter((r) => tiles[r.from] && tiles[r.to])
        .map((r) => {
          const t = Math.min(1, Math.max(0, (now - r.t0) / RUN_MS));
          const e = easeInOutCubic(t);
          const a = tiles[r.from];
          const b = tiles[r.to];
          return { kind: r.kind, t, x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e };
        });
    },

    highlighted(now) {
      const ids = [];
      for (const [id, until] of highlights) {
        if (until > now) ids.push(id);
        else highlights.delete(id);
      }
      return ids;
    },

    busy(now) {
      if (runners.length > 0) return true;
      for (const until of highlights.values()) if (until > now) return true;
      return false;
    },

    seenCount() {
      return seen.size;
    },
  };
}

/** Generate a generic sample fleet message between active squads. */
export function withSampleMessage(fleet, now, tick, squads = FLEET_SQUADS) {
  const next = structuredClone(fleet ?? { squads: [], messages: [] });
  const list =
    Array.isArray(squads) && squads.length > 0
      ? squads
      : Array.isArray(next.squads) && next.squads.length > 0
        ? next.squads
        : FLEET_SQUADS;
  const s0 = list[0];
  const s1 = list[1 % list.length];
  const s2 = list[2 % list.length];
  const walks = [
    {
      from: leadIdOf(s2.id),
      to: s0.id,
      kind: "question",
      subject: "Which test fixtures cover auth refresh?",
    },
    {
      from: leadIdOf(s1.id),
      to: "coordinator",
      kind: "done",
      subject: "Responsive layout sweep passed at 375 px",
    },
    {
      from: leadIdOf(s0.id),
      to: s1.id,
      kind: "handoff",
      subject: "API validation finished; ready for UI integration",
    },
    { from: s0.id, to: "all", kind: "note", subject: "Schema checks updated for new routes" },
    {
      from: s0.id,
      to: leadIdOf(s2.id),
      kind: "answer",
      subject: "Use the session-expiry fixtures",
    },
    {
      from: leadIdOf(s1.id),
      to: "founder",
      kind: "blocker",
      subject: "Waiting for review on the navigation labels",
    },
  ];
  const walk = walks[tick % walks.length];
  const stamp = now.getTime();
  const hex = ((stamp + tick * 7919) % 0x10000).toString(16).padStart(4, "0");
  const message = {
    id: `m-${stamp}-${hex}`,
    at: now.toISOString(),
    from: walk.from,
    to: walk.to,
    kind: walk.kind,
    subject: walk.subject,
  };
  next.messages = [message, ...(next.messages ?? [])].slice(0, 30);
  return next;
}
