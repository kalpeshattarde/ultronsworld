// Pure helpers for the realistic WebGL village: world placement, robot stand points, camera presets,
// articulated android poses, and path routing. No three.js and no DOM, so tests import this directly.
import {
  GRID_SIZE,
  STREAM_ROW,
  TILES,
  layoutNeighborhood,
  resolveBuildingId,
  routeCells,
  tileFor,
} from "./layout.mjs";

/** World units per grid cell. An 11x11 village island is 22 units wide. */
export const CELL = 2;
export const ISLAND_SIZE = GRID_SIZE * CELL;
/** Androids are about 1.3 world units tall: buildings dwarf them, zoom reveals detail. */
export const ROBOT_HEIGHT = 1.3;

export const CAMERA_MODES = Object.freeze(["orbit", "top", "street", "follow", "cinematic"]);
export const CAMERA_LABELS = Object.freeze({
  orbit: "3D Orbit",
  top: "Top-Down",
  street: "Street",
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
 * @param {Array<{id?: string}>} villages
 */
export function neighborhoodPlacement(villages = []) {
  const list = Array.isArray(villages) && villages.length > 0 ? villages : [{ id: "main" }];
  const nh = layoutNeighborhood(list, { angle: 0, projection: "iso" });
  let maxCol = 0;
  let maxRow = 0;
  for (const isl of nh.islands) {
    maxCol = Math.max(maxCol, isl.originCol + GRID_SIZE);
    maxRow = Math.max(maxRow, isl.originRow + GRID_SIZE);
  }
  const offX = (maxCol * CELL) / 2;
  const offZ = (maxRow * CELL) / 2;
  const islands = nh.islands.map((isl) => {
    const x0 = isl.originCol * CELL - offX;
    const z0 = isl.originRow * CELL - offZ;
    return {
      id: isl.id,
      index: isl.index,
      x0,
      z0,
      cx: x0 + ISLAND_SIZE / 2,
      cz: z0 + ISLAND_SIZE / 2,
      size: ISLAND_SIZE,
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
  const width = maxCol * CELL;
  const depth = maxRow * CELL;
  return {
    islands,
    roads,
    bounds: { cx: 0, cz: 0, width, depth, radius: Math.hypot(width, depth) / 2 },
  };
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

/** Cobblestone path cells from every building to the town square (bridge only crosses the stream). */
export function pathCells(buildings = [], tiles = TILES) {
  const out = [];
  const seen = new Set();
  const bridgeCell = Object.hasOwn(tiles, "bridge") ? tiles.bridge : null;
  const hub = tileFor("town_square", tiles);
  for (const b of buildings) {
    for (const cell of routeCells(tileFor(b.id, tiles), hub)) {
      const key = `${cell.col},${cell.row}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const onWater = cell.row === STREAM_ROW;
      if (onWater && !(bridgeCell && cell.col === bridgeCell.col && cell.row === bridgeCell.row))
        continue;
      out.push(cell);
    }
  }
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

/**
 * Joint angles (radians) and light levels for an articulated android at time `t` seconds.
 * Pure and deterministic: the renderer applies them to the rig every frame.
 * @param {{walking?: boolean, status?: string, topic?: string}} bot
 * @param {number} t seconds
 * @param {number} [seed] per-robot phase offset so a squad never moves in lockstep
 */
export function robotPose(bot, t, seed = 0) {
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
    mode: "idle",
  };
  if (bot?.walking) {
    const w = time * Math.PI * 2 * 1.6;
    const s = Math.sin(w);
    pose.mode = "walk";
    // Robots face +z; rotation.x < 0 swings a hanging limb forward, > 0 backward.
    // Left leg leads while s > 0; a knee folds while its leg swings forward (hip angle falling);
    // arms counter-swing the legs and the forward arm's elbow flexes more.
    pose.hipL = -s * 0.55;
    pose.hipR = s * 0.55;
    pose.kneeL = Math.max(0, Math.cos(w)) * 0.85;
    pose.kneeR = Math.max(0, -Math.cos(w)) * 0.85;
    pose.shoulderL = s * 0.45;
    pose.shoulderR = -s * 0.45;
    pose.elbowL = -0.35 - Math.max(0, -s) * 0.3;
    pose.elbowR = -0.35 - Math.max(0, s) * 0.3;
    pose.spine = 0.08;
    pose.twist = s * 0.08;
    pose.bob = Math.abs(Math.cos(w)) * 0.045;
    pose.core = 0.9;
    return pose;
  }
  const status = bot?.status ?? "idle";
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
    pose.core = 0.25;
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
    pose.mode = "idle";
    pose.spine = Math.sin(time * 1.3) * 0.02;
    pose.headYaw = Math.sin(time * 0.45) * 0.55;
    pose.headPitch = Math.sin(time * 0.31) * 0.08;
    pose.eye = 0.7;
    pose.core = 0.55;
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
