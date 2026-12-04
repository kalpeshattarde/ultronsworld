// Pure helpers for the realistic WebGL village: world placement, robot stand points, camera presets,
// articulated android poses, and path routing. No three.js and no DOM, so tests import this directly.
import {
  GRID_SIZE,
  STREAM_ROW,
  TILES,
  boardPaths,
  layoutNeighborhood,
  resolveBuildingId,
  routeCells,
  tileFor,
} from "./layout.mjs";
import { arcPoint, flightArc, flightPoint } from "./flight-model.mjs";

/** World units per grid cell. A compact village island (9x9 clearing plus rim) is 22 units wide. */
export const CELL = 2;
export const ISLAND_SIZE = GRID_SIZE * CELL;
/** Androids are about 1.3 world units tall: buildings dwarf them, zoom reveals detail. */
export const ROBOT_HEIGHT = 1.3;

export const CAMERA_MODES = Object.freeze([
  "orbit",
  "top",
  "street",
  "pano",
  "follow",
  "cinematic",
]);
export const CAMERA_LABELS = Object.freeze({
  orbit: "3D Orbit",
  top: "Top-Down",
  street: "Street",
  pano: "360° View",
  follow: "Follow Bot",
  cinematic: "Cinematic",
});

export const SHAPE_KEYS = Object.freeze([
  "guard_tower",
  "workshop",
  "signal_post",
  "archive",
  "proving_ground",
  "market_hall",
  "town_square",
  "bridge",
  "vault",
  "engine_house",
  "gatehouse",
  "machine",
]);

/** Footprint (grid cells) and base height (world units) per building shape. */
const FOOTPRINT = Object.freeze({
  guard_tower: { w: 1.2, d: 1.2, h: 6.4 },
  workshop: { w: 1.6, d: 1.3, h: 3.2 },
  signal_post: { w: 1.1, d: 1.1, h: 7.5 },
  archive: { w: 1.6, d: 1.3, h: 3.0 },
  proving_ground: { w: 1.8, d: 1.6, h: 1.4 },
  market_hall: { w: 1.7, d: 1.4, h: 2.8 },
  town_square: { w: 1.5, d: 1.5, h: 2.2 },
  bridge: { w: 1.4, d: 1.0, h: 0.9 },
  vault: { w: 1.5, d: 1.3, h: 2.4 },
  engine_house: { w: 1.7, d: 1.4, h: 3.4 },
  gatehouse: { w: 1.8, d: 1.1, h: 4.0 },
  machine: { w: 1.1, d: 0.95, h: 2.1 },
});

export function shapeKey3d(b) {
  if (typeof b === "string") return SHAPE_KEYS.includes(b) ? b : "workshop";
  if (b?.shape && SHAPE_KEYS.includes(b.shape)) return b.shape;
  if (b?.id && SHAPE_KEYS.includes(b.id)) return b.id;
  return "workshop";
}

export function footprintFor(b) {
  const key = shapeKey3d(b);
  const fp = FOOTPRINT[key];
  return { ...fp, radius: (Math.max(fp.w, fp.d) * CELL) / 2 };
}

/** Extra storeys from finished-task level: 0, 1 (lvl 1+), 2 (lvl 4+), 3 (lvl 9+). */
export function extraFloors(level) {
  const n = Number(level);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(3, Math.floor(Math.sqrt(n)));
}

/**
 * Place every village island in world space, centred on the origin, with neighbour roads.
 * Each island keeps its canonical frame at `x0, z0` (cell 0,0, where buildings are placed) and
 * reports its ground as `lo..hi` world units from that frame (`size` wide; 22 for a 9x9 clearing),
 * plus `minX..maxX, minZ..maxZ` in world space and its `board` size.
 * @param {Array<{id?: string, board?: number}>} villages
 */
export function neighborhoodPlacement(villages = []) {
  const list = Array.isArray(villages) && villages.length > 0 ? villages : [{ id: "main" }];
  const nh = layoutNeighborhood(list, { angle: 0, projection: "iso" });
  let minCol = Infinity;
  let minRow = Infinity;
  let maxCol = -Infinity;
  let maxRow = -Infinity;
  for (const isl of nh.islands) {
    minCol = Math.min(minCol, isl.originCol + isl.lo);
    minRow = Math.min(minRow, isl.originRow + isl.lo);
    maxCol = Math.max(maxCol, isl.originCol + isl.hi + 1);
    maxRow = Math.max(maxRow, isl.originRow + isl.hi + 1);
  }
  const offX = ((minCol + maxCol) * CELL) / 2;
  const offZ = ((minRow + maxRow) * CELL) / 2;
  const islands = nh.islands.map((isl) => {
    const x0 = isl.originCol * CELL - offX;
    const z0 = isl.originRow * CELL - offZ;
    const lo = isl.lo * CELL;
    const hi = (isl.hi + 1) * CELL;
    return {
      id: isl.id,
      index: isl.index,
      x0,
      z0,
      cx: x0 + (lo + hi) / 2,
      cz: z0 + (lo + hi) / 2,
      size: hi - lo,
      board: isl.board,
      lo,
      hi,
      loCell: isl.lo,
      hiCell: isl.hi,
      minX: x0 + lo,
      maxX: x0 + hi,
      minZ: z0 + lo,
      maxZ: z0 + hi,
    };
  });
  const roads = nh.roads.map((road) => {
    const a = road.cells[0];
    const b = road.cells[road.cells.length - 1];
    const ax = a.col * CELL - offX;
    const az = a.row * CELL - offZ;
    const bx = b.col * CELL - offX;
    const bz = b.row * CELL - offZ;
    return road.axis === "col"
      ? {
          from: road.from,
          to: road.to,
          axis: "x",
          x1: ax,
          z1: az + CELL / 2,
          x2: bx + CELL,
          z2: bz + CELL / 2,
        }
      : {
          from: road.from,
          to: road.to,
          axis: "z",
          x1: ax + CELL / 2,
          z1: az,
          x2: bx + CELL / 2,
          z2: bz + CELL,
        };
  });
  const width = (maxCol - minCol) * CELL;
  const depth = (maxRow - minRow) * CELL;
  return {
    islands,
    roads,
    bounds: { cx: 0, cz: 0, width, depth, radius: Math.hypot(width, depth) / 2 },
  };
}

/** Is world point (x, z) on `island`'s ground, give or take `pad` units? */
export function onIsland(island, x, z, pad = 0) {
  if (!island) return false;
  const minX = island.minX ?? island.x0;
  const minZ = island.minZ ?? island.z0;
  const maxX = island.maxX ?? island.x0 + (island.size ?? ISLAND_SIZE);
  const maxZ = island.maxZ ?? island.z0 + (island.size ?? ISLAND_SIZE);
  return x >= minX - pad && x <= maxX + pad && z >= minZ - pad && z <= maxZ + pad;
}

export function gridToWorld(col, row, island) {
  return { x: (island?.x0 ?? 0) + col * CELL, z: (island?.z0 ?? 0) + row * CELL };
}

export function buildingWorld(id, tiles = TILES, island = null) {
  const tile = tileFor(resolveBuildingId(id, tiles), tiles);
  return gridToWorld(tile.col + 0.5, tile.row + 0.5, island);
}

/**
 * Push a point radially out of every building footprint so androids stand in front of the
 * building they work on instead of inside its walls.
 * @param {{x:number,z:number}} p
 * @param {Array<{x:number,z:number,radius:number}>} obstacles
 * @param {number} [clearance]
 */
export function standPoint(p, obstacles = [], clearance = 0.55) {
  let { x, z } = p;
  for (let pass = 0; pass < 2; pass += 1) {
    for (const o of obstacles) {
      const r = o.radius + clearance;
      const dx = x - o.x;
      const dz = z - o.z;
      const d = Math.hypot(dx, dz);
      if (d >= r) continue;
      // Default to the camera-facing (+x,+z) side when standing exactly on the centre.
      const ux = d > 1e-4 ? dx / d : Math.SQRT1_2;
      const uz = d > 1e-4 ? dz / d : Math.SQRT1_2;
      x = o.x + ux * r;
      z = o.z + uz * r;
    }
  }
  return { x, z };
}

/**
 * Cobblestone path cells from every building to the town square (bridge only crosses the stream),
 * plus the avenues and landmark lanes a grown board of size `board` adds.
 */
export function pathCells(buildings = [], tiles = TILES, board = 0) {
  const out = [];
  const seen = new Set();
  const bridgeCell = Object.hasOwn(tiles, "bridge") ? tiles.bridge : null;
  const hub = tileFor("town_square", tiles);
  const keep = (cell) => {
    const key = `${cell.col},${cell.row}`;
    if (seen.has(key)) return;
    seen.add(key);
    const onWater = cell.row === STREAM_ROW;
    if (onWater && !(bridgeCell && cell.col === bridgeCell.col && cell.row === bridgeCell.row))
      return;
    out.push(cell);
  };
  for (const b of buildings) {
    for (const cell of routeCells(tileFor(b.id, tiles), hub)) keep(cell);
  }
  for (const cell of boardPaths(board)) keep(cell);
  return out;
}

/** Yaw (radians, around +Y) that faces direction (dx, dz); keeps `fallback` for tiny moves. */
export function facingYaw(dx, dz, fallback = 0) {
  if (Math.hypot(dx, dz) < 1e-4) return fallback;
  return Math.atan2(dx, dz);
}

/** Shortest-path angular interpolation. */
export function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Camera preset for a view mode, framed on `bounds` ({cx, cz, radius}).
 * `azimuth` rotates the preset around the vertical axis (R key turns by 90 degrees).
 */
export function cameraPreset(mode, bounds, { azimuth = Math.PI / 4, aspect = 1.6 } = {}) {
  const cx = bounds?.cx ?? 0;
  const cz = bounds?.cz ?? 0;
  const radius = Math.max(6, bounds?.radius ?? ISLAND_SIZE * 0.7);
  const fit =
    radius / Math.tan((Math.PI / 180) * 22) / Math.min(1.25, Math.max(0.75, aspect / 1.4));
  const place = (polar, distance, targetY = 0) => {
    const sinP = Math.sin(polar);
    return {
      target: [cx, targetY, cz],
      position: [
        cx + Math.sin(azimuth) * sinP * distance,
        targetY + Math.cos(polar) * distance,
        cz + Math.cos(azimuth) * sinP * distance,
      ],
      distance,
    };
  };
  if (mode === "top")
    return { ...place(0.0001, fit * 1.05), minPolar: 0, maxPolar: 0.0001, fitDistance: fit };
  if (mode === "street") {
    return {
      ...place(1.32, Math.max(9, radius * 0.55), 1),
      minPolar: 0.9,
      maxPolar: 1.45,
      fitDistance: fit,
    };
  }
  if (mode === "pano") {
    // Eye level at the centre, looking north; the 360° controller takes over from here.
    return {
      target: [cx, 1.7, cz - 10],
      position: [cx, 1.7, cz],
      distance: 10,
      minPolar: 0.2,
      maxPolar: 2.9,
      fitDistance: fit,
    };
  }
  if (mode === "follow")
    return { ...place(1.05, 7, 0.8), minPolar: 0.2, maxPolar: 1.45, fitDistance: fit };
  if (mode === "cinematic")
    return { ...place(1.0, fit * 0.85, 0), minPolar: 0.2, maxPolar: 1.42, fitDistance: fit };
  return { ...place(0.92, fit, 0), minPolar: 0.05, maxPolar: 1.45, fitDistance: fit };
}

/** Zoom readout relative to the fitted distance (100% = whole world framed). */
export function zoomPercent(fitDistance, distance) {
  if (!(fitDistance > 0) || !(distance > 0)) return 100;
  return Math.round((fitDistance / distance) * 100);
}

export function nextCameraMode(mode) {
  const i = CAMERA_MODES.indexOf(mode);
  return CAMERA_MODES[(i + 1) % CAMERA_MODES.length];
}

const clampTopic = (topic) =>
  ["mechanic", "security", "designer", "tester", "ai", "devops", "writer"].includes(topic)
    ? topic
    : "mechanic";

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};
const lerp = (a, b, k) => a + (b - a) * k;

// ------------------------------------------------------------------ travel: walks and jet hops

/** Short trips are walked at this pace (world units per second). */
export const WALK_SPEED = 2.4;
/** Trips at least this long (world units) become jet hops that arc over buildings in the way. */
export const HOP_MIN_DIST = 8;

function segmentDistance(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 > 1e-9 ? clamp01(((px - ax) * vx + (pz - az) * vz) / len2) : 0;
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

/** Cross-village flights cruise at least this high (world units) and at most FLY_MAX_PEAK. */
export const FLY_MIN_PEAK = 4.5;
export const FLY_MAX_PEAK = 16;

/** Tallest obstacle ({x, z, radius, top}) within `margin` of the ground track from a to b. */
function tallestUnder(obstacles, a, b, margin, track = null) {
  let tallest = 0;
  const pts = track ?? [a, b];
  for (const o of obstacles) {
    for (let i = 1; i < pts.length; i += 1) {
      const p = pts[i - 1];
      const q = pts[i];
      if (segmentDistance(o.x, o.z, p.x, p.z, q.x, q.z) < (o.radius ?? 1) + margin) {
        tallest = Math.max(tallest, Number(o.top) || 0);
        break;
      }
    }
  }
  return tallest;
}

/**
 * Plan how an android gets from `from` to `to` ({x, z}). Short trips walk; long ones are jet hops
 * whose peak clears the tallest building ({x, z, radius, top}) under the flight line. Pass
 * `{ hop: height }` to hop even on the spot (the "Jet hop" emote), or `{ fly: true }` for a flight
 * to a neighbour village: a slower, higher trip along an arc that bows out to one side (`side`).
 * @returns {{kind:"walk"|"hop"|"fly", from:{x:number,z:number}, to:{x:number,z:number}, dist:number, peak:number, dur:number, arc?:object}|null}
 */
export function planTrip(from, to, obstacles = [], { hop = null, fly = false, side = 1 } = {}) {
  const a = { x: Number(from?.x) || 0, z: Number(from?.z) || 0 };
  const b = { x: Number(to?.x) || 0, z: Number(to?.z) || 0 };
  const dist = Math.hypot(b.x - a.x, b.z - a.z);
  if (fly) {
    if (dist < 0.05) return null;
    const bow = flightArc(a, b, { peak: 1, side });
    const track = [0, 0.25, 0.5, 0.75, 1].map((e) => arcPoint(bow, e));
    const tallest = tallestUnder(obstacles, a, b, 0.8, track);
    const peak = Math.min(FLY_MAX_PEAK, Math.max(FLY_MIN_PEAK, dist * 0.2, tallest + 2.5));
    const arc = flightArc(a, b, { peak, side });
    return {
      kind: "fly",
      from: a,
      to: b,
      dist,
      peak,
      arc,
      dur: 1.5 + dist * 0.045 + peak * 0.06,
    };
  }
  const forced = Number.isFinite(hop) && hop > 0;
  if (!forced && dist < 0.05) return null;
  if (!forced && dist < HOP_MIN_DIST) {
    return { kind: "walk", from: a, to: b, dist, peak: 0, dur: Math.max(0.45, dist / WALK_SPEED) };
  }
  const tallest = tallestUnder(obstacles, a, b, 0.6);
  const peak = Math.min(11, Math.max(1.6, forced ? hop : 0, dist * 0.16, tallest + 1.4));
  return { kind: "hop", from: a, to: b, dist, peak, dur: 0.9 + dist * 0.045 + peak * 0.09 };
}

const HOP_PREP = 0.14;
const HOP_LAND = 0.88;

/**
 * Position and body cues along a trip at progress `u` (0..1 of `trip.dur`).
 * Hops: crouch, blast off on foot thrusters, arc over the roofs, then absorb the landing.
 * Flights also report their heading (`dx`, `dz`), which turns as the path bows.
 * @returns {{x:number, y:number, z:number, phase:string, crouch:number, thrust:number, lean:number}}
 */
export function tripPoint(trip, u) {
  if (trip.kind === "fly" && trip.arc) return flightPoint(trip.arc, u);
  const k = clamp01(u);
  const { from, to } = trip;
  if (trip.kind === "walk") {
    const e = smooth(k);
    return {
      x: lerp(from.x, to.x, e),
      y: 0,
      z: lerp(from.z, to.z, e),
      phase: "walk",
      crouch: 0,
      thrust: 0,
      lean: 0,
    };
  }
  if (k < HOP_PREP) {
    const c = smooth(k / HOP_PREP);
    return { x: from.x, y: 0, z: from.z, phase: "crouch", crouch: c, thrust: 0.5 * c, lean: 0 };
  }
  if (k < HOP_LAND) {
    const s = (k - HOP_PREP) / (HOP_LAND - HOP_PREP);
    const e = smooth(s);
    return {
      x: lerp(from.x, to.x, e),
      y: trip.peak * Math.sin(Math.PI * s),
      z: lerp(from.z, to.z, e),
      phase: "air",
      crouch: Math.max(0, 0.7 - s * 5) + Math.max(0, (s - 0.78) * 3),
      thrust: s < 0.25 ? 1 : s > 0.72 ? 0.9 : 0.55,
      lean: (trip.dist > 0.5 ? 0.38 : 0.08) * Math.sin(Math.PI * s),
    };
  }
  const l = (k - HOP_LAND) / (1 - HOP_LAND);
  return {
    x: to.x,
    y: 0,
    z: to.z,
    phase: "land",
    crouch: 0.9 * (1 - smooth(l)),
    thrust: 0.4 * (1 - l),
    lean: 0,
  };
}

// ------------------------------------------------------------------ one-shot actions and emotes

/** One-shot android actions (seconds). Spawn plays on arrival; the rest are triggered or emotes. */
export const ROBOT_ACTIONS = Object.freeze({
  spawn: Object.freeze({ dur: 1.7 }),
  celebrate: Object.freeze({ dur: 2.4 }),
  wave: Object.freeze({ dur: 2.2 }),
  transmit: Object.freeze({ dur: 1.6 }),
  receive: Object.freeze({ dur: 1.0 }),
  scan: Object.freeze({ dur: 2.6 }),
  powerup: Object.freeze({ dur: 2.4 }),
});

/** Emotes a person can trigger from the robot inspector ("hop" is a jet hop on the spot). */
export const EMOTES = Object.freeze(["wave", "celebrate", "scan", "powerup", "hop"]);
export const EMOTE_LABELS = Object.freeze({
  wave: "Wave",
  celebrate: "Celebrate",
  scan: "Scan",
  powerup: "Power up",
  hop: "Jet hop",
});

/** Blend weight for an action at progress `u`: eases in, holds, eases out. */
export function actionWeight(u, inFrac = 0.14, outFrac = 0.2) {
  const k = clamp01(u);
  if (k <= 0 || k >= 1) return 0;
  return Math.min(smooth(k / inFrac), smooth((1 - k) / outFrac));
}

/** Crouch: hips and knees flex, the body dips and leans forward to stay balanced. */
function crouchInto(pose, c) {
  pose.hipL = lerp(pose.hipL, -0.62, c);
  pose.hipR = lerp(pose.hipR, -0.62, c);
  pose.kneeL = lerp(pose.kneeL, 1.25, c);
  pose.kneeR = lerp(pose.kneeR, 1.25, c);
  pose.spine = lerp(pose.spine, 0.34, c);
  pose.bob = lerp(pose.bob, -0.12, c);
}

function blendInto(pose, target, w) {
  for (const [key, val] of Object.entries(target)) pose[key] = lerp(pose[key], val, w);
}

const ACTION_POSES = {
  spawn(pose, u) {
    // Kneel with the head bowed while the scan beam builds the body, then rise as the eyes ignite.
    const rise = smooth((u - 0.45) / 0.45);
    crouchInto(pose, 1 - rise);
    pose.headPitch = lerp(0.6, pose.headPitch, rise);
    pose.shoulderL = lerp(0.1, pose.shoulderL, rise);
    pose.shoulderR = lerp(0.1, pose.shoulderR, rise);
    const ignite = u < 0.5 ? 0 : u < 0.62 ? (Math.sin(u * 140) > 0 ? 1.4 : 0.2) : 1 + 0.6 * (1 - u);
    pose.eye = ignite;
    pose.core = lerp(0.1, 1.2, smooth((u - 0.3) / 0.4));
  },
  celebrate(pose, u, time, w) {
    const pump = Math.abs(Math.sin(u * Math.PI * 3));
    blendInto(
      pose,
      {
        shoulderL: -2.75 + 0.3 * pump,
        shoulderR: -2.75 + 0.3 * pump,
        shoulderLz: 0.5,
        shoulderRz: -0.5,
        elbowL: -0.35 - 0.4 * pump,
        elbowR: -0.35 - 0.4 * pump,
        spine: -0.12,
        headPitch: -0.35,
        hipL: -0.1 * pump,
        hipR: -0.1 * pump,
        kneeL: 0.25 * (1 - pump),
        kneeR: 0.25 * (1 - pump),
        bob: 0.14 * pump,
      },
      w,
    );
    pose.eye = lerp(pose.eye, 1.6, w);
    pose.core = lerp(pose.core, 1.5, w);
  },
  wave(pose, u, time, w) {
    blendInto(
      pose,
      {
        shoulderR: -2.55,
        shoulderRz: -0.3 - 0.32 * Math.sin(time * 9),
        elbowR: -0.45,
        headYaw: 0.18,
        headPitch: -0.12,
        spine: -0.04,
      },
      w,
    );
    pose.eye = lerp(pose.eye, 1.2, w);
  },
  transmit(pose, u, time, w, look) {
    const yaw = Math.max(-1.1, Math.min(1.1, look?.yaw ?? 0));
    blendInto(
      pose,
      {
        shoulderR: -1.5,
        shoulderRz: -0.08,
        elbowR: -0.22,
        twist: yaw * 0.35,
        headYaw: yaw * 0.75,
        headPitch: -0.05,
      },
      w,
    );
    pose.palm = Math.max(pose.palm, w * (0.6 + 0.4 * Math.sin(time * 18)));
    pose.core = lerp(pose.core, 1.3, w);
  },
  receive(pose, u, time, w, look) {
    const yaw = Math.max(-1.2, Math.min(1.2, look?.yaw ?? 0));
    blendInto(pose, { headYaw: yaw, headPitch: -0.1, spine: -0.08 }, w);
    pose.eye = lerp(pose.eye, 1.9 - u, w);
  },
  scan(pose, u, time, w) {
    const sweep = Math.sin(u * Math.PI * 3);
    blendInto(
      pose,
      {
        headYaw: sweep * 1.1,
        headPitch: -0.12,
        twist: sweep * 0.3,
        shoulderLz: 0.2,
        shoulderRz: -0.2,
      },
      w,
    );
    pose.eye = lerp(pose.eye, 1.8, w);
  },
  powerup(pose, u, time, w) {
    const charge = smooth(u / 0.45);
    const burst = smooth((u - 0.45) / 0.2);
    const c = charge * (1 - burst) * 0.8;
    const t = { ...pose };
    crouchInto(t, c);
    Object.assign(t, {
      shoulderL: lerp(-0.4, 0.28, burst),
      shoulderR: lerp(-0.4, 0.28, burst),
      shoulderLz: lerp(0.15, 0.95, burst),
      shoulderRz: lerp(-0.15, -0.95, burst),
      elbowL: lerp(-1.6, -0.15, burst),
      elbowR: lerp(-1.6, -0.15, burst),
      headPitch: lerp(0.35, -0.3, burst),
      bob: t.bob + 0.16 * burst * Math.min(1, (1 - u) * 4),
    });
    if (burst > 0) t.spine = lerp(t.spine, -0.15, burst);
    blendInto(pose, t, w);
    pose.thrust = Math.max(pose.thrust, w * burst * 0.7);
    pose.eye = lerp(pose.eye, 1 + 1.2 * burst, w);
    pose.core = lerp(pose.core, 0.8 + 1.1 * burst, w);
  },
};

/**
 * Joint angles (radians) and light levels for an articulated android at time `t` seconds.
 * Pure and deterministic: the renderer applies them to the rig every frame.
 * @param {{walking?: boolean, status?: string, topic?: string}} bot
 * @param {number} t seconds
 * @param {number} [seed] per-robot phase offset so a squad never moves in lockstep
 * @param {{travel?: ReturnType<typeof tripPoint>, action?: {name:string, u:number}, look?: {yaw:number, pitch?:number, weight?:number}}} [opts]
 *   travel: the current hop phase; action: a one-shot action at progress u; look: where the head
 *   should turn (relative yaw/pitch), e.g. toward a nearby camera or a conversation partner.
 */
export function robotPose(bot, t, seed = 0, opts = {}) {
  const pose = baseRobotPose(bot, t, seed);
  const time = Number.isFinite(t) ? t + seed * 1.7 : 0;
  const travel = opts?.travel;
  if (travel && travel.phase && travel.phase !== "walk") {
    const air = travel.phase === "air" ? 1 : 0;
    pose.mode = "fly";
    pose.hipL = -0.22 * air + Math.sin(time * 9) * 0.04 * air;
    pose.hipR = -0.22 * air - Math.sin(time * 9) * 0.04 * air;
    pose.kneeL = 0.4 * air;
    pose.kneeR = 0.4 * air;
    pose.shoulderL = 0.6 * air;
    pose.shoulderR = 0.6 * air;
    pose.shoulderLz = 0.12 + 0.3 * air;
    pose.shoulderRz = -0.12 - 0.3 * air;
    pose.elbowL = -0.2;
    pose.elbowR = -0.2;
    pose.twist = 0;
    pose.headYaw = 0;
    pose.headPitch = -0.22 * air;
    pose.spine = (Number(travel.lean) || 0) * air;
    pose.bob = 0;
    crouchInto(pose, clamp01(Number(travel.crouch) || 0));
    if (air) pose.spine += Number(travel.lean) || 0;
    pose.thrust = clamp01(Number(travel.thrust) || 0);
    pose.eye = 1.15;
    pose.core = 0.9 + 0.4 * pose.thrust;
  }
  const look = opts?.look;
  if (look && Number.isFinite(look.yaw) && ["idle", "done", "wait"].includes(pose.mode)) {
    const w = clamp01(look.weight ?? 1);
    pose.headYaw = lerp(pose.headYaw, Math.max(-1.1, Math.min(1.1, look.yaw)), w);
    pose.headPitch = lerp(pose.headPitch, Math.max(-0.5, Math.min(0.45, look.pitch ?? 0)), w);
    if (pose.mode === "done") pose.eye = lerp(pose.eye, 0.7, w);
  }
  const action = opts?.action;
  if (action && Object.hasOwn(ACTION_POSES, action.name)) {
    const u = clamp01(action.u);
    const w = action.name === "spawn" ? 1 : actionWeight(u);
    ACTION_POSES[action.name](pose, u, time, w, look);
  }
  return pose;
}

function baseRobotPose(bot, t, seed = 0) {
  const time = Number.isFinite(t) ? t + seed * 1.7 : 0;
  const pose = {
    hipL: 0,
    hipR: 0,
    kneeL: 0,
    kneeR: 0,
    shoulderL: 0.08,
    shoulderR: 0.08,
    shoulderLz: 0.12,
    shoulderRz: -0.12,
    elbowL: -0.25,
    elbowR: -0.25,
    spine: 0,
    twist: 0,
    headYaw: 0,
    headPitch: 0,
    bob: 0,
    eye: 1,
    core: 0.8,
    tool: 0,
    thrust: 0,
    palm: 0,
    mode: "idle",
  };
  if (bot?.walking) {
    // `pace` > 1 turns the stroll into a brisk run: faster cadence, longer stride, pumping arms.
    const pace = Math.min(1.8, Math.max(1, Number(bot.pace) || 1));
    const run = pace - 1;
    const w = time * Math.PI * 2 * 1.6 * (1 + run * 0.55);
    const s = Math.sin(w);
    pose.mode = "walk";
    // Robots face +z; rotation.x < 0 swings a hanging limb forward, > 0 backward.
    // Left leg leads while s > 0; a knee folds while its leg swings forward (hip angle falling);
    // arms counter-swing the legs and the forward arm's elbow flexes more.
    pose.hipL = -s * (0.55 + run * 0.3);
    pose.hipR = s * (0.55 + run * 0.3);
    pose.kneeL = Math.max(0, Math.cos(w)) * (0.85 + run * 0.5);
    pose.kneeR = Math.max(0, -Math.cos(w)) * (0.85 + run * 0.5);
    pose.shoulderL = s * (0.45 + run * 0.25);
    pose.shoulderR = -s * (0.45 + run * 0.25);
    pose.elbowL = -0.35 - run * 0.8 - Math.max(0, -s) * 0.3;
    pose.elbowR = -0.35 - run * 0.8 - Math.max(0, s) * 0.3;
    pose.spine = 0.08 + run * 0.14;
    pose.twist = s * 0.08;
    pose.bob = Math.abs(Math.cos(w)) * (0.045 + run * 0.035);
    pose.core = 0.9;
    return pose;
  }
  const status = bot?.status ?? "idle";
  if (status === "blocked" || status === "stuck") {
    // Frustrated: one hand to the head, the other on the hip, a slow head shake and a red flicker.
    const shake = Math.sin(time * 6) * Math.max(0, Math.sin(time * 0.9)) * 0.22;
    pose.mode = "blocked";
    pose.shoulderR = -2.2;
    pose.shoulderRz = -0.3;
    pose.elbowR = -2.0;
    pose.shoulderL = 0.25;
    pose.shoulderLz = 0.62;
    pose.elbowL = -1.25;
    pose.spine = 0.12;
    pose.headPitch = 0.28;
    pose.headYaw = shake;
    pose.eye = Math.sin(time * 13) > 0.55 ? 1.1 : 0.55;
    pose.core = 0.35 + 0.2 * Math.max(0, Math.sin(time * 3));
    return pose;
  }
  if (status === "done") {
    pose.mode = "done";
    pose.spine = 0.22;
    pose.headPitch = 0.45;
    pose.shoulderL = 0.05;
    pose.shoulderR = 0.05;
    pose.elbowL = -0.05;
    pose.elbowR = -0.05;
    pose.kneeL = 0.12;
    pose.kneeR = 0.12;
    pose.eye = 0.18;
    pose.core = 0.25 + 0.08 * Math.sin(time * 1.1);
    return pose;
  }
  if (status === "waiting") {
    pose.mode = "wait";
    pose.shoulderL = -0.75;
    pose.shoulderR = -0.75;
    pose.shoulderLz = -0.35;
    pose.shoulderRz = 0.35;
    pose.elbowL = -1.75;
    pose.elbowR = -1.75;
    pose.headYaw = Math.sin(time * 0.7) * 0.25;
    pose.headPitch = -0.08;
    pose.kneeR = Math.max(0, Math.sin(time * 5)) * 0.12; // foot tap
    pose.eye = 0.75 + 0.25 * Math.sin(time * 2);
    pose.core = 0.6;
    return pose;
  }
  if (status !== "working") {
    // Idle: slow breathing through the shoulders, a look-around, and an occasional eye-scan flare.
    const breath = Math.sin(time * 1.6);
    pose.mode = "idle";
    pose.spine = Math.sin(time * 1.3) * 0.02 + breath * 0.012;
    pose.shoulderLz = 0.12 + breath * 0.03;
    pose.shoulderRz = -0.12 - breath * 0.03;
    pose.headYaw = Math.sin(time * 0.45) * 0.55;
    pose.headPitch = Math.sin(time * 0.31) * 0.08;
    pose.eye = 0.7 + 0.5 * Math.max(0, Math.sin(time * 0.8)) ** 12;
    pose.core = 0.55 + 0.1 * breath;
    return pose;
  }

  const topic = clampTopic(bot?.topic);
  pose.mode = "work";
  pose.core = 0.85 + 0.15 * Math.sin(time * 6);
  pose.spine = 0.1;
  if (topic === "mechanic") {
    const strike = Math.sin(time * 7.5);
    pose.shoulderR = -1.15 + strike * 0.38;
    pose.elbowR = -0.9 + strike * 0.3;
    pose.shoulderL = -0.7;
    pose.elbowL = -0.8;
    pose.spine = 0.18 + strike * 0.03;
    pose.headPitch = 0.25;
    pose.tool = Math.max(0, -strike); // spark burst on downstroke
  } else if (topic === "security") {
    pose.shoulderR = -1.45;
    pose.elbowR = -0.15;
    pose.shoulderL = -0.9;
    pose.shoulderLz = 0.35;
    pose.elbowL = -1.3;
    pose.twist = Math.sin(time * 1.1) * 0.55;
    pose.headYaw = Math.sin(time * 1.1) * 0.35;
    pose.tool = (Math.sin(time * 1.1) + 1) / 2;
  } else if (topic === "designer") {
    pose.shoulderL = -1.05;
    pose.elbowL = -0.6;
    pose.shoulderR = -1.0 + Math.sin(time * 3.2) * 0.12;
    pose.shoulderRz = -0.12 + Math.cos(time * 3.2) * 0.14;
    pose.elbowR = -0.75 + Math.cos(time * 4.1) * 0.12;
    pose.headPitch = 0.12;
    pose.tool = (time * 0.35) % 1;
  } else if (topic === "tester") {
    pose.shoulderL = -1.0;
    pose.elbowL = -1.15;
    pose.shoulderLz = 0.25;
    pose.shoulderR = -0.85 + Math.max(0, Math.sin(time * 9)) * 0.12;
    pose.elbowR = -1.25;
    pose.shoulderRz = 0.1;
    pose.headPitch = 0.38;
    pose.headYaw = 0.18;
    pose.tool = (time * 1.4) % 1;
  } else if (topic === "ai") {
    const lift = Math.sin(time * 1.6) * 0.12;
    pose.shoulderL = -1.85 + lift;
    pose.shoulderR = -1.85 - lift;
    pose.shoulderLz = 0.45;
    pose.shoulderRz = -0.45;
    pose.elbowL = -0.35;
    pose.elbowR = -0.35;
    pose.spine = -0.08;
    pose.headPitch = -0.35;
    pose.tool = (time * 0.25) % 1;
  } else if (topic === "devops") {
    const pull = Math.sin(time * 2.4);
    pose.shoulderL = -0.9 + pull * 0.35;
    pose.shoulderR = -0.9 - pull * 0.35;
    pose.elbowL = -0.9;
    pose.elbowR = -0.9;
    pose.spine = 0.12;
    pose.headPitch = -0.15;
    pose.tool = (pull + 1) / 2;
  } else {
    // writer: slate in left hand, quill scratching in the right
    pose.shoulderL = -0.95;
    pose.elbowL = -1.2;
    pose.shoulderLz = 0.3;
    pose.shoulderR = -0.8 + Math.sin(time * 11) * 0.05;
    pose.elbowR = -1.35 + Math.sin(time * 7) * 0.08;
    pose.shoulderRz = 0.15;
    pose.headPitch = 0.42;
    pose.tool = (time * 0.5) % 1;
  }
  return pose;
}

/** Deterministic 0..1 hash of a string (stable per robot id). */
export function seedOf(text) {
  let h = 2166136261;
  for (const ch of String(text ?? "")) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** Day/night blend target for a theme. */
export function nightTarget(theme) {
  return theme === "night" ? 1 : 0;
}

export { GRID_SIZE, STREAM_ROW };
