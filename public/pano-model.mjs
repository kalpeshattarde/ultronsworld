// Pure helpers for the Street View style 360° camera ("pano" mode): eye height, look and zoom
// limits, compass heading, walkable ground, the street navigation graph, and minimap projection.
// No three.js and no DOM, so Vitest imports this directly.
import { CELL, standPoint } from "./scene3d-model.mjs";

/** Viewer eye height in world units: just above the androids' heads (they are ~1.45 tall). */
export const PANO_EYE = 1.7;
/** Vertical field of view limits in degrees. Zooming in narrows the FOV, like a photo sphere. */
export const PANO_FOV = Object.freeze({ min: 30, max: 100, initial: 75 });
/** Look up/down limits in radians (about ±74°). */
export const PANO_PITCH = Object.freeze({ min: -1.3, max: 1.3 });

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function clampPitch(pitch) {
  return clamp(Number.isFinite(pitch) ? pitch : 0, PANO_PITCH.min, PANO_PITCH.max);
}

export function clampFov(fov) {
  return clamp(Number.isFinite(fov) ? fov : PANO_FOV.initial, PANO_FOV.min, PANO_FOV.max);
}

/** Zoom by `factor` (>1 zooms in) by narrowing the field of view. */
export function zoomFov(fov, factor) {
  return clampFov(clampFov(fov) / (factor > 0 ? factor : 1));
}

/** Zoom readout for the 360° view: 100% at the default field of view. */
export function panoZoomPercent(fov) {
  return Math.round((PANO_FOV.initial / clampFov(fov)) * 100);
}

/** Wrap an angle into (-PI, PI]. */
export function normalizeYaw(yaw) {
  let y = (Number.isFinite(yaw) ? yaw : 0) % TAU;
  if (y > Math.PI) y -= TAU;
  if (y <= -Math.PI) y += TAU;
  return y;
}

/**
 * Unit look direction for yaw/pitch, using the three.js camera convention: yaw 0 looks toward -Z
 * (north), positive yaw turns left (toward -X), positive pitch looks up.
 */
export function lookDir(yaw, pitch = 0) {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

/** Yaw and pitch that look from `from` toward `to` ({x,y,z}). */
export function yawPitchTo(from, to) {
  const dx = to.x - from.x;
  const dy = (to.y ?? 0) - (from.y ?? 0);
  const dz = to.z - from.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

/**
 * Drag to look around. Like Street View the grabbed point follows the pointer: dragging right
 * turns the view left, dragging down tilts it up. Speed scales with the field of view so a zoomed
 * view turns slower.
 * @param {{yaw:number, pitch:number, fov:number}} view
 */
export function dragLook(view, dx, dy, viewportHeight) {
  const radPerPx = (clampFov(view.fov) * Math.PI) / 180 / Math.max(1, viewportHeight);
  return {
    yaw: normalizeYaw(view.yaw + dx * radPerPx),
    pitch: clampPitch(view.pitch + dy * radPerPx),
    fov: clampFov(view.fov),
  };
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Compass heading for a yaw: degrees clockwise from north (-Z) toward east (+X), plus a label. */
export function compassHeading(yaw) {
  const deg = ((((-yaw * 180) / Math.PI) % 360) + 360) % 360;
  return { deg: Math.round(deg) % 360, label: COMPASS[Math.round(deg / 45) % 8] };
}

/** Horizontal field of view (radians) for a vertical FOV in degrees and an aspect ratio. */
export function horizontalFov(vfovDeg, aspect) {
  const v = (clampFov(vfovDeg) * Math.PI) / 180;
  return 2 * Math.atan(Math.tan(v / 2) * Math.max(0.1, aspect || 1));
}

/** The view wedge for the minimap: unit directions of the centre line and both edges. */
export function viewCone(yaw, vfovDeg, aspect) {
  const half = Math.min(Math.PI * 0.95, horizontalFov(vfovDeg, aspect)) / 2;
  const dir = (a) => ({ x: -Math.sin(a), z: -Math.cos(a) });
  return { center: dir(yaw), left: dir(yaw + half), right: dir(yaw - half), half };
}

function segmentDistance(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 > 1e-9 ? clamp(((px - ax) * vx + (pz - az) * vz) / len2, 0, 1) : 0;
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

/**
 * Where a viewer may stand: on an island's grass (pushed out of building footprints, never in the
 * stream except on the village bridge) or on a bridge between neighbour villages.
 * @param {{x:number, z:number}} p
 * @param {{islands?: Array<{id?:string,x0:number,z0:number,size:number,stream?:{z0:number,z1:number},bridgeX?:{x0:number,x1:number}|null,obstacles?:Array<{x:number,z:number,radius:number}>}>, roads?: Array<{axis:string,x1:number,z1:number,x2:number,z2:number}>}} world
 * @returns {{x:number, y:number, z:number, island:string|null}|null} null when off the map.
 */
export function walkablePoint(p, world = {}, margin = 0.6) {
  const x = Number(p?.x);
  const z = Number(p?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  for (const isl of world.islands ?? []) {
    const { x0, z0, size } = isl;
    if (x < x0 - 0.01 || x > x0 + size + 0.01 || z < z0 - 0.01 || z > z0 + size + 0.01) continue;
    const lo = { x: x0 + margin, z: z0 + margin };
    const hi = { x: x0 + size - margin, z: z0 + size - margin };
    let px = clamp(x, lo.x, hi.x);
    let pz = clamp(z, lo.z, hi.z);
    let y = 0;
    for (let pass = 0; pass < 2; pass += 1) {
      const st = isl.stream;
      y = 0;
      if (st && pz > st.z0 - 0.15 && pz < st.z1 + 0.15) {
        const br = isl.bridgeX;
        if (br && px > br.x0 + 0.15 && px < br.x1 - 0.15) y = 0.24;
        else pz = pz < (st.z0 + st.z1) / 2 ? st.z0 - 0.45 : st.z1 + 0.45;
      }
      if (y > 0) break;
      const s = standPoint({ x: px, z: pz }, isl.obstacles ?? [], 0.45);
      px = clamp(s.x, lo.x, hi.x);
      pz = clamp(s.z, lo.z, hi.z);
    }
    return { x: px, y, z: pz, island: isl.id ?? null };
  }
  for (const road of world.roads ?? []) {
    if (road.axis === "x") {
      const a = Math.min(road.x1, road.x2);
      const b = Math.max(road.x1, road.x2);
      if (x >= a - 0.3 && x <= b + 0.3 && Math.abs(z - road.z1) <= 0.9)
        return {
          x: clamp(x, a, b),
          y: 0,
          z: clamp(z, road.z1 - 0.55, road.z1 + 0.55),
          island: null,
        };
    } else {
      const a = Math.min(road.z1, road.z2);
      const b = Math.max(road.z1, road.z2);
      if (z >= a - 0.3 && z <= b + 0.3 && Math.abs(x - road.x1) <= 0.9)
        return {
          x: clamp(x, road.x1 - 0.55, road.x1 + 0.55),
          y: 0,
          z: clamp(z, a, b),
          island: null,
        };
    }
  }
  return null;
}

const nodeKey = (x, z) => `${Math.round(x * 100)},${Math.round(z * 100)}`;

/**
 * Navigation graph for the 360° view: one node per free grid cell on each island (never inside a
 * building, landmark or tree, never in the stream except on the bridge) plus the bridges between
 * neighbour villages. Cobblestone cells are flagged `street` so chevrons follow the streets, like
 * Street View, while the grass stays walkable. Blocked corners are re-joined diagonally.
 * @param {Array<{id?:string,x0:number,z0:number,size:number,cells?:Array<{col:number,row:number}>,stream?:{z0:number,z1:number},bridgeX?:{x0:number,x1:number}|null,obstacles?:Array<{x:number,z:number,radius:number}>}>} islands
 * @param {Array<{axis:string,x1:number,z1:number,x2:number,z2:number}>} [roads]
 * @returns {Map<string, {key:string,x:number,z:number,island:string|null,street:boolean,links:string[]}>}
 */
export function streetGraph(islands = [], roads = []) {
  const nodes = new Map();
  const obstacles = islands.flatMap((i) => i.obstacles ?? []);
  const add = (x, z, island, street, near) => {
    if (near.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius + 0.35)) return;
    const key = nodeKey(x, z);
    const prev = nodes.get(key);
    if (prev) prev.street = prev.street || street;
    else nodes.set(key, { key, x, z, island, street, links: [] });
  };
  for (const isl of islands) {
    const n = Math.max(1, Math.round((isl.size ?? CELL) / CELL));
    const streets = new Set((isl.cells ?? []).map((c) => `${c.col},${c.row}`));
    for (let row = 0; row < n; row += 1) {
      for (let col = 0; col < n; col += 1) {
        const x = isl.x0 + (col + 0.5) * CELL;
        const z = isl.z0 + (row + 0.5) * CELL;
        const st = isl.stream;
        if (st && z > st.z0 && z < st.z1) {
          const br = isl.bridgeX;
          if (!br || x < br.x0 || x > br.x1) continue;
        }
        add(x, z, isl.id ?? null, streets.has(`${col},${row}`), isl.obstacles ?? []);
      }
    }
  }
  for (const r of roads) {
    if (r.axis === "x") {
      for (let x = Math.min(r.x1, r.x2) + CELL / 2; x < Math.max(r.x1, r.x2); x += CELL)
        add(x, r.z1, null, true, []);
    } else {
      for (let z = Math.min(r.z1, r.z2) + CELL / 2; z < Math.max(r.z1, r.z2); z += CELL)
        add(r.x1, z, null, true, []);
    }
  }
  const link = (a, b) => {
    if (!a.links.includes(b.key)) a.links.push(b.key);
    if (!b.links.includes(a.key)) b.links.push(a.key);
  };
  const clear = (a, b) =>
    obstacles.every((o) => segmentDistance(o.x, o.z, a.x, a.z, b.x, b.z) > o.radius + 0.05);
  for (const n of nodes.values()) {
    for (const [dx, dz] of [
      [CELL, 0],
      [0, CELL],
    ]) {
      const m = nodes.get(nodeKey(n.x + dx, n.z + dz));
      if (m && clear(n, m)) link(n, m);
    }
    for (const [dx, dz] of [
      [CELL, CELL],
      [CELL, -CELL],
    ]) {
      const m = nodes.get(nodeKey(n.x + dx, n.z + dz));
      if (!m) continue;
      const corner = nodes.has(nodeKey(n.x + dx, n.z)) || nodes.has(nodeKey(n.x, n.z + dz));
      if (!corner && clear(n, m)) link(n, m);
    }
  }
  return nodes;
}

/** Closest street node to `p` within `maxDist`, or null. */
export function nearestNode(graph, p, maxDist = Infinity) {
  let best = null;
  let bestD = maxDist;
  for (const n of graph?.values() ?? []) {
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

/**
 * Chevrons (unit direction and destination key) for where you can go from `node`: along the
 * cobblestone streets when standing on one, otherwise the open grass in the four compass directions.
 */
export function streetChevrons(graph, node) {
  if (!node) return [];
  const links = node.links.map((key) => graph.get(key)).filter(Boolean);
  const streets = node.street ? links.filter((m) => m.street) : [];
  const cardinal = links.filter(
    (m) => Math.abs(m.x - node.x) < 1e-6 || Math.abs(m.z - node.z) < 1e-6,
  );
  const pick = streets.length > 0 ? streets : cardinal.length > 0 ? cardinal : links;
  return pick.map((m) => {
    const dx = m.x - node.x;
    const dz = m.z - node.z;
    const len = Math.hypot(dx, dz) || 1;
    return { dx: dx / len, dz: dz / len, to: m.key };
  });
}

/**
 * Walk along the street from `node` toward direction (dx, dz): take the best-aligned street
 * (dot >= minDot), then keep going straight for up to `maxSteps` cells, stopping at corners.
 * @returns the destination node, or null when no street leads that way.
 */
export function walkStreet(graph, node, dx, dz, { maxSteps = 2, minDot = 0.6 } = {}) {
  if (!node) return null;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return null;
  let want = { x: dx / len, z: dz / len };
  let cur = node;
  let steps = 0;
  while (steps < maxSteps) {
    let best = null;
    let bestScore = -Infinity;
    const minAlign = steps === 0 ? minDot : 0.99;
    for (const key of cur.links) {
      const m = graph.get(key);
      if (!m) continue;
      const vx = m.x - cur.x;
      const vz = m.z - cur.z;
      const vl = Math.hypot(vx, vz) || 1;
      const dot = (vx / vl) * want.x + (vz / vl) * want.z;
      if (dot < minAlign) continue;
      // Stay on the cobblestones when a street goes roughly the same way.
      const score = dot + (cur.street && m.street ? 0.08 : 0);
      if (score > bestScore) {
        best = m;
        bestScore = score;
      }
    }
    if (!best) break;
    const bl = Math.hypot(best.x - cur.x, best.z - cur.z) || 1;
    want = { x: (best.x - cur.x) / bl, z: (best.z - cur.z) / bl };
    cur = best;
    steps += 1;
  }
  return steps > 0 ? cur : null;
}

/**
 * Where "forward" goes from position `p` facing `yaw`: along the street when standing on one,
 * otherwise one free step across the grass. Returns {x, y, z} or null when the way is blocked.
 */
export function forwardTarget(graph, world, p, yaw, sign = 1) {
  const dir = lookDir(yaw, 0);
  const dx = dir.x * sign;
  const dz = dir.z * sign;
  const here = nearestNode(graph, p, 0.35);
  if (here) {
    const next = walkStreet(graph, here, dx, dz, { maxSteps: 2, minDot: 0.55 });
    if (next) return walkablePoint(next, world) ?? { x: next.x, y: 0, z: next.z };
  }
  const goal = walkablePoint({ x: p.x + dx * CELL, z: p.z + dz * CELL }, world);
  if (!goal || Math.hypot(goal.x - p.x, goal.z - p.z) < 0.5) return null;
  return goal;
}

/** True when `p` is over an island or on a bridge between islands (not over the sea). */
export function onGround(p, world = {}) {
  for (const isl of world.islands ?? []) {
    if (
      p.x >= isl.x0 - 0.05 &&
      p.x <= isl.x0 + isl.size + 0.05 &&
      p.z >= isl.z0 - 0.05 &&
      p.z <= isl.z0 + isl.size + 0.05
    )
      return true;
  }
  for (const r of world.roads ?? []) {
    const along = r.axis === "x";
    const a = along ? Math.min(r.x1, r.x2) : Math.min(r.z1, r.z2);
    const b = along ? Math.max(r.x1, r.x2) : Math.max(r.z1, r.z2);
    const u = along ? p.x : p.z;
    const off = along ? Math.abs(p.z - r.z1) : Math.abs(p.x - r.x1);
    if (u >= a - 0.3 && u <= b + 0.3 && off <= 0.8) return true;
  }
  return false;
}

/** True when segment a-b crosses an island's stream only between its bridge rails (or not at all). */
function streamCrossingOk(a, b, isl) {
  const st = isl.stream;
  if (!st) return true;
  const dz = b.z - a.z;
  let t0 = 0;
  let t1 = 1;
  if (Math.abs(dz) < 1e-9) {
    if (a.z <= st.z0 || a.z >= st.z1) return true;
  } else {
    const ta = (st.z0 - a.z) / dz;
    const tb = (st.z1 - a.z) / dz;
    t0 = Math.max(0, Math.min(ta, tb));
    t1 = Math.min(1, Math.max(ta, tb));
    if (t0 >= t1) return true;
  }
  const xa = a.x + (b.x - a.x) * t0;
  const xb = a.x + (b.x - a.x) * t1;
  if (Math.max(xa, xb) < isl.x0 || Math.min(xa, xb) > isl.x0 + isl.size) return true;
  const br = isl.bridgeX;
  return Boolean(br) && Math.min(xa, xb) >= br.x0 + 0.05 && Math.max(xa, xb) <= br.x1 - 0.05;
}

/**
 * True when you could walk segment a-b: every point is on an island or a bridge between islands
 * (never over the sea) and it crosses a village stream only on the bridge. `world` null: always.
 */
export function segmentOnGround(a, b, world = null, step = 0.8) {
  if (!world) return true;
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    if (!onGround({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, world)) return false;
  }
  return (world.islands ?? []).every((isl) => streamCrossingOk(a, b, isl));
}

/** True when the straight segment a-b keeps `pad` clear of every obstacle footprint. */
export function segmentClear(a, b, obstacles = [], pad = 0.2) {
  return obstacles.every(
    (o) => segmentDistance(o.x, o.z, a.x, a.z, b.x, b.z) > (Number(o.radius) || 0) + pad,
  );
}

/**
 * Like segmentClear, but in 3D: an obstacle with a `top` height blocks only where the segment
 * passes through its footprint below `top + rise`, so a raised camera can look over a tree.
 * Obstacles without a `top` block at any height. Points are {x, y, z}. Pure.
 */
export function sightClear(a, b, obstacles = [], pad = 0.2, rise = 0) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const ay = Number(a.y) || 0;
  const dy = (Number(b.y) || 0) - ay;
  const dd = dx * dx + dz * dz;
  return obstacles.every((o) => {
    const r = (Number(o.radius) || 0) + pad;
    const ox = a.x - o.x;
    const oz = a.z - o.z;
    const c = ox * ox + oz * oz - r * r;
    // Where along the segment (0..1) it is inside the obstacle's circular footprint.
    let lo = 0;
    let hi = 1;
    if (dd < 1e-12) {
      if (c > 0) return true;
    } else {
      const half = ox * dx + oz * dz;
      const disc = half * half - dd * c;
      if (disc <= 0) return true;
      const root = Math.sqrt(disc);
      lo = Math.max(0, (-half - root) / dd);
      hi = Math.min(1, (-half + root) / dd);
      if (lo > hi) return true;
    }
    if (!Number.isFinite(Number(o.top))) return false;
    return Math.min(ay + dy * lo, ay + dy * hi) > Number(o.top) + rise;
  });
}

/**
 * A walking route from `from` to `to` ({x, z}) for the 360° view: straight when nothing is in the
 * way, otherwise along the street graph (A*) and then string-pulled so it cuts corners only where
 * the way is clear. Always starts at `from` and ends at `to`. Pass the walkable `world` to keep
 * shortcuts off the sea between villages.
 * @returns {Array<{x:number, z:number}>}
 */
export function routePath(graph, from, to, obstacles = [], world = null) {
  const a = { x: Number(from?.x) || 0, z: Number(from?.z) || 0 };
  const b = { x: Number(to?.x) || 0, z: Number(to?.z) || 0 };
  const sight = (p, q, pad) => segmentClear(p, q, obstacles, pad) && segmentOnGround(p, q, world);
  if (sight(a, b, 0.2) || !graph || graph.size === 0) return [a, b];
  const start = nearestNode(graph, a, 3.2);
  const goal = nearestNode(graph, b, 3.2);
  if (!start || !goal) return [a, b];
  const dist = (n, m) => Math.hypot(n.x - m.x, n.z - m.z);
  const open = new Map([[start.key, dist(start, goal)]]);
  const g = new Map([[start.key, 0]]);
  const came = new Map();
  let found = start.key === goal.key;
  while (open.size > 0 && !found) {
    let cur = null;
    let best = Infinity;
    for (const [key, f] of open) {
      if (f < best) {
        best = f;
        cur = key;
      }
    }
    open.delete(cur);
    if (cur === goal.key) {
      found = true;
      break;
    }
    const node = graph.get(cur);
    for (const key of node.links) {
      const next = graph.get(key);
      if (!next) continue;
      const cost = g.get(cur) + dist(node, next);
      if (cost < (g.get(key) ?? Infinity)) {
        g.set(key, cost);
        came.set(key, cur);
        open.set(key, cost + dist(next, goal));
      }
    }
  }
  if (!found) return [a, b];
  const nodes = [goal];
  for (let k = goal.key; came.has(k); k = came.get(k)) nodes.unshift(graph.get(came.get(k)));
  const raw = [a, ...nodes.map((n) => ({ x: n.x, z: n.z })), b];
  // String-pull: from each kept point jump to the farthest point still in clear sight.
  const out = [raw[0]];
  let i = 0;
  while (i < raw.length - 1) {
    let j = raw.length - 1;
    while (j > i + 1 && !sight(raw[i], raw[j], 0.12)) j -= 1;
    out.push(raw[j]);
    i = j;
  }
  return out;
}

/** Total length of a polyline of {x, z} points. */
export function pathLength(points = []) {
  let len = 0;
  for (let i = 1; i < points.length; i += 1)
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  return len;
}

/**
 * The point at fraction `u` (0..1) of a polyline's length, with the unit heading of that segment
 * and its index. Extra numeric fields on the points (such as `y`) are interpolated too.
 */
export function pathPoint(points = [], u = 0) {
  if (points.length === 0) return { x: 0, y: 0, z: 0, dx: 0, dz: -1, index: 0 };
  if (points.length === 1)
    return { x: points[0].x, y: points[0].y ?? 0, z: points[0].z, dx: 0, dz: -1, index: 0 };
  const total = pathLength(points);
  let want = Math.min(1, Math.max(0, Number(u) || 0)) * total;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i - 1];
    const q = points[i];
    const seg = Math.hypot(q.x - p.x, q.z - p.z);
    if (want <= seg || i === points.length - 1) {
      const k = seg > 1e-9 ? Math.min(1, want / seg) : 1;
      const py = p.y ?? 0;
      const qy = q.y ?? 0;
      return {
        x: p.x + (q.x - p.x) * k,
        y: py + (qy - py) * k,
        z: p.z + (q.z - p.z) * k,
        dx: seg > 1e-9 ? (q.x - p.x) / seg : 0,
        dz: seg > 1e-9 ? (q.z - p.z) / seg : -1,
        index: i - 1,
      };
    }
    want -= seg;
  }
  const last = points.at(-1);
  return { x: last.x, y: last.y ?? 0, z: last.z, dx: 0, dz: -1, index: points.length - 2 };
}

/** Scale and offset that fit world bounds ({cx, cz, width, depth}) into a minimap, north up. */
export function minimapFit(bounds, width, height, pad = 8) {
  const w = Math.max(1, bounds?.width ?? 1);
  const d = Math.max(1, bounds?.depth ?? 1);
  const s = Math.max(0.01, Math.min((width - pad * 2) / w, (height - pad * 2) / d));
  return { s, ox: width / 2 - (bounds?.cx ?? 0) * s, oy: height / 2 - (bounds?.cz ?? 0) * s };
}

export function toMinimap(x, z, fit) {
  return { x: fit.ox + x * fit.s, y: fit.oy + z * fit.s };
}

export function fromMinimap(px, py, fit) {
  return { x: (px - fit.ox) / fit.s, z: (py - fit.oy) / fit.s };
}

/** The closest named place ({name, x, z}) within `maxDist`, for the location card. */
export function nearestPlace(p, places = [], maxDist = 7) {
  let best = null;
  let bestD = maxDist;
  for (const place of places) {
    const d = Math.hypot(place.x - p.x, place.z - p.z);
    if (d < bestD) {
      best = place;
      bestD = d;
    }
  }
  return best;
}
