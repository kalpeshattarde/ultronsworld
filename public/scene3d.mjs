// Realistic WebGL village for UltronView (three.js, from ./vendor/three/ next to the page).
// PBR chrome androids with articulated rigs and per-topic tool animations, shadowed buildings with
// working machinery, particles (welding sparks, smoke, fountains, waterfall mist), bloom, sky with
// sun/moon/stars, day-night blending, neighbour islands joined by bridges, HTML labels, picking,
// and five camera modes (Orbit, Top-Down, Street, Follow Bot, Cinematic).
// Loaded lazily by village.mjs; the classic 2D canvas renderer stays available as a fallback.
import * as THREE from "./vendor/three/build/three.module.js";
import { OrbitControls } from "./vendor/three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "./vendor/three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "./vendor/three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "./vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "./vendor/three/examples/jsm/postprocessing/OutputPass.js";
import { mergeGeometries } from "./vendor/three/examples/jsm/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "./vendor/three/examples/jsm/loaders/GLTFLoader.js";
import {
  DECOR_LANTERNS,
  DECOR_TREES,
  STREAM_ROW,
  gridBounds,
  ringLandmarks,
  ringTerrain,
  tileFor,
} from "./layout.mjs";
import {
  clampFov,
  clampPitch,
  compassHeading,
  dragLook,
  forwardTarget,
  nearestNode,
  nearestPlace,
  normalizeYaw,
  PANO_EYE,
  PANO_FOV,
  panoZoomPercent,
  pathLength,
  pathPoint,
  routePath,
  segmentOnGround,
  sightClear,
  streetChevrons,
  streetGraph,
  walkablePoint,
  walkStreet,
  yawPitchTo,
  zoomFov,
} from "./pano-model.mjs";
import { botModelChoice, missingJoints, PRIME_MODEL_URL, primeMeshInfo } from "./prime-model.mjs";
import { conflictPairs, heatPulse } from "./render-model.mjs";
import {
  CAMERA_MODES,
  CELL,
  EMOTES,
  HOP_MIN_DIST,
  ROBOT_ACTIONS,
  WALK_SPEED,
  ISLAND_SIZE,
  cameraPreset,
  extraFloors,
  facingYaw,
  footprintFor,
  gridToWorld,
  lerpAngle,
  neighborhoodPlacement,
  onIsland,
  pathCells,
  planTrip,
  robotPose,
  seedOf,
  shapeKey3d,
  standPoint,
  tripPoint,
  zoomPercent,
} from "./scene3d-model.mjs";

const TAU = Math.PI * 2;
/** Distance of the follow camera from the robot it frames (100% on the zoom readout). */
const FOLLOW_RADIUS = 5.4;
const HIT_LAYER = 1;
const MODEL_WAIT_MS = 2500; // how long new robots wait for the Prime unit model before going classic
const SLAB = 0.45; // grass slab thickness above the island cliff body

/** True when this browser can create a WebGL2 context. */
export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2"));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------------------------

function rng(seed) {
  let s = Math.floor((seed % 1) * 2147483646) + 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function hash2(x, y, seed = 0) {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

const ROLE_COLORS = Object.freeze({
  lead: 0x3f86ff,
  subagent: 0xa070ff,
  antigravity: 0xd04ae6,
  commit: 0xd04ae6,
  chatgpt: 0x19c39a,
  gemini: 0x35a4f0,
  cursor: 0x7a6cff,
  local: 0xff8c2e,
  copilot: 0x5a8cff,
  aider: 0xf0508a,
});
const EYE_RED = 0xff2412;

function accentFor(role) {
  return Object.hasOwn(ROLE_COLORS, role) ? ROLE_COLORS[role] : 0x3f86ff;
}

// ---------------------------------------------------------------------------------------------
// Shared geometry & material caches (never disposed while the page lives)
// ---------------------------------------------------------------------------------------------

const GEO = new Map();
function geo(key, make) {
  if (!GEO.has(key)) GEO.set(key, make());
  return GEO.get(key);
}

const G = {
  box: () => geo("box", () => new THREE.BoxGeometry(1, 1, 1)),
  cyl: (seg = 20) => geo(`cyl${seg}`, () => new THREE.CylinderGeometry(1, 1, 1, seg)),
  taper: (top, seg = 20) =>
    geo(`taper${top}_${seg}`, () => new THREE.CylinderGeometry(top, 1, 1, seg)),
  cone: (seg = 20) => geo(`cone${seg}`, () => new THREE.ConeGeometry(1, 1, seg)),
  sphere: (seg = 20) =>
    geo(`sph${seg}`, () => new THREE.SphereGeometry(1, seg, Math.max(8, seg / 2))),
  hemi: () => geo("hemi", () => new THREE.SphereGeometry(1, 28, 12, 0, TAU, 0, Math.PI / 2)),
  ico: (d = 0) => geo(`ico${d}`, () => new THREE.IcosahedronGeometry(1, d)),
  dodeca: () => geo("dodeca", () => new THREE.DodecahedronGeometry(1, 0)),
  capsule: (r, len) => geo(`cap${r}_${len}`, () => new THREE.CapsuleGeometry(r, len, 5, 12)),
  torus: (r, t, arc = TAU, seg = 32) =>
    geo(`tor${r}_${t}_${arc}_${seg}`, () => new THREE.TorusGeometry(r, t, 10, seg, arc)),
  ring: (a, b, seg = 64) => geo(`ring${a}_${b}`, () => new THREE.RingGeometry(a, b, seg)),
  prism: () =>
    geo("prism", () => {
      const s = new THREE.Shape();
      s.moveTo(-0.5, 0);
      s.lineTo(0.5, 0);
      s.lineTo(0, 1);
      s.lineTo(-0.5, 0);
      const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
      g.translate(0, 0, -0.5);
      return g;
    }),
  beam: () =>
    geo("beam", () => {
      const c = new THREE.ConeGeometry(1, 1, 28, 1, true);
      c.translate(0, -0.5, 0);
      c.rotateX(-Math.PI / 2);
      return c;
    }),
  plane: () => geo("plane", () => new THREE.PlaneGeometry(1, 1)),
};

const MAT = new Map();
function mat(key, make) {
  if (!MAT.has(key)) MAT.set(key, make());
  return MAT.get(key);
}
const std = (key, color, roughness = 0.85, metalness = 0, extra = {}) =>
  mat(key, () => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));

const M = {
  get stone() {
    return std("stone", 0xbdb5a6, 0.88);
  },
  get stoneDark() {
    return std("stoneDark", 0x8a8378, 0.9);
  },
  get brick() {
    return std("brick", 0x9a4b34, 0.9);
  },
  get brickDark() {
    return std("brickDark", 0x6e3424, 0.9);
  },
  get roof() {
    return std("roof", 0x6b3127, 0.7);
  },
  get slate() {
    return std("slate", 0x3d4652, 0.62, 0.1);
  },
  get wood() {
    return std("wood", 0x7a5636, 0.85);
  },
  get woodDark() {
    return std("woodDark", 0x4e3521, 0.85);
  },
  get concrete() {
    return std("concrete", 0xa6aaab, 0.92);
  },
  get plaster() {
    return std("plaster", 0xe7e1d4, 0.9);
  },
  get steel() {
    return std("steel", 0x9aa3ad, 0.32, 0.9);
  },
  get steelDark() {
    return std("steelDark", 0x474d55, 0.42, 0.85);
  },
  get copper() {
    return std("copper", 0x5b9e88, 0.55, 0.35);
  },
  get brass() {
    return std("brass", 0xc9a046, 0.3, 1);
  },
  get glass() {
    return std("glass", 0x16222c, 0.06, 0.9);
  },
  get sand() {
    return std("sand", 0xd3bd8c, 0.95);
  },
  get earth() {
    return std("earth", 0x6a4b31, 0.97);
  },
  get hazard() {
    return std("hazard", 0xe2b11f, 0.6, 0.2);
  },
  get redPaint() {
    return std("redPaint", 0xbb3326, 0.55, 0.2);
  },
  get whitePaint() {
    return std("whitePaint", 0xecebe6, 0.6, 0.1);
  },
  get leafA() {
    return std("leafA", 0x3f7a31, 0.9, 0, { flatShading: true });
  },
  get leafB() {
    return std("leafB", 0x56913a, 0.9, 0, { flatShading: true });
  },
  get leafC() {
    return std("leafC", 0x2f5f2c, 0.9, 0, { flatShading: true });
  },
  get bark() {
    return std("bark", 0x5a4130, 0.95);
  },
  get rock() {
    return std("rock", 0x86817a, 0.95, 0, { flatShading: true });
  },
  get window() {
    return std("window", 0x2a2118, 0.4, 0.1, { emissive: 0xffb45e, emissiveIntensity: 0.2 });
  },
  get windowActive() {
    return std("windowActive", 0x2a2118, 0.4, 0.1, {
      emissive: 0xffd28c,
      emissiveIntensity: 0.9,
    });
  },
  get lamp() {
    return std("lamp", 0x332a1c, 0.3, 0, { emissive: 0xffc46e, emissiveIntensity: 0.1 });
  },
};

function glow(color, intensity = 2.5) {
  return mat(
    `glow${color}_${intensity}`,
    () =>
      new THREE.MeshStandardMaterial({
        color: 0x111111,
        emissive: color,
        emissiveIntensity: intensity,
        roughness: 0.4,
      }),
  );
}

function holo(color, opacity = 0.6, boost = 2.2) {
  return mat(`holo${color}_${opacity}_${boost}`, () => {
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(boost),
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return m;
  });
}

function owned(material) {
  material.userData.owned = true;
  return material;
}

// ---------------------------------------------------------------------------------------------
// Mesh helpers
// ---------------------------------------------------------------------------------------------

function P(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

const box = (g, m, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) =>
  P(g, G.box(), m, x, y, z, w, h, d, rx, ry, rz);
const cyl = (g, m, x, y, z, r, h, seg = 20, rx = 0, ry = 0, rz = 0) =>
  P(g, G.cyl(seg), m, x, y, z, r, h, r, rx, ry, rz);

const UP = new THREE.Vector3(0, 1, 0);
function strut(g, m, a, b, r = 0.03, seg = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  // A zero-length strut has no shape, and its zero normals would put NaN pixels into the bloom
  // pass (which then blanks the whole frame), so it adds nothing.
  if (len < 1e-4) return null;
  const mesh = P(g, G.cyl(seg), m, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, r, len, r);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

function dynamic(parent, x = 0, y = 0, z = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.userData.dynamic = true;
  parent.add(g);
  return g;
}

/** Merge every static mesh under `root` into one mesh per material to cut draw calls. */
function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const remove = [];
  const rel = new THREE.Matrix4();
  root.traverse((obj) => {
    if (obj === root || !obj.isMesh || obj.userData.keep) return;
    if (Array.isArray(obj.material)) return;
    let p = obj;
    while (p && p !== root) {
      if (p.userData.dynamic) return;
      p = p.parent;
    }
    let g = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
    for (const name of Object.keys(g.attributes)) {
      if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    }
    if (!g.attributes.uv) {
      g.setAttribute(
        "uv",
        new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2),
      );
    }
    g.clearGroups();
    rel.multiplyMatrices(inv, obj.matrixWorld);
    // A mesh squashed flat on some axis is invisible, and its normals would turn to NaN.
    if (Math.abs(rel.determinant()) < 1e-12) {
      g.dispose();
      remove.push(obj);
      return;
    }
    g.applyMatrix4(rel);
    const key = `${obj.material.uuid}|${obj.castShadow ? 1 : 0}`;
    if (!buckets.has(key))
      buckets.set(key, { material: obj.material, cast: obj.castShadow, list: [] });
    buckets.get(key).list.push(g);
    remove.push(obj);
  });
  for (const o of remove) o.parent.remove(o);
  for (const { material, cast, list } of buckets.values()) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) continue;
    merged.userData.owned = true;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

/** Free a loaded model's GPU data: unlike robot parts, its geometry and materials are not owned. */
function disposeModel(root) {
  root.traverse((obj) => {
    obj.geometry?.dispose();
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const m of mats) m.dispose();
  });
}

function disposeTree(root) {
  root.traverse((obj) => {
    if (obj.geometry?.userData?.owned) obj.geometry.dispose();
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const m of mats) {
      if (!m.userData?.owned) continue;
      for (const v of Object.values(m)) if (v?.isTexture && v.userData?.owned) v.dispose();
      m.dispose();
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------------------------

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function valueNoiseCanvas(size, seed, cells, lo, hi) {
  const c = canvas(size, size);
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(size, size);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sm = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let v = 0;
      let amp = 0.55;
      let freq = cells;
      for (let o = 0; o < 3; o += 1) {
        const fx = (x / size) * freq;
        const fy = (y / size) * freq;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const tx = sm(fx - ix);
        const ty = sm(fy - iy);
        const a = hash2(ix % freq, iy % freq, seed + o);
        const b = hash2((ix + 1) % freq, iy % freq, seed + o);
        const cc = hash2(ix % freq, (iy + 1) % freq, seed + o);
        const d = hash2((ix + 1) % freq, (iy + 1) % freq, seed + o);
        v += lerp(lerp(a, b, tx), lerp(cc, d, tx), ty) * amp;
        amp *= 0.5;
        freq *= 2;
      }
      const i = (y * size + x) * 4;
      img.data[i] = lerp(lo[0], hi[0], v);
      img.data[i + 1] = lerp(lo[1], hi[1], v);
      img.data[i + 2] = lerp(lo[2], hi[2], v);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

let grainPattern = null;
function grainCanvas() {
  if (grainPattern) return grainPattern;
  const c = canvas(128, 128);
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random();
    img.data[i] = v > 0.5 ? 255 : 0;
    img.data[i + 1] = v > 0.5 ? 255 : 0;
    img.data[i + 2] = v > 0.5 ? 255 : 0;
    img.data[i + 3] = Math.floor(Math.abs(v - 0.5) * 34);
  }
  ctx.putImageData(img, 0, 0);
  grainPattern = c;
  return c;
}

function cobble(ctx, x, y, w, h, r) {
  ctx.fillStyle = "#8f846f";
  ctx.fillRect(x, y, w, h);
  const n = Math.round((w * h) / 140);
  for (let i = 0; i < n; i += 1) {
    const sx = x + r() * w;
    const sy = y + r() * h;
    const s = 4 + r() * 6;
    const tone = 150 + Math.floor(r() * 50);
    ctx.fillStyle = `rgb(${tone},${tone - 8},${tone - 22})`;
    ctx.beginPath();
    ctx.ellipse(sx, sy, s, s * (0.7 + r() * 0.3), r() * 3, 0, TAU);
    ctx.fill();
  }
}

function groundTexture(
  renderer,
  cells,
  buildingCells,
  seed,
  { lo = 0, n = 11, terrain = [] } = {},
) {
  // About 93 px per cell (1024 px for the compact 11-cell island), capped at 2048 px.
  const S = Math.min(2048, Math.ceil((n * 1024) / 11 / 64) * 64);
  const px = S / n;
  const c = canvas(S, S);
  const ctx = c.getContext("2d");
  const base = valueNoiseCanvas(192, seed * 10, 6, [58, 92, 38], [112, 150, 64]);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(base, 0, 0, S, S);
  ctx.fillStyle = ctx.createPattern(grainCanvas(), "repeat");
  ctx.fillRect(0, 0, S, S);
  // Mown lawn stripes
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = "#ffffff";
  for (let i = 0; i < n * 2; i += 2) ctx.fillRect(0, (i * px) / 2, S, px / 2);
  ctx.globalAlpha = 1;
  // Wilder, darker ground in the rim round the clearing
  ctx.fillStyle = "rgba(24,46,16,0.16)";
  ctx.fillRect(0, 0, S, px);
  ctx.fillRect(0, S - px, S, px);
  ctx.fillRect(0, px, px, S - 2 * px);
  ctx.fillRect(S - px, px, px, S - 2 * px);
  const r = rng(seed + 0.123);
  // Texture cells start at the island's first cell (negative once the village has grown).
  const tc = (cell) => ({ col: cell.col - lo, row: cell.row - lo });
  // Farmland and meadows in the rings a grown village has added
  for (const t of terrain) {
    const { col, row } = tc(t);
    const x = col * px;
    const y = row * px;
    if (t.kind === "field") {
      ctx.fillStyle = "#7a5a36";
      ctx.fillRect(x + 2, y + 2, px - 4, px - 4);
      const rows = 7;
      for (let i = 0; i < rows; i += 1) {
        const k = ((i + 0.5) / rows) * (px - 8) + 4;
        ctx.fillStyle = (col + row) % 3 === 0 ? "#c9a447" : "#6f9a3c";
        if (t.dir === "col") ctx.fillRect(x + k - 3, y + 5, 6, px - 10);
        else ctx.fillRect(x + 5, y + k - 3, px - 10, 6);
      }
    } else {
      ctx.fillStyle = "rgba(150,190,90,0.35)";
      ctx.fillRect(x, y, px, px);
      for (let i = 0; i < 26; i += 1) {
        ctx.fillStyle = ["#f1e9c6", "#e6c34a", "#c86aa8", "#9fb7ff"][i % 4];
        ctx.fillRect(x + r() * px, y + r() * px, 3, 3);
      }
    }
  }
  // Worn earth forecourts under buildings
  for (const cell0 of buildingCells) {
    const cell = tc(cell0);
    const gx = (cell.col + 0.5) * px;
    const gy = (cell.row + 0.5) * px;
    const grad = ctx.createRadialGradient(gx, gy, px * 0.2, gx, gy, px * 0.95);
    grad.addColorStop(0, "rgba(120,100,72,0.75)");
    grad.addColorStop(1, "rgba(120,100,72,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(gx - px, gy - px, px * 2, px * 2);
  }
  // Cobblestone paths
  const local = cells.map(tc);
  for (const cell of local) cobble(ctx, cell.col * px + 6, cell.row * px + 6, px - 12, px - 12, r);
  // Path joins between adjacent cells
  const key = new Set(local.map((cc) => `${cc.col},${cc.row}`));
  for (const cell of local) {
    if (key.has(`${cell.col + 1},${cell.row}`))
      cobble(ctx, (cell.col + 1) * px - 8, cell.row * px + 6, 16, px - 12, r);
    if (key.has(`${cell.col},${cell.row + 1}`))
      cobble(ctx, cell.col * px + 6, (cell.row + 1) * px - 8, px - 12, 16, r);
  }
  // Wildflowers
  for (let i = 0, count = Math.round((420 * n * n) / 121); i < count; i += 1) {
    const fx = r() * S;
    const fy = r() * S;
    const col = Math.floor(fx / px);
    const row = Math.floor(fy / px);
    if (key.has(`${col},${row}`)) continue;
    ctx.fillStyle = ["#f1e9c6", "#e6c34a", "#c86aa8", "#ffffff"][i % 4];
    ctx.globalAlpha = 0.55;
    ctx.fillRect(fx, fy, 2.5, 2.5);
  }
  ctx.globalAlpha = 0.045;
  ctx.strokeStyle = "#0e1a08";
  ctx.lineWidth = 2;
  for (let i = 1; i < n; i += 1) {
    ctx.beginPath();
    ctx.moveTo(i * px, 0);
    ctx.lineTo(i * px, S);
    ctx.moveTo(0, i * px);
    ctx.lineTo(S, i * px);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.userData.owned = true;
  return tex;
}

function waterNormalTexture() {
  const S = 256;
  const c = canvas(S, S);
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(S, S);
  // Strictly integer wave vectors (kx, ky) guarantee periodic tiling with zero grid seams.
  const waves = [
    [1, 2, 0.36, 0.2],
    [-2, 1, 0.34, 1.4],
    [3, -2, 0.26, 2.7],
    [-1, 4, 0.22, 0.9],
    [4, 3, 0.18, 3.6],
    [-5, 2, 0.15, 2.1],
    [6, -4, 0.11, 4.8],
    [-3, 7, 0.09, 1.1],
    [8, 5, 0.07, 5.2],
    [-9, -4, 0.06, 3.3],
    [11, -6, 0.045, 0.5],
    [-7, 12, 0.04, 4.1],
  ];
  const h = (x, y) => {
    let sum = 0;
    for (let w = 0; w < waves.length; w += 1) {
      const [kx, ky, amp, ph] = waves[w];
      sum += Math.sin(((kx * x + ky * y) / S) * TAU + ph) * amp;
    }
    return sum;
  };
  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      const dx = h(x + 1, y) - h(x - 1, y);
      const dy = h(x, y + 1) - h(x, y - 1);
      const n = new THREE.Vector3(-dx * 1.1, -dy * 1.1, 1).normalize();
      const i = (y * S + x) * 4;
      img.data[i] = Math.round((n.x * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function spriteTexture() {
  const c = canvas(64, 64);
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function waterfallTexture() {
  const c = canvas(64, 256);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "rgba(150,200,225,0.55)";
  ctx.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 70; i += 1) {
    ctx.fillStyle = `rgba(255,255,255,${0.2 + Math.random() * 0.5})`;
    ctx.fillRect(
      Math.random() * 64,
      Math.random() * 256,
      1 + Math.random() * 2,
      20 + Math.random() * 60,
    );
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Domain-specific screen art (video timeline, inbox, waveform, ...) for slates and billboards. */
function themedScreen(ctx, themeId, accent) {
  const W = 256;
  const H = 160;
  ctx.fillStyle = "#06121d";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, W, 14);
  if (themeId === "video") {
    ctx.fillStyle = "#0d2233";
    ctx.fillRect(8, 20, 150, 84);
    ctx.fillStyle = "#ff8a3a";
    ctx.beginPath();
    ctx.moveTo(72, 46);
    ctx.lineTo(72, 78);
    ctx.lineTo(98, 62);
    ctx.fill();
    const tracks = ["#4fd1a1", "#5ab0ff", "#e86aa6", "#ffb347"];
    tracks.forEach((c, i) => {
      for (let x = 8; x < W - 8; x += 22 + ((i * 13 + x) % 30)) {
        ctx.fillStyle = c;
        ctx.fillRect(x, 112 + i * 11, 16 + ((x * 7) % 24), 8);
      }
    });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(120, 108, 2, 50);
    return true;
  }
  if (themeId === "audio") {
    ctx.strokeStyle = "#4fd1a1";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 0; x < W; x += 2) {
      const y = 70 + Math.sin(x * 0.12) * Math.sin(x * 0.021) * 40;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    for (let i = 0; i < 16; i += 1) {
      ctx.fillStyle = i % 3 ? "#5ab0ff" : "#ffb347";
      const h = 8 + ((i * 37) % 34);
      ctx.fillRect(8 + i * 15, 152 - h, 10, h);
    }
    return true;
  }
  if (themeId === "email") {
    for (let i = 0; i < 6; i += 1) {
      const y = 22 + i * 22;
      ctx.fillStyle = i === 1 ? "#123d5a" : "#0d2233";
      ctx.fillRect(8, y, W - 16, 18);
      ctx.fillStyle = ["#4fd1a1", "#ffb347", accent, "#e86aa6"][i % 4];
      ctx.beginPath();
      ctx.arc(20, y + 9, 5, 0, TAU);
      ctx.fill();
      ctx.fillStyle = "#9fc4dd";
      ctx.fillRect(32, y + 5, 70 + ((i * 29) % 60), 3);
      ctx.fillStyle = "#4d6b80";
      ctx.fillRect(32, y + 11, 120 + ((i * 17) % 60), 2);
    }
    return true;
  }
  if (themeId === "commerce") {
    for (let i = 0; i < 8; i += 1) {
      const x = 8 + (i % 4) * 61;
      const y = 22 + Math.floor(i / 4) * 68;
      ctx.fillStyle = "#123049";
      ctx.fillRect(x, y, 54, 62);
      ctx.fillStyle = ["#4fd1a1", "#ffb347", accent, "#e86aa6"][i % 4];
      ctx.fillRect(x + 8, y + 6, 38, 30);
      ctx.fillStyle = "#ffd36e";
      ctx.fillRect(x + 6, y + 46, 22, 6);
    }
    return true;
  }
  if (themeId === "data" || themeId === "ai") {
    for (let i = 0; i < 12; i += 1) {
      const h = 14 + ((i * 53) % 90);
      ctx.fillStyle = i % 2 ? accent : "#4fd1a1";
      ctx.fillRect(10 + i * 20, 150 - h, 14, h);
    }
    ctx.strokeStyle = "#ffb347";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 12; i += 1) ctx.lineTo(17 + i * 20, 60 - Math.sin(i * 0.7) * 22 - i * 2);
    ctx.stroke();
    return true;
  }
  if (themeId === "game") {
    for (let y = 0; y < 9; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const v = (x * 7 + y * 13) % 11;
        ctx.fillStyle = v < 2 ? "#3b8f3f" : v < 3 ? "#8a6b3a" : v < 4 ? "#2c6f9e" : "#1d3b2a";
        ctx.fillRect(x * 16, 16 + y * 16, 15, 15);
      }
    }
    ctx.fillStyle = "#ffd36e";
    ctx.fillRect(100, 80, 12, 12);
    return true;
  }
  return false;
}

/** Glowing UI-wireframe screen used by the Market Hall facade and designer holo-slates. */
function uiScreenTexture(accent = "#5ab0ff", themeId = null) {
  const c = canvas(256, 160);
  const ctx = c.getContext("2d");
  if (themeId && themedScreen(ctx, themeId, accent)) {
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    return tex;
  }
  ctx.fillStyle = "#06121d";
  ctx.fillRect(0, 0, 256, 160);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 256, 16);
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = "#1d3b55";
  ctx.fillRect(6, 24, 52, 128);
  const tones = ["#4fd1a1", "#ffb347", accent, "#e86aa6"];
  for (let i = 0; i < 6; i += 1) {
    const x = 66 + (i % 3) * 62;
    const y = 26 + Math.floor(i / 3) * 64;
    ctx.fillStyle = "#123049";
    ctx.fillRect(x, y, 56, 56);
    ctx.fillStyle = tones[i % tones.length];
    ctx.fillRect(x + 6, y + 36, 44 * (0.35 + ((i * 37) % 60) / 100), 6);
    ctx.fillRect(x + 6, y + 8, 18, 18);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

// ---------------------------------------------------------------------------------------------
// Particles (sparks, smoke, water) — one Points draw per pool, custom shader with per-particle size
// ---------------------------------------------------------------------------------------------

const PARTICLE_VS = `
attribute float psize;
attribute float palpha;
attribute vec3 pcolor;
uniform float scale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = pcolor;
  vAlpha = palpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = psize * scale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const PARTICLE_FS = `
uniform sampler2D map;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 t = texture2D(map, gl_PointCoord);
  gl_FragColor = vec4(vColor, t.a * vAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

class Particles {
  constructor(max, additive, texture) {
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.a0 = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.grow = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    const attr = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", attr(this.pos, 3));
    g.setAttribute("pcolor", attr(this.col, 3));
    g.setAttribute("psize", attr(this.size, 1));
    g.setAttribute("palpha", attr(this.alpha, 1));
    g.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: { map: { value: texture }, scale: { value: 500 } },
      vertexShader: PARTICLE_VS,
      fragmentShader: PARTICLE_FS,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 12 : 11;
    this.geometry = g;
  }

  emit(x, y, z, vx, vy, vz, life, size, r, g, b, alpha = 1, grav = 0, grow = 0) {
    let i = this.count;
    if (i >= this.max) i = Math.floor(Math.random() * this.max);
    else this.count += 1;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([r, g, b], i * 3);
    this.size[i] = size;
    this.alpha[i] = alpha;
    this.a0[i] = alpha;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.grav[i] = grav;
    this.grow[i] = grow;
  }

  update(dt) {
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        const last = this.count - 1;
        if (i !== last) {
          this.pos.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.vel.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.col.copyWithin(i * 3, last * 3, last * 3 + 3);
          for (const arr of [
            this.size,
            this.alpha,
            this.a0,
            this.life,
            this.maxLife,
            this.grav,
            this.grow,
          ])
            arr[i] = arr[last];
        }
        this.count -= 1;
        continue;
      }
      const k = i * 3;
      this.vel[k + 1] -= this.grav[i] * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      const f = this.life[i] / this.maxLife[i];
      this.alpha[i] = this.a0[i] * Math.min(1, f * 1.6);
      i += 1;
    }
    this.geometry.setDrawRange(0, this.count);
    for (const name of ["position", "pcolor", "psize", "palpha"])
      this.geometry.attributes[name].needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------------------------
// Sky dome, stars, environment
// ---------------------------------------------------------------------------------------------

const SKY_VS = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SKY_FS = `
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 bottom;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float sunSharp;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(horizon, top, pow(h, 0.5)) : mix(horizon, bottom, pow(-h, 0.35));
  float s = max(dot(d, normalize(sunDir)), 0.0);
  col += sunColor * (pow(s, sunSharp) * 8.0 + pow(s, 10.0) * 0.28);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeSkyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      top: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      bottom: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() },
      sunSharp: { value: 900 },
    },
    vertexShader: SKY_VS,
    fragmentShader: SKY_FS,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

const SKY = {
  day: { top: 0x3b78c9, horizon: 0xcfe2ef, bottom: 0x8fa7b3, sun: 0xfff0d0, sharp: 900 },
  night: { top: 0x040818, horizon: 0x1b2746, bottom: 0x060a14, sun: 0x9fb6ff, sharp: 2600 },
};

function applySky(material, night, sunDir) {
  const u = material.uniforms;
  const c = (a, b) => new THREE.Color(a).lerp(new THREE.Color(b), night);
  u.top.value.copy(c(SKY.day.top, SKY.night.top));
  u.horizon.value.copy(c(SKY.day.horizon, SKY.night.horizon));
  u.bottom.value.copy(c(SKY.day.bottom, SKY.night.bottom));
  u.sunColor.value.copy(c(SKY.day.sun, SKY.night.sun)).multiplyScalar(night > 0.5 ? 0.6 : 1);
  u.sunSharp.value = SKY.day.sharp + (SKY.night.sharp - SKY.day.sharp) * night;
  u.sunDir.value.copy(sunDir);
}

function buildEnvironment(renderer, night) {
  const env = new THREE.Scene();
  const skyMat = makeSkyMaterial();
  applySky(skyMat, night, new THREE.Vector3(-0.5, 0.7, 0.6));
  env.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(48, 32),
    new THREE.MeshBasicMaterial({ color: night ? 0x06080c : 0x3c4a30 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -4;
  env.add(ground);
  const panel = new THREE.MeshBasicMaterial({
    color: new THREE.Color(night ? 0x5a6a9a : 0xffffff).multiplyScalar(night ? 1.2 : 3),
  });
  for (const [x, y, z, w, h] of [
    [-18, 22, 10, 18, 5],
    [16, 18, -14, 12, 4],
    [0, 30, -20, 26, 3],
  ]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), panel);
    p.position.set(x, y, z);
    p.lookAt(0, 0, 0);
    env.add(p);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.035);
  pmrem.dispose();
  env.traverse((o) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
  return rt.texture;
}

// ---------------------------------------------------------------------------------------------
// Terrain & scenery
// ---------------------------------------------------------------------------------------------

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(r, 0);
  s.lineTo(w - r, 0);
  s.quadraticCurveTo(w, 0, w, r);
  s.lineTo(w, h - r);
  s.quadraticCurveTo(w, h, w - r, h);
  s.lineTo(r, h);
  s.quadraticCurveTo(0, h, 0, h - r);
  s.lineTo(0, r);
  s.quadraticCurveTo(0, 0, r, 0);
  return s;
}

function islandBody(seed, size = ISLAND_SIZE) {
  const bevel = 0.45;
  const depth = 3.0;
  const g = new THREE.ExtrudeGeometry(roundedRect(size, size, 1.1), {
    depth,
    steps: 5,
    bevelEnabled: true,
    bevelThickness: 0.4,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 5,
  });
  g.rotateX(Math.PI / 2);
  g.computeBoundingBox();
  g.translate(0, -SLAB - g.boundingBox.max.y, 0);
  g.computeBoundingBox();
  const { min, max } = g.boundingBox;
  const pos = g.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const earth = new THREE.Color(0x6b4a2f);
  const rock = new THREE.Color(0x7c766f);
  const deep = new THREE.Color(0x4a4643);
  const c = new THREE.Color();
  const cx = size / 2;
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    if (y < -SLAB - 0.55) {
      const n = hash2(Math.round(x * 4), Math.round(z * 4) + Math.round(y * 4) * 31, seed) - 0.5;
      const dx = x - cx;
      const dz = z - cx;
      const len = Math.hypot(dx, dz) || 1;
      x += (dx / len) * n * 0.5;
      z += (dz / len) * n * 0.5;
      pos.setX(i, x);
      pos.setZ(i, z);
    }
    const t = (y - min.y) / (max.y - min.y);
    if (t > 0.86) c.copy(earth);
    else if (t > 0.45) c.copy(rock).lerp(earth, (t - 0.45) / 0.6);
    else c.copy(deep).lerp(rock, t / 0.45);
    const j = 0.88 + hash2(Math.round(x * 3), Math.round(y * 5), seed + 3) * 0.24;
    colors.set([c.r * j, c.g * j, c.b * j], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  g.userData.owned = true;
  return g;
}

function makeTree(g, x, z, r, kind) {
  const s = 0.75 + r() * 0.55;
  if (kind === 0) {
    cyl(g, M.bark, x, 0.45 * s, z, 0.09 * s, 0.9 * s, 8);
    for (let i = 0; i < 3; i += 1) {
      P(
        g,
        G.cone(9),
        [M.leafC, M.leafA, M.leafC][i],
        x,
        (0.95 + i * 0.5) * s,
        z,
        (0.75 - i * 0.18) * s,
        1.0 * s,
        (0.75 - i * 0.18) * s,
        0,
        r() * 3,
        0,
      );
    }
  } else {
    cyl(g, M.bark, x, 0.5 * s, z, 0.1 * s, 1.0 * s, 8);
    const leaves = [M.leafA, M.leafB, M.leafC];
    for (let i = 0; i < 4; i += 1) {
      const a = r() * TAU;
      const d = i === 0 ? 0 : 0.3 * s;
      const rr = (i === 0 ? 0.62 : 0.42 + r() * 0.15) * s;
      P(
        g,
        G.ico(1),
        leaves[(i + kind) % 3],
        x + Math.cos(a) * d,
        (1.35 + (i === 0 ? 0.2 : r() * 0.35)) * s,
        z + Math.sin(a) * d,
        rr,
        rr * 0.9,
        rr,
        r(),
        r(),
        r(),
      );
    }
  }
}

function makeLantern(g, x, z) {
  cyl(g, M.steelDark, x, 0.08, z, 0.09, 0.16, 10);
  cyl(g, M.steelDark, x, 0.85, z, 0.035, 1.5, 8);
  box(g, M.steelDark, x, 1.62, z, 0.2, 0.04, 0.2);
  const head = box(g, M.lamp, x, 1.5, z, 0.15, 0.2, 0.15);
  head.castShadow = false;
  P(g, G.cone(4), M.steelDark, x, 1.72, z, 0.16, 0.14, 0.16, 0, Math.PI / 4, 0);
}

// ---------------------------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------------------------

function windowsAround(g, w, d, y0, floors, h = 0.42, spacing = 0.62, inset = 0.012) {
  for (let f = 0; f < floors; f += 1) {
    const y = y0 + f * 0.9;
    const nx = Math.max(1, Math.floor((w - 0.5) / spacing));
    for (let i = 0; i < nx; i += 1) {
      const x = -((nx - 1) * spacing) / 2 + i * spacing;
      box(g, M.window, x, y, d / 2 + inset, 0.28, h, 0.04);
      box(g, M.window, x, y, -d / 2 - inset, 0.28, h, 0.04);
    }
    const nz = Math.max(1, Math.floor((d - 0.5) / spacing));
    for (let i = 0; i < nz; i += 1) {
      const z = -((nz - 1) * spacing) / 2 + i * spacing;
      box(g, M.window, w / 2 + inset, y, z, 0.04, h, 0.28);
      box(g, M.window, -w / 2 - inset, y, z, 0.04, h, 0.28);
    }
  }
}

function gableRoof(g, m, w, d, y, h, along = "x") {
  if (along === "x") P(g, G.prism(), m, 0, y, 0, d + 0.25, h, w + 0.25, 0, Math.PI / 2, 0);
  else P(g, G.prism(), m, 0, y, 0, w + 0.25, h, d + 0.25);
}

function gearMesh(parent, m, r, teeth, depth = 0.12) {
  const gear = new THREE.Group();
  P(gear, G.cyl(28), m, 0, 0, 0, r * 0.82, depth, r * 0.82);
  P(gear, G.cyl(16), M.steelDark, 0, 0, 0, r * 0.25, depth * 1.6, r * 0.25);
  for (let i = 0; i < teeth; i += 1) {
    const a = (i / teeth) * TAU;
    P(
      gear,
      G.box(),
      m,
      Math.cos(a) * r * 0.88,
      0,
      Math.sin(a) * r * 0.88,
      r * 0.22,
      depth,
      r * 0.16,
      0,
      -a,
      0,
    );
  }
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * TAU;
    P(
      gear,
      G.cyl(8),
      M.steelDark,
      Math.cos(a) * r * 0.52,
      0,
      Math.sin(a) * r * 0.52,
      r * 0.12,
      depth * 1.2,
      r * 0.12,
    );
  }
  parent.add(gear);
  return gear;
}

function smokeFrom(fx, pos, rate, dt, night) {
  if (Math.random() > rate * dt * 60) return;
  const tone = night ? 0.22 : 0.62;
  fx.smoke.emit(
    pos.x + (Math.random() - 0.5) * 0.1,
    pos.y,
    pos.z + (Math.random() - 0.5) * 0.1,
    0.15 + Math.random() * 0.1,
    0.55 + Math.random() * 0.3,
    0.05,
    3.2,
    0.35,
    tone,
    tone,
    tone * 1.04,
    0.45,
    -0.05,
    0.55,
  );
}

const BUILDERS = {
  guard_tower(b, k) {
    const g = new THREE.Group();
    const H = 4.4 + k.floors * 0.9;
    const R = 0.78;
    cyl(g, M.stoneDark, 0, 0.3, 0, R + 0.28, 0.6, 22);
    P(g, G.taper(0.9, 22), M.stone, 0, 0.6 + H / 2, 0, R, H, R);
    for (let y = 1.6; y < H; y += 1.25)
      cyl(g, M.stoneDark, 0, y, 0, R * (1 - (y / H) * 0.1) + 0.03, 0.12, 22);
    for (let y = 1.4, f = 0; y < H - 0.3; y += 0.95, f += 1) {
      for (let i = 0; i < 4; i += 1) {
        const a = (i / 4) * TAU + (f % 2) * 0.6 + Math.PI / 4;
        const rr = R * (1 - (y / H) * 0.1) + 0.005;
        box(g, M.window, Math.sin(a) * rr, y, Math.cos(a) * rr, 0.12, 0.42, 0.05, 0, a, 0);
      }
    }
    box(g, M.woodDark, 0, 1.05, R + 0.03, 0.5, 0.9, 0.08);
    P(g, G.cyl(16), M.woodDark, 0, 1.5, R + 0.03, 0.25, 0.08, 0.25, Math.PI / 2, 0, 0);
    const top = 0.6 + H;
    cyl(g, M.stoneDark, 0, top + 0.12, 0, R * 0.9 + 0.32, 0.3, 22);
    cyl(g, M.stone, 0, top + 0.35, 0, R * 0.9 + 0.36, 0.18, 22);
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU;
      const rr = R * 0.9 + 0.26;
      box(g, M.stone, Math.sin(a) * rr, top + 0.6, Math.cos(a) * rr, 0.25, 0.34, 0.16, 0, a, 0);
    }
    // Security crest: steel hex shield with glowing red core
    P(g, G.cyl(6), M.steel, 0, 2.8, R - 0.02, 0.36, 0.08, 0.36, Math.PI / 2, 0, 0);
    P(g, G.cyl(6), glow(0xff3322, 2.4), 0, 2.8, R + 0.03, 0.2, 0.04, 0.2, Math.PI / 2, 0, 0);
    const pivot = dynamic(g, 0, top + 0.45, 0);
    box(pivot, M.steelDark, 0, 0.12, 0, 0.5, 0.06, 0.12);
    cyl(pivot, M.steelDark, 0, 0.3, 0, 0.2, 0.36, 18, Math.PI / 2, 0, 0);
    const lens = cyl(pivot, glow(0xfff2cc, 4), 0, 0.3, 0.19, 0.17, 0.03, 18, Math.PI / 2, 0, 0);
    lens.castShadow = false;
    const beamMat = owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xfff0c8).multiplyScalar(1.6),
        transparent: true,
        opacity: 0.1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const beam = P(pivot, G.beam(), beamMat, 0, 0.3, 0.2, 1.3, 1.3, 10, 0.32, 0, 0);
    beam.castShadow = false;
    beam.receiveShadow = false;
    return {
      group: g,
      top: top + 1.2,
      anim(t, dt, s) {
        pivot.rotation.y = t * (s.active ? 0.9 : 0.3);
        beamMat.opacity = (0.03 + 0.2 * s.night) * (s.active ? 1.25 : 0.8);
      },
    };
  },

  workshop(b, k) {
    const g = new THREE.Group();
    const W = 3.0;
    const D = 2.4;
    const H = 1.8 + k.floors * 0.9;
    box(g, M.concrete, 0, 0.12, 0, W + 0.2, 0.24, D + 0.2);
    box(g, M.brick, 0, 0.24 + H / 2, 0, W, H, D);
    for (let x = -W / 2; x <= W / 2 + 0.01; x += W / 4)
      box(g, M.brickDark, x, 0.24 + H / 2, D / 2 + 0.02, 0.14, H, 0.06);
    windowsAround(g, W, D, 1.05, k.floors + 1);
    // Roller door
    box(g, M.steelDark, 0.55, 0.85, D / 2 + 0.03, 1.1, 1.2, 0.05);
    for (let y = 0.35; y < 1.45; y += 0.12)
      box(g, M.steel, 0.55, y, D / 2 + 0.06, 1.08, 0.03, 0.02);
    // Sawtooth factory roof with north lights
    const roofY = 0.24 + H;
    for (let i = 0; i < 3; i += 1) {
      const x = -W / 2 + W / 6 + (i * W) / 3;
      P(g, G.prism(), M.slate, x, roofY, 0, W / 3, 0.7, D + 0.15);
      box(g, M.glass, x + W / 6 - 0.04, roofY + 0.34, 0, 0.04, 0.6, D);
    }
    // Chimney
    cyl(g, M.brickDark, -W / 2 + 0.4, roofY + 0.9, -D / 2 + 0.4, 0.2, 1.8, 14);
    cyl(g, M.steelDark, -W / 2 + 0.4, roofY + 1.85, -D / 2 + 0.4, 0.24, 0.12, 14);
    const chimneyTop = new THREE.Vector3(-W / 2 + 0.4, roofY + 1.95, -D / 2 + 0.4);
    // Wall gear (spins when active)
    const gearPivot = dynamic(g, W / 2 + 0.1, 0.24 + H * 0.55, -0.3);
    const gear = gearMesh(gearPivot, M.brass, Math.min(0.75, H * 0.32), 12);
    gear.rotation.z = Math.PI / 2;
    // Yard props
    for (const [x, z, c] of [
      [1.75, 0.6, M.redPaint],
      [1.75, 0.95, M.steel],
      [-1.75, 1.0, M.redPaint],
    ])
      cyl(g, c, x, 0.3, z, 0.17, 0.6, 14);
    box(g, M.wood, -1.6, 0.22, 1.5, 0.45, 0.44, 0.45, 0, 0.3, 0);
    box(g, M.wood, -1.15, 0.18, 1.55, 0.36, 0.36, 0.36, 0, -0.2, 0);
    return {
      group: g,
      top: roofY + 1.4,
      anim(t, dt, s) {
        gearPivot.rotation.x = t * (s.active ? 1.6 : 0.15);
        if (s.motion)
          smokeFrom(s.fx, k.local(chimneyTop), s.active ? 0.55 : 0.12, dt, s.night > 0.5);
      },
    };
  },

  signal_post(b, k) {
    const g = new THREE.Group();
    const H = 6.0 + k.floors * 0.9;
    box(g, M.concrete, 0.7, 0.5, 0.75, 1.0, 1.0, 0.8);
    box(g, M.slate, 0.7, 1.05, 0.75, 1.1, 0.1, 0.9);
    box(g, M.window, 0.7, 0.62, 1.16, 0.34, 0.3, 0.03);
    const legs = [
      [-0.6, -0.6],
      [0.6, -0.6],
      [0.6, 0.6],
      [-0.6, 0.6],
    ];
    const at = (lx, lz, y) => {
      const f = 1 - (y / H) * 0.78;
      return new THREE.Vector3(lx * f - 0.3, y, lz * f - 0.3);
    };
    for (const [lx, lz] of legs) strut(g, M.steel, at(lx, lz, 0), at(lx, lz, H), 0.05);
    for (let y = 0.8; y < H; y += 0.9) {
      for (let i = 0; i < 4; i += 1) {
        const [ax, az] = legs[i];
        const [bx, bz] = legs[(i + 1) % 4];
        strut(g, M.steel, at(ax, az, y), at(bx, bz, y), 0.022);
        strut(g, M.steelDark, at(ax, az, y), at(bx, bz, Math.min(H, y + 0.9)), 0.016);
      }
    }
    const crown = dynamic(g, -0.3, H + 0.05, -0.3);
    cyl(crown, M.steelDark, 0, 0, 0, 0.12, 0.25, 12);
    const dish = P(
      crown,
      G.hemi(),
      M.whitePaint,
      0,
      0.35,
      0.25,
      0.55,
      0.22,
      0.55,
      -Math.PI / 2 + 0.35,
      0,
      0,
    );
    dish.material = M.whitePaint;
    strut(
      crown,
      M.steel,
      new THREE.Vector3(0, 0.35, 0.25),
      new THREE.Vector3(0, 0.45, 0.72),
      0.015,
    );
    const beacon = P(g, G.sphere(12), glow(0xff2a1a, 0.4), -0.3, H + 0.95, -0.3, 0.09, 0.09, 0.09);
    beacon.material = owned(beacon.material.clone());
    beacon.castShadow = false;
    beacon.userData.dynamic = true;
    strut(
      g,
      M.steel,
      new THREE.Vector3(-0.3, H, -0.3),
      new THREE.Vector3(-0.3, H + 0.9, -0.3),
      0.02,
    );
    return {
      group: g,
      top: H + 1.4,
      anim(t, dt, s) {
        crown.rotation.y = t * (s.active ? 1.2 : 0.25);
        beacon.material.emissiveIntensity = Math.sin(t * 3.2) > 0.2 ? 5 : 0.3;
      },
    };
  },

  archive(b, k) {
    const g = new THREE.Group();
    const W = 3.0;
    const D = 2.3;
    const H = 1.9 + k.floors * 0.9;
    for (let i = 0; i < 3; i += 1)
      box(
        g,
        M.stone,
        0,
        0.08 + i * 0.16,
        0.15 - i * 0.04,
        W + 0.6 - i * 0.2,
        0.16,
        D + 0.75 - i * 0.2,
      );
    box(g, M.plaster, 0, 0.48 + H / 2, -0.25, W - 0.3, H, D - 0.6);
    windowsAround(g, W - 0.3, D - 0.6, 1.2, k.floors + 1, 0.55, 0.7);
    for (let i = 0; i < 6; i += 1) {
      const x = -W / 2 + 0.25 + (i * (W - 0.5)) / 5;
      cyl(g, M.plaster, x, 0.48 + H / 2, D / 2 - 0.05, 0.11, H, 14);
      box(g, M.stone, x, 0.5, D / 2 - 0.05, 0.28, 0.06, 0.28);
      box(g, M.stone, x, 0.46 + H, D / 2 - 0.05, 0.28, 0.08, 0.28);
    }
    box(g, M.stone, 0, 0.56 + H, 0, W + 0.1, 0.18, D + 0.05);
    P(g, G.prism(), M.stone, 0, 0.65 + H, D / 2 - 0.12, W + 0.1, 0.55, 0.3);
    P(g, G.prism(), M.copper, 0, 0.65 + H, -0.25, W, 0.5, D - 0.4);
    // Patina dome with lantern
    P(g, G.hemi(), M.copper, 0, 1.0 + H, -0.3, 0.65, 0.6, 0.65);
    cyl(g, M.plaster, 0, 1.7 + H, -0.3, 0.12, 0.25, 10);
    box(g, M.woodDark, 0, 0.95, D / 2 - 0.62, 0.6, 0.9, 0.06);
    return { group: g, top: H + 2.2, anim() {} };
  },

  proving_ground(b, k) {
    const g = new THREE.Group();
    cyl(g, M.sand, 0, 0.04, 0, 1.75, 0.08, 40);
    for (let i = 0; i < 28; i += 1) {
      const a = (i / 28) * TAU;
      if (Math.abs(Math.sin(a / 2 - Math.PI / 4 + Math.PI / 4)) < 0.12) continue;
      if (a > Math.PI * 0.1 && a < Math.PI * 0.4) continue; // gate gap facing camera
      box(g, M.stone, Math.sin(a) * 1.85, 0.3, Math.cos(a) * 1.85, 0.42, 0.6, 0.22, 0, a, 0);
    }
    // Central test rig with scanning halo
    box(g, M.steelDark, 0, 0.55, 0, 0.36, 1.1, 0.36);
    box(g, glow(0x3fa0ff, 1.6), 0, 0.85, 0.185, 0.22, 0.3, 0.01);
    const ringPivot = dynamic(g, 0, 0.3, 0);
    const ring = P(
      ringPivot,
      G.torus(0.45, 0.025, TAU, 48),
      holo(0x4fc3ff, 0.9, 2.4),
      0,
      0,
      0,
      1,
      1,
      1,
      Math.PI / 2,
      0,
      0,
    );
    ring.castShadow = false;
    // Floodlights
    for (const [x, z] of [
      [-1.6, -1.2],
      [1.6, -1.2],
    ]) {
      cyl(g, M.steelDark, x, 1.2, z, 0.04, 2.4, 8);
      const head = box(g, M.lamp, x, 2.45, z, 0.3, 0.16, 0.1, -0.5, x > 0 ? -0.6 : 0.6, 0);
      head.castShadow = false;
    }
    // Gate posts with status lamps
    const lamps = [];
    const gates = Math.max(1, k.gates);
    for (let i = 0; i < gates; i += 1) {
      const a = Math.PI * 0.12 + (i / Math.max(1, gates - 1 || 1)) * Math.PI * 0.26;
      const x = Math.sin(a) * 2.05;
      const z = Math.cos(a) * 2.05;
      box(g, M.stoneDark, x, 0.55, z, 0.18, 1.1, 0.18);
      const lamp = P(
        g,
        G.sphere(14),
        owned(glow(0x667080, 0.4).clone()),
        x,
        1.22,
        z,
        0.13,
        0.13,
        0.13,
      );
      lamp.castShadow = false;
      lamp.userData.dynamic = true;
      lamps.push(lamp);
    }
    const tone = {
      pass: new THREE.Color(0x22e07a),
      fail: new THREE.Color(0xff3030),
      running: new THREE.Color(0xffb020),
      unknown: new THREE.Color(0x6a7484),
    };
    return {
      group: g,
      top: 2.9,
      anim(t, dt, s) {
        const running = s.active || (s.gates ?? []).some((gv) => gv.status === "running");
        ringPivot.position.y = 0.25 + (running ? (Math.sin(t * 2.2) * 0.5 + 0.5) * 0.85 : 0);
        ring.material.opacity = running ? 0.9 : 0.25;
        lamps.forEach((lamp, i) => {
          const st = s.gates?.[i]?.status ?? "unknown";
          lamp.material.emissive.copy(tone[st] ?? tone.unknown);
          lamp.material.emissiveIntensity =
            st === "running" ? 2 + Math.sin(t * 8) * 1.5 : st === "unknown" ? 0.4 : 3;
        });
      },
    };
  },

  market_hall(b, k) {
    const g = new THREE.Group();
    const W = 3.2;
    const D = 2.6;
    const H = 1.7 + k.floors * 0.9;
    box(g, M.concrete, 0, 0.1, 0, W + 0.3, 0.2, D + 0.3);
    box(g, M.glass, 0, 0.2 + H / 2, 0, W, H, D);
    for (let x = -W / 2; x <= W / 2 + 0.01; x += W / 5) {
      box(g, M.steelDark, x, 0.2 + H / 2, D / 2 + 0.01, 0.06, H, 0.06);
      box(g, M.steelDark, x, 0.2 + H / 2, -D / 2 - 0.01, 0.06, H, 0.06);
    }
    for (let y = 0.2; y <= 0.2 + H + 0.01; y += 0.9)
      box(g, M.steelDark, 0, y, D / 2 + 0.01, W, 0.06, 0.06);
    box(g, M.whitePaint, 0, 0.3 + H, 0, W + 0.4, 0.2, D + 0.4);
    const screenTex = uiScreenTexture("#5ab0ff", k.theme);
    screenTex.userData.owned = true;
    const screenMat = owned(
      new THREE.MeshStandardMaterial({
        color: 0x000000,
        emissive: 0xffffff,
        emissiveMap: screenTex,
        emissiveIntensity: 1.3,
        roughness: 0.3,
      }),
    );
    const screens = [];
    for (let i = 0; i < 3; i += 1) {
      const sc = P(g, G.plane(), screenMat, -W / 3 + (i * W) / 3, 0.9, D / 2 - 0.08, 0.85, 0.55, 1);
      sc.castShadow = false;
      screens.push(sc);
    }
    // Striped awning
    for (let i = 0; i < 8; i += 1) {
      const x = -W / 2 + W / 16 + (i * W) / 8;
      box(
        g,
        i % 2 ? M.whitePaint : M.redPaint,
        x,
        0.2 + Math.min(H, 1.9) + 0.02,
        D / 2 + 0.38,
        W / 8,
        0.04,
        0.8,
        0.35,
        0,
        0,
      );
    }
    // Rooftop billboard
    const billboard = dynamic(g, 0, 0.4 + H, -0.2);
    box(billboard, M.steelDark, -0.7, 0.35, 0, 0.06, 0.7, 0.06);
    box(billboard, M.steelDark, 0.7, 0.35, 0, 0.06, 0.7, 0.06);
    box(billboard, M.steelDark, 0, 0.95, -0.02, 1.9, 0.8, 0.06);
    const bbTex = uiScreenTexture("#ff7ab8", k.theme);
    bbTex.userData.owned = true;
    bbTex.repeat.set(0.6, 1);
    const bbMat = owned(
      new THREE.MeshStandardMaterial({
        color: 0,
        emissive: 0xffffff,
        emissiveMap: bbTex,
        emissiveIntensity: 1.6,
      }),
    );
    const bb = P(billboard, G.plane(), bbMat, 0, 0.95, 0.015, 1.8, 0.72, 1);
    bb.castShadow = false;
    return {
      group: g,
      top: H + 1.8,
      anim(t, dt, s) {
        bbTex.offset.x = (t * (s.active ? 0.08 : 0.02)) % 1;
        screenTex.offset.x = Math.floor(t * (s.active ? 1.2 : 0.3)) * 0.12;
        screenMat.emissiveIntensity = (s.active ? 1.6 : 0.8) + s.night * 0.8;
        bbMat.emissiveIntensity = 1.2 + s.night * 1.4;
      },
    };
  },

  town_square(b, k) {
    const g = new THREE.Group();
    cyl(g, M.stone, 0, 0.04, 0, 1.7, 0.08, 48);
    cyl(g, M.stoneDark, 0, 0.05, 0, 1.25, 0.09, 48);
    cyl(g, M.stone, 0, 0.22, 0, 0.95, 0.36, 36);
    const water = cyl(g, std("pool", 0x2c7896, 0.05, 0.3), 0, 0.37, 0, 0.86, 0.04, 36);
    water.castShadow = false;
    cyl(g, M.stone, 0, 0.75, 0, 0.12, 0.9, 14);
    cyl(g, M.stone, 0, 1.2, 0, 0.42, 0.1, 24);
    cyl(g, M.stone, 0, 1.4, 0, 0.06, 0.35, 10);
    const spout = new THREE.Vector3(0, 1.6, 0);
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const x = Math.cos(a) * 1.45;
      const z = Math.sin(a) * 1.45;
      box(g, M.wood, x, 0.28, z, 0.62, 0.06, 0.22, 0, -a + Math.PI / 2, 0);
      box(g, M.steelDark, x, 0.14, z, 0.5, 0.24, 0.06, 0, -a + Math.PI / 2, 0);
    }
    return {
      group: g,
      top: 2.3,
      anim(t, dt, s) {
        if (!s.motion) return;
        const n = s.active ? 4 : 2;
        const p = k.local(spout);
        for (let i = 0; i < n; i += 1) {
          const a = Math.random() * TAU;
          const v = 0.55 + Math.random() * 0.25;
          s.fx.water.emit(
            p.x,
            p.y,
            p.z,
            Math.cos(a) * v,
            2.2 + Math.random() * 0.6,
            Math.sin(a) * v,
            0.95,
            0.07,
            0.75,
            0.9,
            1.0,
            0.8,
            5.5,
            0,
          );
        }
      },
    };
  },

  bridge(b, k) {
    const g = new THREE.Group();
    const L = CELL + 1.2;
    box(g, M.stone, 0, 0.18, 0, 1.3, 0.12, L - 0.6);
    for (const s of [-1, 1]) {
      box(g, M.stone, 0, 0.08, s * (L / 2 - 0.3), 1.3, 0.16, 0.6, s * 0.18, 0, 0);
      box(g, M.stoneDark, s * 0.6, 0.38, 0, 0.1, 0.3, L - 0.4);
      for (let i = 0; i < 4; i += 1)
        cyl(g, M.stone, s * 0.6, 0.6, -L / 2 + 0.5 + (i * (L - 1)) / 3, 0.06, 0.16, 8);
    }
    P(
      g,
      G.torus(0.62, 0.16, Math.PI, 20),
      M.stoneDark,
      -0.45,
      -0.2,
      0,
      1,
      0.75,
      1,
      0,
      Math.PI / 2,
      0,
    );
    P(
      g,
      G.torus(0.62, 0.16, Math.PI, 20),
      M.stoneDark,
      0.45,
      -0.2,
      0,
      1,
      0.75,
      1,
      0,
      Math.PI / 2,
      0,
    );
    return { group: g, top: 1.6, anim() {} };
  },

  vault(b, k) {
    const g = new THREE.Group();
    const W = 2.6;
    const D = 2.0;
    const H = 1.5 + k.floors * 0.7;
    box(g, M.concrete, -0.25, H / 2, -0.1, W, H, D);
    box(g, M.stoneDark, -0.25, H + 0.06, -0.1, W + 0.12, 0.14, D + 0.12);
    for (const x of [-W / 2 + 0.1, W / 2 - 0.6])
      box(g, M.steelDark, x, H / 2, D / 2 - 0.08, 0.12, H, 0.06);
    // Vault door
    cyl(g, M.steelDark, -0.3, 0.75, D / 2 - 0.06, 0.66, 0.12, 32, Math.PI / 2, 0, 0);
    cyl(g, M.steel, -0.3, 0.75, D / 2 - 0.02, 0.58, 0.1, 32, Math.PI / 2, 0, 0);
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU;
      cyl(
        g,
        M.brass,
        -0.3 + Math.cos(a) * 0.5,
        0.75 + Math.sin(a) * 0.5,
        D / 2 + 0.04,
        0.03,
        0.04,
        8,
        Math.PI / 2,
        0,
        0,
      );
    }
    const wheel = dynamic(g, -0.3, 0.75, D / 2 + 0.08);
    P(wheel, G.torus(0.22, 0.025, TAU, 32), M.brass, 0, 0, 0);
    for (let i = 0; i < 3; i += 1)
      box(wheel, M.brass, 0, 0, 0, 0.5, 0.035, 0.035, 0, 0, (i / 3) * Math.PI);
    // Database silos with glowing data bands
    const bands = [];
    for (const [x, z] of [
      [1.35, 0.55],
      [1.35, -0.45],
    ]) {
      for (let i = 0; i < 3; i += 1) {
        cyl(g, M.steel, x, 0.25 + i * 0.5, z, 0.36, 0.42, 28);
        const band = cyl(
          g,
          owned(glow(0x34d1ff, 1.2).clone()),
          x,
          0.48 + i * 0.5,
          z,
          0.37,
          0.05,
          28,
        );
        band.castShadow = false;
        band.userData.dynamic = true;
        bands.push(band);
      }
      P(g, G.hemi(), M.steel, x, 1.45, z, 0.36, 0.14, 0.36);
    }
    strut(
      g,
      M.steelDark,
      new THREE.Vector3(0.95, 1.1, 0.55),
      new THREE.Vector3(1.05, 1.1, 0.55),
      0.06,
    );
    return {
      group: g,
      top: Math.max(H, 1.6) + 0.9,
      anim(t, dt, s) {
        wheel.rotation.z = t * (s.active ? 1.4 : 0.05);
        bands.forEach((band, i) => {
          const wave = Math.sin(t * (s.active ? 5 : 1.2) - i * 0.9) * 0.5 + 0.5;
          band.material.emissiveIntensity = (s.active ? 1.2 : 0.4) + wave * (s.active ? 3 : 0.6);
        });
      },
    };
  },

  engine_house(b, k) {
    const g = new THREE.Group();
    const W = 2.8;
    const D = 2.3;
    const H = 2.0 + k.floors * 0.85;
    box(g, M.concrete, 0, 0.12, 0, W + 0.25, 0.24, D + 0.25);
    box(g, M.brick, -0.1, 0.24 + H / 2, 0, W - 0.2, H, D);
    windowsAround(g, W - 0.2, D, 1.15, k.floors + 1, 0.5);
    gableRoof(g, M.slate, W - 0.2, D, 0.24 + H, 0.9, "x");
    // Smokestacks with red/white bands
    const stacks = [];
    for (const [x, z] of [
      [-0.9, -0.55],
      [-0.35, -0.75],
    ]) {
      const sh = H + 2.0;
      cyl(g, M.brickDark, x, sh / 2, z, 0.17, sh, 14);
      cyl(g, M.redPaint, x, sh - 0.35, z, 0.18, 0.2, 14);
      cyl(g, M.whitePaint, x, sh - 0.15, z, 0.18, 0.2, 14);
      stacks.push(new THREE.Vector3(x, sh + 0.05, z));
    }
    // Furnace glow
    const furnace = box(
      g,
      owned(glow(0xff6a1a, 2).clone()),
      -0.6,
      0.6,
      D / 2 + 0.02,
      0.6,
      0.45,
      0.03,
    );
    furnace.userData.dynamic = true;
    furnace.castShadow = false;
    // Flywheel on the east wall
    const fly = dynamic(g, W / 2 + 0.12, 0.24 + Math.min(1.1, H * 0.5), 0.2);
    const wheel = new THREE.Group();
    P(wheel, G.torus(0.7, 0.07, TAU, 40), M.steelDark, 0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0);
    for (let i = 0; i < 6; i += 1)
      box(wheel, M.steel, 0, 0, 0, 0.05, 1.36, 0.06, (i / 6) * Math.PI, 0, 0);
    cyl(wheel, M.brass, 0, 0, 0, 0.12, 0.2, 14, 0, 0, Math.PI / 2);
    fly.add(wheel);
    // Pistons
    const pistons = [];
    for (let i = 0; i < 2; i += 1) {
      const x = 0.4 + i * 0.55;
      box(g, M.steelDark, x, 0.45, D / 2 + 0.2, 0.32, 0.42, 0.32);
      const rod = dynamic(g, x, 0.7, D / 2 + 0.2);
      cyl(rod, M.steel, 0, 0.3, 0, 0.06, 0.6, 10);
      cyl(rod, M.brass, 0, 0.62, 0, 0.11, 0.08, 12);
      pistons.push(rod);
    }
    return {
      group: g,
      top: H + 2.4,
      anim(t, dt, s) {
        const speed = s.active ? 4.5 : 0.3;
        wheel.rotation.x = t * speed;
        pistons.forEach((rod, i) => {
          rod.position.y = 0.7 + Math.sin(t * speed + i * Math.PI) * 0.18;
        });
        furnace.material.emissiveIntensity =
          (s.active ? 2.6 : 0.8) + Math.random() * (s.active ? 1.2 : 0.2);
        if (s.motion)
          for (const st of stacks)
            smokeFrom(s.fx, k.local(st), s.active ? 0.7 : 0.1, dt, s.night > 0.5);
      },
    };
  },

  gatehouse(b, k) {
    const g = new THREE.Group();
    const H = 2.6 + k.floors * 0.8;
    const flags = [];
    for (const s of [-1, 1]) {
      const x = s * 1.25;
      box(g, M.stone, x, H / 2, 0, 0.9, H, 0.95);
      box(g, M.stoneDark, x, H + 0.06, 0, 1.02, 0.12, 1.07);
      for (let i = 0; i < 4; i += 1) {
        const a = (i / 4) * TAU;
        box(g, M.stone, x + Math.cos(a) * 0.38, H + 0.3, Math.sin(a) * 0.38, 0.22, 0.36, 0.22);
      }
      box(g, M.window, x, H * 0.62, 0.49, 0.16, 0.42, 0.03);
      cyl(g, M.steelDark, x, H + 0.85, 0, 0.025, 1.1, 6);
      const flag = dynamic(g, x, H + 1.22, 0);
      box(flag, glow(s < 0 ? 0xd04ae6 : 0x3f86ff, 0.5), 0.27, 0, 0, 0.52, 0.3, 0.02);
      flags.push(flag);
    }
    box(g, M.stone, 0, H - 0.4, 0, 1.6, 0.8, 0.8);
    P(g, G.torus(0.5, 0.12, Math.PI, 20), M.stoneDark, 0, H - 1.25, 0.41, 1, 1, 0.8);
    for (let i = 0; i < 5; i += 1) box(g, M.stone, -0.6 + i * 0.3, H + 0.12, 0.3, 0.18, 0.24, 0.18);
    const port = dynamic(g, 0, 0, 0.3);
    for (let i = 0; i < 6; i += 1)
      box(port, M.steelDark, -0.5 + i * 0.2, (H - 0.8) / 2, 0, 0.04, H - 0.85, 0.04);
    for (let y = 0.3; y < H - 0.9; y += 0.3) box(port, M.steelDark, 0, y, 0, 1.06, 0.04, 0.04);
    // Deploy gantry crane
    const cx = 2.15;
    for (const z of [-0.8, 0.8]) {
      strut(
        g,
        M.hazard,
        new THREE.Vector3(cx - 0.35, 0, z),
        new THREE.Vector3(cx - 0.35, 2.7, z),
        0.05,
      );
      strut(
        g,
        M.hazard,
        new THREE.Vector3(cx + 0.35, 0, z),
        new THREE.Vector3(cx + 0.35, 2.7, z),
        0.05,
      );
    }
    box(g, M.hazard, cx, 2.75, 0, 0.85, 0.12, 1.9);
    const trolley = dynamic(g, cx, 2.62, 0);
    box(trolley, M.steelDark, 0, 0, 0, 0.5, 0.14, 0.3);
    const cable = dynamic(trolley, 0, -0.07, 0);
    const cableMesh = cyl(cable, M.steelDark, 0, -0.5, 0, 0.012, 1, 6);
    const crate = dynamic(trolley, 0, -1.2, 0);
    box(crate, M.redPaint, 0, -0.22, 0, 0.62, 0.44, 0.44);
    for (const x of [-0.2, 0, 0.2]) box(crate, M.steelDark, x, -0.22, 0.225, 0.03, 0.44, 0.02);
    return {
      group: g,
      top: H + 1.7,
      anim(t, dt, s) {
        const run = s.active ? 1 : 0.15;
        trolley.position.z = Math.sin(t * 0.6 * run) * 0.6;
        const lift = s.active ? 0.6 + Math.sin(t * 1.1) * 0.5 : 1.1;
        crate.position.y = -0.2 - (2.1 - lift);
        cableMesh.scale.y = Math.max(0.1, 2.1 - lift - 0.15);
        cableMesh.position.y = -cableMesh.scale.y / 2;
        port.position.y = s.active
          ? Math.min(H - 1.0, port.position.y + dt * 0.8)
          : Math.max(0, port.position.y - dt * 0.8);
        flags.forEach((f, i) => {
          f.rotation.y = Math.sin(t * 2.6 + i) * 0.35;
        });
      },
    };
  },
};

/** Small industrial unit for young features: grows into a full building as files accumulate. */
BUILDERS.machine = function machine(b, k) {
  const g = new THREE.Group();
  box(g, M.concrete, 0, 0.08, 0, 2.2, 0.16, 1.8);
  box(g, M.steelDark, -0.35, 0.6, -0.1, 1.0, 0.9, 0.9);
  box(g, M.hazard, -0.35, 1.08, -0.1, 1.04, 0.06, 0.94);
  const fan = dynamic(g, -0.35, 0.6, 0.36);
  P(fan, G.torus(0.3, 0.03, TAU, 28), M.steel, 0, 0, 0);
  for (let i = 0; i < 5; i += 1)
    box(fan, M.steel, 0, 0, 0, 0.05, 0.5, 0.02, 0, 0, (i / 5) * Math.PI);
  cyl(g, M.steel, 0.65, 0.75, -0.25, 0.32, 1.3, 20);
  P(g, G.hemi(), M.steel, 0.65, 1.4, -0.25, 0.32, 0.18, 0.32);
  strut(g, M.copper, new THREE.Vector3(0.33, 0.5, -0.25), new THREE.Vector3(0.15, 0.5, -0.1), 0.05);
  strut(g, M.copper, new THREE.Vector3(0.65, 1.45, -0.25), new THREE.Vector3(0.65, 1.8, 0.4), 0.04);
  box(g, M.steelDark, 0.6, 0.45, 0.55, 0.5, 0.6, 0.12);
  const leds = [];
  for (let i = 0; i < 3; i += 1) {
    const led = box(
      g,
      owned(glow([0x2fe07c, 0xffb020, 0x3fa0ff][i], 1).clone()),
      0.45 + i * 0.15,
      0.58,
      0.62,
      0.06,
      0.06,
      0.02,
    );
    led.userData.dynamic = true;
    led.castShadow = false;
    leds.push(led);
  }
  const gear = dynamic(g, 0.15, 0.95, 0.46);
  gearMesh(gear, M.brass, 0.24, 9, 0.06).rotation.x = Math.PI / 2;
  return {
    group: g,
    top: 2.1,
    anim(t, dt, s) {
      const speed = s.active ? 9 : 1.2;
      fan.rotation.z = t * speed;
      gear.rotation.z = -t * speed * 0.4;
      leds.forEach((led, i) => {
        led.material.emissiveIntensity = Math.sin(t * (s.active ? 7 : 2) + i * 2) > 0 ? 3 : 0.3;
      });
    },
  };
};

/**
 * Ground-level machinery that appears as a building's area grows (tier 1-3):
 * generator -> cooling tower -> transformer & pipes. Fans spin faster while agents work there.
 */
/** Size tier (0-3) of a building’s code area, from the project profile. */
function growthTier(b) {
  const n = Number(b?.growth);
  return Number.isFinite(n) ? clamp(Math.floor(n), 0, 3) : 0;
}

/** Shapes that never get ground machinery (open spaces / already machines). */
const YARDLESS = new Set(["bridge", "town_square", "machine", "proving_ground"]);

function growthYard(g, tier, fp) {
  const spinners = [];
  if (tier <= 0) return spinners;
  const hx = (fp.w * CELL) / 2;
  const hz = (fp.d * CELL) / 2;
  // Tier 1: diesel generator with exhaust and spinning radiator fan
  const gx = -hx - 0.25;
  const gz = -hz + 0.35;
  box(g, M.concrete, gx, 0.05, gz, 0.75, 0.1, 0.55);
  box(g, M.hazard, gx, 0.32, gz, 0.66, 0.44, 0.46);
  cyl(g, M.steelDark, gx + 0.22, 0.7, gz - 0.12, 0.04, 0.34, 8);
  const f1 = dynamic(g, gx - 0.34, 0.32, gz);
  P(f1, G.torus(0.15, 0.02, TAU, 20), M.steelDark, 0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0);
  for (let i = 0; i < 4; i += 1)
    box(f1, M.steel, 0, 0, 0, 0.02, 0.26, 0.04, (i / 4) * Math.PI, 0, 0);
  spinners.push({ obj: f1, axis: "x", speed: 8 });
  if (tier >= 2) {
    // Tier 2: cooling tower with top fan
    const cx = hx + 0.1;
    const cz = -hz - 0.15;
    P(g, G.taper(0.7, 18), M.concrete, cx, 0.55, cz, 0.42, 1.1, 0.42);
    const f2 = dynamic(g, cx, 1.12, cz);
    for (let i = 0; i < 3; i += 1)
      box(f2, M.steelDark, 0, 0, 0, 0.5, 0.02, 0.07, 0, (i / 3) * Math.PI, 0);
    spinners.push({ obj: f2, axis: "y", speed: 6 });
  }
  if (tier >= 3) {
    // Tier 3: transformer with insulators and an overhead pipe run into the building
    const tx = -hx - 0.2;
    const tz = hz - 0.2;
    box(g, M.steelDark, tx, 0.4, tz, 0.5, 0.8, 0.5);
    for (const dx of [-0.14, 0, 0.14]) {
      cyl(g, M.whitePaint, tx + dx, 0.92, tz, 0.035, 0.24, 8);
    }
    // The transformer stands against the wall, so the pipe climbs from its top into the wall.
    strut(
      g,
      M.copper,
      new THREE.Vector3(tx + 0.05, 0.84, tz),
      new THREE.Vector3(-hx + 0.03, 1.25, tz),
      0.04,
    );
  }
  return spinners;
}

// ---------------------------------------------------------------------------------------------
// Domain landmarks: one signature machine per project theme (video, email, game, AI, ...)
// ---------------------------------------------------------------------------------------------

const LANDMARKS = {
  film_reel() {
    const g = new THREE.Group();
    box(g, M.steelDark, 0, 0.6, 0, 0.3, 1.2, 0.4);
    const reels = [];
    for (const [y, z] of [
      [1.75, -0.05],
      [1.0, 0.75],
    ]) {
      const r = dynamic(g, 0, y, z);
      P(r, G.torus(0.42, 0.05, TAU, 36), M.steel, 0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0);
      cyl(r, M.steelDark, 0, 0, 0, 0.36, 0.08, 28, 0, 0, Math.PI / 2);
      for (let i = 0; i < 3; i += 1)
        cyl(
          r,
          M.slate,
          0,
          Math.cos((i / 3) * TAU) * 0.2,
          Math.sin((i / 3) * TAU) * 0.2,
          0.08,
          0.1,
          12,
          0,
          0,
          Math.PI / 2,
        );
      reels.push(r);
    }
    strut(g, M.slate, new THREE.Vector3(0, 1.75, 0.38), new THREE.Vector3(0, 1.0, 1.15), 0.025);
    // Cinema camera on tripod with REC light
    const cam = new THREE.Group();
    cam.position.set(1.3, 0, 0.2);
    g.add(cam);
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * TAU;
      strut(
        cam,
        M.steelDark,
        new THREE.Vector3(Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4),
        new THREE.Vector3(0, 1.1, 0),
        0.025,
      );
    }
    box(cam, M.slate, 0, 1.3, 0, 0.32, 0.3, 0.5);
    cyl(cam, M.glass, 0, 1.3, 0.35, 0.11, 0.25, 18, Math.PI / 2, 0, 0);
    const rec = P(
      cam,
      G.sphere(10),
      owned(glow(0xff2a1a, 3).clone()),
      0.12,
      1.48,
      -0.1,
      0.035,
      0.035,
      0.035,
    );
    rec.userData.dynamic = true;
    return {
      group: g,
      anim(t, dt, s) {
        reels.forEach((r, i) => (r.rotation.x = t * (s.active ? 2.4 : 0.6) * (i ? -1 : 1)));
        rec.material.emissiveIntensity = Math.sin(t * 4) > 0 ? 4 : 0.2;
        cam.rotation.y = Math.sin(t * 0.4) * 0.5 - 0.6;
      },
    };
  },
  speaker_stack() {
    const g = new THREE.Group();
    const cones = [];
    for (let i = 0; i < 3; i += 1) {
      box(g, M.slate, 0, 0.4 + i * 0.75, 0, 1.1, 0.72, 0.7);
      for (const x of [-0.25, 0.25]) {
        const c = dynamic(g, x, 0.4 + i * 0.75, 0.36);
        P(c, G.cone(20), M.steelDark, 0, 0, 0, 0.22, 0.12, 0.22, -Math.PI / 2, 0, 0);
        cones.push(c);
      }
    }
    const bars = [];
    for (let i = 0; i < 6; i += 1) {
      const b = dynamic(g, -0.9 + i * 0.36 + 1.6, 0, 0.6);
      box(b, holo([0x3fa0ff, 0x4fd1a1, 0xffb020][i % 3], 0.85, 2.2), 0, 0.5, 0, 0.22, 1, 0.08);
      bars.push(b);
    }
    return {
      group: g,
      anim(t, dt, s) {
        const beat = s.active ? 1 : 0.4;
        cones.forEach((c, i) =>
          c.scale.setScalar(1 + Math.max(0, Math.sin(t * 9 + i)) * 0.15 * beat),
        );
        bars.forEach(
          (b, i) => (b.scale.y = 0.25 + Math.abs(Math.sin(t * (3 + i * 0.7))) * 1.4 * beat),
        );
      },
    };
  },
  arcade() {
    const g = new THREE.Group();
    box(g, M.slate, 0, 0.9, 0, 0.8, 1.8, 0.7);
    const scr = box(
      g,
      owned(
        new THREE.MeshStandardMaterial({
          color: 0,
          emissive: 0xffffff,
          emissiveMap: uiScreenTexture("#ffb347", "game"),
          emissiveIntensity: 1.6,
        }),
      ),
      0,
      1.25,
      0.36,
      0.62,
      0.48,
      0.02,
      -0.2,
      0,
      0,
    );
    scr.castShadow = false;
    box(g, M.redPaint, 0, 1.75, 0.3, 0.82, 0.18, 0.2);
    const cube = dynamic(g, 1.0, 1.4, 0.2);
    P(cube, G.box(), holo(0x5ab0ff, 0.8, 2.2), 0, 0, 0, 0.4, 0.4, 0.4).castShadow = false;
    return {
      group: g,
      anim(t) {
        cube.rotation.set(t * 0.7, t, 0);
        cube.position.y = 1.4 + Math.sin(t * 1.5) * 0.15;
      },
    };
  },
  gpu_rack() {
    const g = new THREE.Group();
    const leds = [];
    for (const x of [-0.45, 0.45]) {
      box(g, M.slate, x, 1.0, 0, 0.75, 2.0, 0.8);
      for (let i = 0; i < 8; i += 1) {
        box(g, M.steelDark, x, 0.25 + i * 0.22, 0.41, 0.66, 0.16, 0.02);
        const led = box(
          g,
          owned(glow(i % 3 ? 0x3fa0ff : 0x2fe07c, 2).clone()),
          x + 0.24,
          0.25 + i * 0.22,
          0.425,
          0.06,
          0.04,
          0.01,
        );
        led.userData.dynamic = true;
        led.castShadow = false;
        leds.push(led);
      }
    }
    const orb = dynamic(g, 0, 2.6, 0);
    P(
      orb,
      G.ico(1),
      owned(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(0x9a7bff).multiplyScalar(2.2),
          wireframe: true,
          transparent: true,
          opacity: 0.8,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
      0,
      0,
      0,
      0.35,
      0.35,
      0.35,
    ).castShadow = false;
    return {
      group: g,
      anim(t, dt, s) {
        orb.rotation.y = t * 0.8;
        leds.forEach(
          (l, i) =>
            (l.material.emissiveIntensity =
              Math.sin(t * (s.active ? 12 : 3) + i * 1.7) > 0.2 ? 3 : 0.2),
        );
      },
    };
  },
  mail_sorter(k) {
    const g = new THREE.Group();
    box(g, M.steelDark, 0, 0.45, 0, 2.6, 0.12, 0.6);
    for (const x of [-1.1, 1.1])
      for (const z of [-0.25, 0.25]) cyl(g, M.steel, x, 0.2, z, 0.04, 0.4, 8);
    const belt = dynamic(g, 0, 0.53, 0);
    const envelopes = [];
    for (let i = 0; i < 6; i += 1) {
      const e = new THREE.Group();
      belt.add(e);
      box(e, M.whitePaint, 0, 0, 0, 0.34, 0.03, 0.24);
      P(e, G.prism(), M.whitePaint, 0, 0.016, 0.05, 0.34, 0.12, 0.02, -Math.PI / 2, 0, 0);
      box(e, glow(0xd04040, 1.2), 0.1, 0.02, -0.06, 0.06, 0.01, 0.06);
      envelopes.push(e);
    }
    // Sorting tower + outbound chute
    box(g, M.redPaint, 1.55, 0.9, 0, 0.6, 1.8, 0.7);
    box(g, M.window, 1.55, 1.3, 0.36, 0.3, 0.3, 0.02);
    box(g, M.slate, 1.55, 1.85, 0, 0.7, 0.1, 0.8);
    const flag = dynamic(g, -1.5, 0, 0.1);
    box(flag, M.steelDark, 0, 0.5, 0, 0.06, 1.0, 0.06);
    box(flag, M.whitePaint, 0, 1.05, 0, 0.34, 0.24, 0.42);
    const arm = dynamic(flag, 0.2, 1.1, 0);
    box(arm, M.redPaint, 0, 0.15, 0, 0.03, 0.3, 0.06);
    return {
      group: g,
      anim(t, dt, s) {
        const speed = s.active ? 0.5 : 0.15;
        envelopes.forEach((e, i) => {
          const u = (((t * speed + i / envelopes.length) % 1) + 1) % 1;
          e.position.set(-1.2 + u * 2.4, 0.03, 0);
          e.rotation.y = Math.sin(u * 6) * 0.2;
        });
        arm.rotation.z = s.active ? -1.2 : 0;
        if (s.motion && s.active && Math.random() < dt * 2) {
          const p = k.local(new THREE.Vector3(1.55, 1.95, 0));
          s.fx.sparks.emit(
            p.x,
            p.y,
            p.z,
            (Math.random() - 0.5) * 0.6,
            1.4,
            (Math.random() - 0.5) * 0.6,
            1.4,
            0.18,
            2.4,
            2.4,
            2.6,
            0.9,
            0.6,
            0,
          );
        }
      },
    };
  },
  conveyor() {
    const g = new THREE.Group();
    box(g, M.steelDark, 0, 0.45, 0, 2.6, 0.12, 0.7);
    const boxes = [];
    for (let i = 0; i < 5; i += 1) {
      const b = dynamic(g, 0, 0.66, 0);
      box(b, M.wood, 0, 0, 0, 0.32, 0.3, 0.32);
      box(b, M.hazard, 0, 0.0, 0.165, 0.32, 0.05, 0.01);
      boxes.push(b);
    }
    box(g, M.steel, 1.5, 0.6, 0, 0.5, 1.2, 0.9);
    return {
      group: g,
      anim(t, dt, s) {
        boxes.forEach((b, i) => {
          const u = (((t * (s.active ? 0.4 : 0.12) + i / boxes.length) % 1) + 1) % 1;
          b.position.x = -1.2 + u * 2.4;
        });
      },
    };
  },
  data_silo() {
    const g = new THREE.Group();
    const bars = [];
    for (let i = 0; i < 4; i += 1) {
      const b = dynamic(g, -0.75 + i * 0.5, 0, 0);
      box(b, holo([0x3fa0ff, 0x4fd1a1, 0xffb020, 0xd06af0][i], 0.8, 2.2), 0, 0.5, 0, 0.32, 1, 0.32);
      bars.push(b);
    }
    box(g, M.slate, 0, 0.05, 0, 2.2, 0.1, 0.8);
    return {
      group: g,
      anim(t, dt, s) {
        bars.forEach(
          (b, i) =>
            (b.scale.y = 0.6 + (Math.sin(t * (s.active ? 1.6 : 0.4) + i * 1.3) * 0.5 + 0.5) * 1.8),
        );
      },
    };
  },
  phone_tower() {
    const g = new THREE.Group();
    box(g, M.slate, 0, 1.3, 0, 1.2, 2.4, 0.18);
    const scr = box(
      g,
      owned(
        new THREE.MeshStandardMaterial({
          color: 0,
          emissive: 0xffffff,
          emissiveMap: uiScreenTexture("#5ab0ff"),
          emissiveIntensity: 1.5,
        }),
      ),
      0,
      1.3,
      0.1,
      1.05,
      2.15,
      0.01,
    );
    scr.castShadow = false;
    return { group: g, anim() {} };
  },
  browser_tower() {
    const g = new THREE.Group();
    strut(g, M.steelDark, new THREE.Vector3(-0.8, 0, 0), new THREE.Vector3(-0.8, 1.6, 0), 0.05);
    strut(g, M.steelDark, new THREE.Vector3(0.8, 0, 0), new THREE.Vector3(0.8, 1.6, 0), 0.05);
    box(g, M.slate, 0, 2.2, 0, 2.0, 1.3, 0.12);
    const tex = uiScreenTexture("#4fd1a1");
    tex.userData.owned = true;
    const mat = owned(
      new THREE.MeshStandardMaterial({
        color: 0,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 1.5,
      }),
    );
    P(g, G.plane(), mat, 0, 2.2, 0.065, 1.88, 1.18, 1).castShadow = false;
    return {
      group: g,
      anim(t) {
        tex.offset.x = Math.floor(t * 0.5) * 0.15;
      },
    };
  },
};

// Growth-ring landmarks (see RING_LANDMARKS in layout.mjs): raised in the corners of each new
// ring as a village grows from its 9x9 clearing. Decoration only; robots walk round them.
const RING_BUILDERS = {
  wind_turbine() {
    const g = new THREE.Group();
    cyl(g, M.concrete, 0, 0.08, 0, 0.7, 0.16, 24);
    P(g, G.taper(0.5, 20), M.whitePaint, 0, 2.66, 0, 0.24, 5.0, 0.24);
    box(g, M.whitePaint, 0, 5.25, 0.1, 0.34, 0.32, 0.74);
    const hub = dynamic(g, 0, 5.25, 0.52);
    P(hub, G.sphere(14), M.whitePaint, 0, 0, 0, 0.15, 0.15, 0.2);
    for (let i = 0; i < 3; i += 1) {
      const blade = new THREE.Group();
      blade.rotation.z = (i / 3) * TAU;
      hub.add(blade);
      box(blade, M.whitePaint, 0, 1.2, 0, 0.17, 2.2, 0.04, 0, 0.25, 0);
      box(blade, M.redPaint, 0, 2.16, 0, 0.13, 0.3, 0.045, 0, 0.25, 0);
    }
    const beacon = P(
      g,
      G.sphere(10),
      owned(glow(0xff3a2a, 2).clone()),
      0,
      5.47,
      0.1,
      0.06,
      0.06,
      0.06,
    );
    beacon.userData.dynamic = true;
    return {
      group: g,
      top: 7.4,
      radius: 0.85,
      anim(t, dt, s) {
        if (s.motion) hub.rotation.z = -t * (s.active ? 1.8 : 0.8);
        beacon.material.emissiveIntensity = s.night && Math.sin(t * 3) > 0.55 ? 5 : 0.6;
      },
    };
  },
  water_tower() {
    const g = new THREE.Group();
    for (const [x, z] of [
      [-0.6, -0.6],
      [0.6, -0.6],
      [-0.6, 0.6],
      [0.6, 0.6],
    ]) {
      cyl(g, M.concrete, x, 0.06, z, 0.16, 0.12, 12);
      strut(
        g,
        M.steelDark,
        new THREE.Vector3(x, 0, z),
        new THREE.Vector3(x * 0.72, 2.6, z * 0.72),
        0.06,
      );
    }
    for (const y of [0.9, 1.8]) {
      const s = 0.6 - (y / 2.6) * 0.17;
      for (const [a, b] of [
        [new THREE.Vector3(-s, y, -s), new THREE.Vector3(s, y, -s)],
        [new THREE.Vector3(s, y, -s), new THREE.Vector3(s, y, s)],
        [new THREE.Vector3(s, y, s), new THREE.Vector3(-s, y, s)],
        [new THREE.Vector3(-s, y, s), new THREE.Vector3(-s, y, -s)],
      ])
        strut(g, M.steel, a, b, 0.025);
    }
    cyl(g, M.steel, 0, 3.25, 0, 0.82, 1.3, 28);
    for (const y of [2.75, 3.75]) cyl(g, M.steelDark, 0, y, 0, 0.84, 0.06, 28);
    P(g, G.cone(28), M.slate, 0, 4.15, 0, 0.9, 0.5, 0.9);
    P(g, G.sphere(10), M.steel, 0, 4.45, 0, 0.08, 0.08, 0.08);
    // Ladder up one leg
    for (let y = 0.3; y < 2.6; y += 0.25) box(g, M.steelDark, 0, y, 0.62, 0.28, 0.025, 0.025);
    const level = dynamic(g, 0, 3.25, 0.83);
    box(level, M.lamp, 0, 0, 0, 0.12, 0.7, 0.02);
    return {
      group: g,
      top: 4.6,
      radius: 0.95,
      anim(t, dt, s) {
        if (s.motion) level.scale.y = 0.75 + 0.25 * Math.sin(t * 0.4);
      },
    };
  },
  observatory() {
    const g = new THREE.Group();
    cyl(g, M.stoneDark, 0, 0.12, 0, 1.15, 0.24, 32);
    cyl(g, M.stone, 0, 0.8, 0, 1.0, 1.2, 32);
    windowsAround(g, 1.4, 1.4, 0.75, 1, 0.34, 0.8, 0.31);
    box(g, M.woodDark, 0, 0.55, 1.0, 0.42, 0.7, 0.06);
    const dome = dynamic(g, 0, 1.4, 0);
    P(dome, G.hemi(), M.copper, 0, 0, 0, 1.02, 0.95, 1.02);
    box(dome, M.slate, 0, 0.55, 0.62, 0.34, 0.9, 0.5, -0.65, 0, 0);
    cyl(dome, M.steelDark, 0, 0.72, 0.62, 0.12, 1.1, 16, -0.9, 0, 0);
    cyl(dome, M.glass, 0, 0.98, 1.12, 0.1, 0.04, 16, -0.9, 0, 0);
    return {
      group: g,
      top: 2.5,
      radius: 1.2,
      anim(t, dt, s) {
        if (s.motion) dome.rotation.y = Math.sin(t * (s.night ? 0.12 : 0.05)) * 1.4;
      },
    };
  },
  relay_mast() {
    const g = new THREE.Group();
    box(g, M.concrete, 0, 0.1, 0, 1.3, 0.2, 1.3);
    box(g, M.plaster, 0.75, 0.5, 0.55, 0.8, 0.8, 0.6);
    const H = 6.2;
    const corners = [
      [-0.4, -0.4],
      [0.4, -0.4],
      [0.4, 0.4],
      [-0.4, 0.4],
    ];
    for (const [x, z] of corners)
      strut(
        g,
        M.redPaint,
        new THREE.Vector3(x, 0.2, z),
        new THREE.Vector3(x * 0.25, H, z * 0.25),
        0.045,
      );
    for (let y = 0.9; y < H; y += 0.85) {
      const s = 0.4 - ((y - 0.2) / (H - 0.2)) * 0.3;
      for (let i = 0; i < 4; i += 1) {
        const [ax, az] = corners[i];
        const [bx, bz] = corners[(i + 1) % 4];
        strut(
          g,
          M.whitePaint,
          new THREE.Vector3((ax * s) / 0.4, y, (az * s) / 0.4),
          new THREE.Vector3((bx * s) / 0.4, y, (bz * s) / 0.4),
          0.022,
        );
      }
    }
    for (const [y, a] of [
      [4.2, 0.6],
      [3.1, 2.5],
      [5.0, 4.3],
    ]) {
      const dish = new THREE.Group();
      dish.position.set(Math.sin(a) * 0.3, y, Math.cos(a) * 0.3);
      dish.rotation.y = a;
      g.add(dish);
      P(dish, G.hemi(), M.whitePaint, 0, 0, 0.12, 0.34, 0.14, 0.34, -Math.PI / 2, 0, 0);
      cyl(dish, M.steelDark, 0, 0, 0.2, 0.02, 0.3, 6, Math.PI / 2, 0, 0);
    }
    const beacon = P(
      g,
      G.sphere(10),
      owned(glow(0xff2a1a, 2).clone()),
      0,
      H + 0.1,
      0,
      0.09,
      0.09,
      0.09,
    );
    beacon.userData.dynamic = true;
    return {
      group: g,
      top: H + 0.3,
      radius: 0.95,
      anim(t, dt, s) {
        const on = (s.active ? Math.sin(t * 6) : Math.sin(t * 2.2)) > 0.4;
        beacon.material.emissiveIntensity = on ? (s.night ? 6 : 2.5) : 0.3;
      },
    };
  },
  monument() {
    const g = new THREE.Group();
    box(g, M.stoneDark, 0, 0.12, 0, 2.2, 0.24, 2.2);
    box(g, M.stone, 0, 0.36, 0, 1.6, 0.24, 1.6);
    box(g, M.stone, 0, 0.6, 0, 1.0, 0.24, 1.0);
    P(g, G.taper(0.55, 4), M.stone, 0, 2.35, 0, 0.42, 3.3, 0.42, 0, Math.PI / 4, 0);
    P(g, G.cone(4), M.brass, 0, 4.2, 0, 0.24, 0.42, 0.24, 0, Math.PI / 4, 0);
    const core = P(g, G.box(), owned(glow(0xe0343a, 2).clone()), 0, 2.2, 0.215, 0.06, 2.6, 0.02);
    core.userData.dynamic = true;
    const halo = dynamic(g, 0, 2.6, 0);
    P(
      halo,
      G.torus(0.62, 0.025, TAU, 48),
      holo(0xff5a4a, 0.55),
      0,
      0,
      0,
      1,
      1,
      1,
      Math.PI / 2,
      0,
      0,
    );
    for (const [x, z] of [
      [-0.95, -0.95],
      [0.95, -0.95],
      [-0.95, 0.95],
      [0.95, 0.95],
    ])
      makeLantern(g, x, z);
    return {
      group: g,
      top: 4.5,
      radius: 1.25,
      anim(t, dt, s) {
        core.material.emissiveIntensity =
          (s.night ? 3.2 : 1.4) + (s.motion ? 0.6 * Math.sin(t * 1.5) : 0);
        if (s.motion) {
          halo.rotation.y = t * 0.6;
          halo.position.y = 2.6 + Math.sin(t * 0.9) * 0.5;
        }
      },
    };
  },
  solar_farm() {
    const g = new THREE.Group();
    const panelMat = mat(
      "solarPanel",
      () => new THREE.MeshStandardMaterial({ color: 0x1c3360, roughness: 0.2, metalness: 0.6 }),
    );
    const tilts = [];
    for (const [x, z] of [
      [-0.75, -0.6],
      [0.75, -0.6],
      [-0.75, 0.6],
      [0.75, 0.6],
    ]) {
      cyl(g, M.steelDark, x, 0.3, z, 0.04, 0.6, 8);
      const tilt = dynamic(g, x, 0.62, z);
      box(tilt, panelMat, 0, 0, 0, 1.3, 0.05, 0.9);
      box(tilt, M.steel, 0, -0.035, 0, 1.34, 0.02, 0.94);
      for (let i = -1; i <= 1; i += 1) box(tilt, M.steel, i * 0.43, 0.028, 0, 0.012, 0.006, 0.9);
      tilts.push(tilt);
    }
    box(g, M.plaster, 0, 0.32, 1.35, 0.5, 0.64, 0.34);
    const led = P(
      g,
      G.sphere(8),
      owned(glow(0x34e07c, 2).clone()),
      0.12,
      0.5,
      1.53,
      0.03,
      0.03,
      0.03,
    );
    led.userData.dynamic = true;
    return {
      group: g,
      top: 1.2,
      radius: 1.35,
      anim(t, dt, s) {
        const sun = s.night ? 0 : 0.45 + (s.motion ? 0.1 * Math.sin(t * 0.08) : 0);
        for (const p of tilts) p.rotation.x = -sun;
        led.material.emissiveIntensity = s.night ? 0.4 : 2.2;
      },
    };
  },
};

const LANDMARK_CELLS = [
  [7, 8],
  [3, 8],
  [7, 2],
  [3, 2],
  [8, 7],
  [2, 7],
  [8, 3],
  [2, 3],
];

function scaffold(g, w, d, h) {
  const posts = [];
  const hw = w / 2 + 0.25;
  const hd = d / 2 + 0.25;
  for (const x of [-hw, 0, hw]) for (const z of [-hd, hd]) posts.push([x, z]);
  for (const z of [0]) for (const x of [-hw, hw]) posts.push([x, z]);
  for (const [x, z] of posts)
    strut(g, M.hazard, new THREE.Vector3(x, 0, z), new THREE.Vector3(x, h, z), 0.025, 6);
  for (let y = 0.9; y < h; y += 0.9) {
    box(g, M.wood, 0, y, hd, w + 0.5, 0.04, 0.24);
    box(g, M.wood, hw, y, 0, 0.24, 0.04, d + 0.5);
    box(g, M.steel, 0, y + 0.45, hd + 0.08, w + 0.5, 0.02, 0.02);
  }
}

// ---------------------------------------------------------------------------------------------
// Classic robot units (articulated titanium/chrome androids, the original chrome-and-crimson design)
// ---------------------------------------------------------------------------------------------

/** One robot's own materials (disposed with it): chrome armour, gunmetal, dark joints and glow. */
function robotMaterials(accent) {
  return {
    chrome: owned(
      new THREE.MeshStandardMaterial({ color: 0xd3d8e0, metalness: 1, roughness: 0.14 }),
    ),
    gun: owned(
      new THREE.MeshStandardMaterial({ color: 0x4b525c, metalness: 0.94, roughness: 0.28 }),
    ),
    dark: owned(
      new THREE.MeshStandardMaterial({ color: 0x15181c, metalness: 0.72, roughness: 0.44 }),
    ),
    seam: owned(
      new THREE.MeshStandardMaterial({
        color: 0x1a0000,
        emissive: EYE_RED,
        emissiveIntensity: 2.3,
      }),
    ),
    eye: owned(
      new THREE.MeshStandardMaterial({
        color: 0x1a0000,
        emissive: EYE_RED,
        emissiveIntensity: 4.4,
      }),
    ),
    core: owned(
      new THREE.MeshStandardMaterial({ color: 0x050505, emissive: accent, emissiveIntensity: 3.1 }),
    ),
    trim: owned(
      new THREE.MeshStandardMaterial({
        color: accent,
        metalness: 0.65,
        roughness: 0.28,
        emissive: accent,
        emissiveIntensity: 0.48,
      }),
    ),
  };
}

function buildUltron(role) {
  const accent = accentFor(role);
  const m = robotMaterials(accent);
  const root = new THREE.Group();
  const j = {};
  const hips = new THREE.Group();
  hips.position.y = 0.66;
  root.add(hips);
  j.hips = hips;
  // Sculpted pelvic harness & outer hip rotary discs
  box(hips, m.gun, 0, 0, 0, 0.21, 0.085, 0.135);
  box(hips, m.chrome, 0, -0.015, 0.055, 0.11, 0.095, 0.055, 0.18, 0, 0);
  box(hips, m.seam, 0, 0.01, 0.072, 0.11, 0.012, 0.006);
  for (const s of [1, -1]) {
    const hip = new THREE.Group();
    hip.position.set(s * 0.08, -0.03, 0);
    hips.add(hip);
    // Lateral hip rotor drum & dark socket
    cyl(hip, m.chrome, s * 0.044, -0.02, 0, 0.044, 0.022, 16, 0, 0, Math.PI / 2);
    P(hip, G.sphere(12), m.dark, 0, 0, 0, 0.05, 0.05, 0.05);
    // Layered quad armor thigh
    P(hip, G.capsule(0.054, 0.18), m.gun, 0, -0.15, 0);
    box(hip, m.chrome, s * 0.008, -0.145, 0.044, 0.078, 0.2, 0.038, -0.04, s * 0.14, 0);
    box(hip, m.chrome, s * 0.038, -0.14, -0.028, 0.045, 0.19, 0.055, 0.05, 0, 0);
    box(hip, m.seam, s * 0.048, -0.145, 0.014, 0.01, 0.14, 0.01);
    const knee = new THREE.Group();
    knee.position.y = -0.3;
    hip.add(knee);
    // Pointed armored knee guard & calf shin plate
    P(knee, G.sphere(12), m.gun, 0, 0, 0.014, 0.048, 0.048, 0.052);
    box(knee, m.chrome, 0, 0.012, 0.052, 0.068, 0.068, 0.032, -0.25, 0, 0);
    P(knee, G.capsule(0.046, 0.19), m.gun, 0, -0.15, 0);
    box(knee, m.chrome, 0, -0.14, 0.042, 0.066, 0.2, 0.038, -0.08, 0, 0);
    box(knee, m.chrome, 0, -0.12, -0.045, 0.058, 0.16, 0.04, 0.14, 0, 0);
    box(knee, m.seam, s * 0.042, -0.16, 0.0, 0.008, 0.12, 0.008);
    // Articulated metallic ankle & split robotic sabaton foot
    P(knee, G.sphere(10), m.dark, 0, -0.3, 0, 0.038, 0.038, 0.038);
    box(knee, m.gun, 0, -0.318, 0.032, 0.086, 0.044, 0.17);
    box(knee, m.chrome, -0.022, -0.305, 0.095, 0.032, 0.026, 0.07, 0.12, 0, 0);
    box(knee, m.chrome, 0.022, -0.305, 0.095, 0.032, 0.026, 0.07, 0.12, 0, 0);
    j[s > 0 ? "hipL" : "hipR"] = hip;
    j[s > 0 ? "kneeL" : "kneeR"] = knee;
  }
  const spine = new THREE.Group();
  spine.position.y = 0.05;
  hips.add(spine);
  j.spine = spine;
  // Tapered mechanical waist with glowing furnace core & stacked chrome ab plates
  cyl(spine, m.seam, 0, 0.075, 0, 0.052, 0.14, 14);
  for (const y of [0.02, 0.06, 0.1, 0.135]) {
    cyl(spine, m.gun, 0, y, 0, 0.076 + y * 0.12, 0.022, 16);
    box(spine, m.chrome, 0, y, 0.068, 0.095 + y * 0.25, 0.02, 0.026);
  }
  const chest = new THREE.Group();
  chest.position.y = 0.15;
  spine.add(chest);
  // Broad V-tapered ribcage & pectoral shell
  const shell = P(
    chest,
    geo("chest", () => new THREE.CylinderGeometry(0.175, 0.115, 0.27, 6)),
    m.gun,
    0,
    0.13,
    0,
    1.05,
    1,
    0.68,
  );
  shell.rotation.y = 0;
  for (const s of [1, -1]) {
    // Arched sculpted pectoral & collarbone plates
    box(chest, m.chrome, s * 0.088, 0.205, 0.062, 0.13, 0.085, 0.08, -0.18, s * 0.26, -s * 0.16);
    box(chest, m.chrome, s * 0.12, 0.255, 0.01, 0.11, 0.042, 0.11, 0, 0, s * 0.22);
    // Glowing ribbed chest vents flanking sternum
    box(chest, m.seam, s * 0.108, 0.125, 0.05, 0.011, 0.18, 0.012, 0.08, 0, s * 0.22);
    box(chest, m.seam, s * 0.072, 0.105, 0.088, 0.044, 0.012, 0.01, 0, s * 0.2, -s * 0.22);
    // Rear shoulder blade armor plates
    box(chest, m.chrome, s * 0.078, 0.17, -0.088, 0.11, 0.14, 0.045, 0.14, -s * 0.22, -s * 0.14);
  }
  // Central glowing chest reactor housing
  cyl(chest, m.core, 0, 0.145, 0.114, 0.036, 0.022, 6, Math.PI / 2, 0, 0);
  P(chest, G.torus(0.046, 0.009, TAU, 6), m.chrome, 0, 0.145, 0.114);
  // Segmented dorsal spine vertebrae running up the back
  box(chest, m.gun, 0, 0.135, -0.095, 0.11, 0.2, 0.055);
  for (const y of [0.055, 0.095, 0.135, 0.175, 0.215]) {
    box(chest, m.chrome, 0, y, -0.124, 0.046, 0.028, 0.028, -0.18, 0, 0);
  }
  cyl(chest, m.dark, 0, 0.275, 0, 0.062, 0.042, 14);
  const neck = new THREE.Group();
  neck.position.y = 0.29;
  chest.add(neck);
  j.neck = neck;
  cyl(neck, m.dark, 0, 0.032, 0, 0.032, 0.064, 10);
  for (const s of [1, -1]) {
    strut(
      neck,
      m.chrome,
      new THREE.Vector3(s * 0.034, 0.0, 0.018),
      new THREE.Vector3(s * 0.026, 0.06, 0.024),
      0.008,
    );
  }
  const head = new THREE.Group();
  head.position.y = 0.06;
  neck.add(head);
  j.head = head;
  // Sculpted titanium cranium + occipital rear plates + crown ridge
  P(head, G.sphere(24), m.chrome, 0, 0.105, -0.006, 0.084, 0.1, 0.096);
  P(head, G.sphere(20), m.gun, 0, 0.065, 0.026, 0.072, 0.075, 0.072);
  box(head, m.gun, 0, 0.186, -0.014, 0.018, 0.044, 0.17, 0.18, 0, 0);
  box(head, m.chrome, 0, 0.175, 0.01, 0.028, 0.026, 0.13, 0.12, 0, 0);
  box(head, m.chrome, 0, 0.085, -0.082, 0.11, 0.095, 0.038, -0.2, 0, 0);
  // Deep-set dark eye socket cavity
  box(head, m.dark, 0, 0.095, 0.068, 0.112, 0.034, 0.03);
  for (const s of [1, -1]) {
    // Scowling triangular brow ridges overhanging the eyes
    box(head, m.chrome, s * 0.036, 0.121, 0.08, 0.068, 0.022, 0.038, -0.24, -s * 0.22, -s * 0.34);
    // Slanted glowing crimson-orange eyes
    const eye = box(head, m.eye, s * 0.029, 0.096, 0.084, 0.03, 0.011, 0.014, 0.06, 0, -s * 0.34);
    eye.castShadow = false;
    // Sculpted high cheekbones framing the muzzle
    box(head, m.chrome, s * 0.048, 0.064, 0.068, 0.046, 0.042, 0.038, 0.1, s * 0.3, s * 0.18);
    // Ear rotor pod + swept upper crest + downward-curving jaw mandible blade
    cyl(head, m.gun, s * 0.084, 0.092, -0.004, 0.026, 0.026, 14, 0, 0, Math.PI / 2);
    cyl(head, m.trim, s * 0.098, 0.092, -0.004, 0.015, 0.008, 12, 0, 0, Math.PI / 2);
    box(head, m.chrome, s * 0.104, 0.122, -0.02, 0.017, 0.072, 0.036, -0.38, 0, -s * 0.28);
    box(head, m.chrome, s * 0.1, 0.056, 0.016, 0.017, 0.096, 0.034, 0.26, 0, s * 0.32);
    box(head, m.gun, s * 0.084, 0.014, 0.04, 0.014, 0.045, 0.024, 0.42, 0, s * 0.46);
  }
  // Recessed dark jaw cavity with glowing red mouth grille vents & chiseled chin
  box(head, m.dark, 0, 0.042, 0.06, 0.078, 0.046, 0.046);
  for (const mx of [-0.022, -0.007, 0.007, 0.022]) {
    box(head, m.seam, mx, 0.044, 0.084, 0.006, 0.034, 0.007);
  }
  box(head, m.chrome, 0, 0.014, 0.074, 0.064, 0.024, 0.042, 0.18, 0, 0);
  roleCrest(head, role, m);
  for (const s of [1, -1]) {
    const sh = new THREE.Group();
    sh.position.set(s * 0.2, 0.205, 0);
    chest.add(sh);
    // Multi-layered arched shoulder pauldrons
    P(sh, G.sphere(16), m.chrome, s * 0.028, 0.032, 0, 0.098, 0.072, 0.09);
    box(sh, m.chrome, s * 0.036, 0.068, 0, 0.088, 0.028, 0.125, 0, 0, -s * 0.26);
    box(sh, m.trim, s * 0.06, 0.062, 0, 0.028, 0.018, 0.115);
    P(sh, G.sphere(10), m.dark, 0, 0, 0, 0.052, 0.052, 0.052);
    P(sh, G.capsule(0.04, 0.13), m.gun, 0, -0.13, 0);
    box(sh, m.chrome, s * 0.015, -0.12, 0.03, 0.062, 0.12, 0.042);
    box(sh, m.seam, s * 0.038, -0.13, 0, 0.008, 0.1, 0.008);
    const el = new THREE.Group();
    el.position.y = -0.26;
    sh.add(el);
    P(el, G.sphere(10), m.dark, 0, 0, 0, 0.042, 0.042, 0.042);
    P(el, G.capsule(0.043, 0.12), m.gun, 0, -0.12, 0);
    box(el, m.chrome, s * 0.012, -0.13, 0.01, 0.082, 0.13, 0.082, 0, 0.28, 0);
    const hand = new THREE.Group();
    hand.position.y = -0.24;
    el.add(hand);
    box(hand, m.gun, 0, -0.03, 0, 0.06, 0.065, 0.032);
    for (const fx of [-0.018, 0, 0.018])
      box(hand, m.chrome, fx, -0.082, 0.006, 0.013, 0.052, 0.013, -0.35, 0, 0);
    box(hand, m.chrome, -s * 0.032, -0.05, 0.014, 0.013, 0.042, 0.013, 0, 0, -s * 0.5);
    const mount = new THREE.Group();
    mount.position.set(0, -0.085, 0.02);
    hand.add(mount);
    j[s > 0 ? "shL" : "shR"] = sh;
    j[s > 0 ? "elL" : "elR"] = el;
    j[s > 0 ? "handL" : "handR"] = mount;
  }
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = false;
    }
  });
  return finishRobot(root, j, m, accent);
}

/** A small provider crest above the crown, so units of different providers tell apart. */
function roleCrest(head, role, m) {
  if (role === "antigravity" || role === "commit") {
    const halo = P(
      head,
      G.torus(0.1, 0.008, TAU, 32),
      m.core,
      0,
      0.245,
      0,
      1,
      1,
      1,
      Math.PI / 2,
      0,
      0,
    );
    halo.castShadow = false;
  } else if (role === "local") {
    for (const s of [1, -1]) {
      strut(
        head,
        m.gun,
        new THREE.Vector3(s * 0.04, 0.17, 0),
        new THREE.Vector3(s * 0.07, 0.27, -0.02),
        0.006,
      );
      P(head, G.sphere(8), m.core, s * 0.07, 0.275, -0.02, 0.014, 0.014, 0.014);
    }
  } else if (role === "lead") {
    P(head, G.prism(), m.trim, 0, 0.195, 0.035, 0.046, 0.056, 0.018);
  } else if (role === "chatgpt") {
    cyl(head, m.trim, 0, 0.22, -0.03, 0.032, 0.008, 18, 0.3, 0, 0);
  } else if (role === "gemini") {
    P(head, G.ico(0), m.core, 0, 0.255, 0, 0.02, 0.032, 0.02);
  } else {
    strut(
      head,
      m.gun,
      new THREE.Vector3(0, 0.19, -0.02),
      new THREE.Vector3(0, 0.285, -0.04),
      0.006,
    );
    P(head, G.sphere(8), m.core, 0, 0.29, -0.04, 0.013, 0.013, 0.013);
  }
}

/** What every robot has whatever its body: work halo, selection ring, wait icon and hit box. */
function finishRobot(root, j, m, accent, extra = {}) {
  const halo = new THREE.Mesh(
    G.ring(0.42, 0.5),
    owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(accent).multiplyScalar(2),
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    ),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.025;
  root.add(halo);
  const select = new THREE.Mesh(
    G.ring(0.6, 0.67),
    owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x6fb6ff).multiplyScalar(2.2),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    ),
  );
  select.rotation.x = -Math.PI / 2;
  select.position.y = 0.03;
  select.visible = false;
  root.add(select);
  const waitIcon = new THREE.Group();
  waitIcon.position.y = 1.72;
  for (const x of [-0.05, 0.05]) box(waitIcon, holo(0xffb020, 0.9, 2.4), x, 0, 0, 0.04, 0.16, 0.04);
  waitIcon.traverse((o) => (o.castShadow = false));
  waitIcon.visible = false;
  root.add(waitIcon);
  const hit = new THREE.Mesh(G.cyl(8), new THREE.MeshBasicMaterial());
  hit.scale.set(0.38, 1.5, 0.38);
  hit.position.y = 0.75;
  hit.layers.set(HIT_LAYER);
  root.add(hit);
  return {
    root,
    j,
    m,
    halo,
    select,
    waitIcon,
    hit,
    accent,
    tools: new Map(),
    tool: null,
    opacity: 1,
    eyeAt: extra.eyeAt ?? ULTRON_EYE,
  };
}

/** Where the eyes are, from the head joint (spark origin for the "scan" action). */
const ULTRON_EYE = Object.freeze(new THREE.Vector3(0, 0.096, 0.09));

/**
 * Get a loaded Prime unit model ready to clone: its body (the PrimeUnit node, the rig's root) and
 * where its eyes are. Null when the file is not a Prime unit (a joint the village needs is missing).
 */
function primeTemplate(gltf) {
  const body = gltf.scene.getObjectByName("PrimeUnit") ?? gltf.scene;
  const names = [];
  body.traverse((o) => names.push(o.name));
  if (missingJoints(names).length) return null;
  body.updateMatrixWorld(true);
  const head = body.getObjectByName("J_head").getWorldPosition(new THREE.Vector3());
  const eyes = new THREE.Box3();
  body.traverse((o) => {
    if (o.isMesh && primeMeshInfo(o.name)?.kind === "eye") eyes.expandByObject(o);
  });
  const eyeAt = eyes.isEmpty()
    ? ULTRON_EYE
    : new THREE.Vector3(
        (eyes.min.x + eyes.max.x) / 2 - head.x,
        (eyes.min.y + eyes.max.y) / 2 - head.y,
        eyes.max.z - head.z,
      );
  return { body, eyeAt };
}

/**
 * The Prime unit: the Blender-built model (public/models/prime_unit.glb, see tools/blender). It
 * has the procedural robot's rig and material slots, so every pose, tool and effect works on it.
 * The geometry is shared by every unit; the materials are the robot's own.
 */
function buildPrime(role, template) {
  const accent = accentFor(role);
  const m = robotMaterials(accent);
  const root = new THREE.Group();
  const body = template.body.clone(true);
  root.add(body);
  const j = {};
  body.traverse((o) => {
    if (o.name.startsWith("J_")) j[o.name.slice(2)] = o;
    if (!o.isMesh) return;
    const info = primeMeshInfo(o.name);
    o.material = m[info?.material ?? "chrome"];
    o.castShadow = !info?.glow;
    o.receiveShadow = false;
  });
  roleCrest(j.head, role, m);
  return finishRobot(root, j, m, accent, { eyeAt: template.eyeAt });
}

/**
 * Effects layered on a classic robot rig without touching its sculpt: jet-boot flames under both feet,
 * a palm emitter for transmitting, the teleport beam and scan ring for beaming in and out, and a
 * world-space clip plane that builds (or erases) the body from the feet up.
 */
function addRobotFx(r) {
  const glowMat = (color, opacity, boost = 2.2) =>
    owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(boost),
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
  const outer = glowMat(r.accent, 0.7, 2.4);
  const inner = glowMat(0xfff1d6, 0.9, 1.6);
  r.flames = [r.j.kneeL, r.j.kneeR].map((knee) => {
    const g = new THREE.Group();
    g.position.set(0, -0.345, 0.03);
    knee.add(g);
    // Cones point down from the sole: base at the foot, tip below.
    const o = P(g, G.cone(12), outer, 0, -0.5, 0, 1, 1, 1, Math.PI, 0, 0);
    const c = P(g, G.cone(10), inner, 0, -0.5, 0, 0.45, 0.62, 0.45, Math.PI, 0, 0);
    for (const m of [o, c]) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
    g.visible = false;
    return { g, knee };
  });
  r.palm = P(
    r.j.handR,
    G.sphere(12),
    glowMat(r.accent, 0.9, 2.6),
    0,
    -0.01,
    0.02,
    0.04,
    0.04,
    0.04,
  );
  r.palm.castShadow = false;
  r.palm.visible = false;
  const beamGeo = geo("beamTube", () => new THREE.CylinderGeometry(1, 1, 1, 28, 1, true));
  r.beamMat = glowMat(r.accent, 0, 1.7);
  r.beamMat.side = THREE.DoubleSide;
  r.beam = P(r.root, beamGeo, r.beamMat, 0, 1.6, 0, 0.46, 3.2, 0.46);
  r.beam.castShadow = false;
  r.beam.visible = false;
  r.scanMat = glowMat(0xffffff, 0, 1.8);
  r.scanMat.side = THREE.DoubleSide;
  r.scan = P(r.root, G.ring(0.26, 0.4, 48), r.scanMat, 0, 0, 0, 1, 1, 1, -Math.PI / 2, 0, 0);
  r.scan.castShadow = false;
  r.scan.visible = false;
  r.clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4);
  for (const key of ["chrome", "gun", "dark", "seam", "eye", "core", "trim"]) {
    r.m[key].clippingPlanes = [r.clip];
    r.m[key].clipShadows = true;
  }
}

/** Per-topic 3D tool rigs (plus a project-domain prop), created lazily and attached to the hand or body. */
function buildTool(r, topic, theme = null) {
  const a = r.accent;
  const tool = { topic, parts: [], update() {} };
  const add = (parent, g) => {
    parent.add(g);
    tool.parts.push(g);
    return g;
  };
  if (topic === "mechanic") {
    const w = add(r.j.handR, new THREE.Group());
    box(w, M.steel, 0, -0.08, 0, 0.022, 0.2, 0.012);
    P(w, G.torus(0.03, 0.011, 4.6, 16), M.steel, 0, -0.2, 0, 1, 1, 1, 0, 0, 2.3);
    const tip = new THREE.Object3D();
    tip.position.set(0, -0.22, 0);
    w.add(tip);
    const pos = new THREE.Vector3();
    tool.update = (t, pose, dt, fx, motion) => {
      if (!motion || pose.tool < 0.82) return;
      tip.getWorldPosition(pos);
      for (let i = 0; i < 4; i += 1) {
        fx.sparks.emit(
          pos.x,
          pos.y,
          pos.z,
          (Math.random() - 0.5) * 2.2,
          Math.random() * 2.4 + 0.4,
          (Math.random() - 0.5) * 2.2,
          0.45 + Math.random() * 0.3,
          0.05,
          6,
          3.2,
          0.9,
          1,
          7.5,
          -0.02,
        );
      }
      fx.sparks.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.08, 0.45, 5, 3.5, 1.5, 0.8, 0, 0);
    };
  } else if (topic === "security") {
    const s = add(r.j.handR, new THREE.Group());
    box(s, M.steelDark, 0, -0.04, 0, 0.045, 0.1, 0.035);
    cyl(s, glow(0xff3322, 3), 0, -0.095, 0, 0.018, 0.01, 12);
    const beamMat = owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xff3a26).multiplyScalar(1.8),
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const beam = P(s, G.beam(), beamMat, 0, -0.1, 0, 0.5, 0.5, 2.6, Math.PI / 2, 0, 0);
    beam.castShadow = false;
    const shield = add(r.j.handL, new THREE.Group());
    const hex = P(
      shield,
      G.cyl(6),
      holo(a, 0.45, 1.6),
      0.06,
      0.08,
      0,
      0.13,
      0.012,
      0.13,
      0,
      0,
      Math.PI / 2,
    );
    hex.castShadow = false;
    tool.update = (t) => {
      beamMat.opacity = 0.16 + Math.sin(t * 9) * 0.05;
    };
  } else if (topic === "designer") {
    const tex = uiScreenTexture(`#${new THREE.Color(a).getHexString()}`, theme);
    tex.userData.owned = true;
    const slateMat = owned(
      new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color(1.6, 1.6, 1.8),
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const slate = add(r.root, new THREE.Group());
    const pane = P(slate, G.plane(), slateMat, 0, 1.0, 0.42, 0.56, 0.35, 1, -0.4, 0, 0);
    pane.castShadow = false;
    const stylus = add(r.j.handR, new THREE.Group());
    cyl(stylus, M.steel, 0, -0.05, 0, 0.007, 0.13, 8);
    P(stylus, G.sphere(8), glow(a, 4), 0, -0.12, 0, 0.012, 0.012, 0.012);
    tool.update = (t) => {
      slateMat.opacity = 0.72 + Math.sin(t * 13) * 0.06;
      tex.offset.x = Math.floor(t * 0.8) * 0.1;
    };
  } else if (topic === "tester") {
    const dev = add(r.j.handL, new THREE.Group());
    box(dev, M.steelDark, 0, -0.03, 0.03, 0.14, 0.09, 0.025, -0.9, 0, 0);
    box(dev, glow(0x3cff8a, 1.6), 0, -0.025, 0.045, 0.11, 0.06, 0.004, -0.9, 0, 0);
    const N = 40;
    const pts = new Float32Array(N * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pts, 3).setUsage(THREE.DynamicDrawUsage));
    g.userData.owned = true;
    const lineMat = owned(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(0.6, 4, 1.6),
        transparent: true,
        opacity: 0.95,
      }),
    );
    const line = new THREE.Line(g, lineMat);
    line.position.set(0, 1.28, 0.32);
    line.frustumCulled = false;
    add(r.root, line);
    const gauge = add(r.root, new THREE.Group());
    gauge.position.set(0.2, 1.12, 0.3);
    P(gauge, G.torus(0.06, 0.006, TAU, 24), holo(0x3cff8a, 0.8, 2.2), 0, 0, 0);
    const needle = box(gauge, holo(0xff5a3a, 0.95, 2.6), 0, 0.025, 0, 0.006, 0.05, 0.006);
    tool.update = (t) => {
      for (let i = 0; i < N; i += 1) {
        const x = (i / (N - 1) - 0.5) * 0.5;
        const y =
          Math.sin(i * 0.6 + t * 9) * 0.045 * Math.sin(t * 2 + i * 0.12) +
          (i % 13 === Math.floor(t * 6) % 13 ? 0.06 : 0);
        pts.set([x, y, 0], i * 3);
      }
      g.attributes.position.needsUpdate = true;
      needle.parent.rotation.z = Math.sin(t * 3) * 0.9;
    };
  } else if (topic === "ai") {
    const lat = add(r.root, new THREE.Group());
    lat.position.set(0, 1.72, 0.22);
    const wire = owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(a).multiplyScalar(2.4),
        wireframe: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    P(lat, G.ico(1), wire, 0, 0, 0, 0.17, 0.17, 0.17).castShadow = false;
    P(lat, G.sphere(12), glow(0xffffff, 5), 0, 0, 0, 0.05, 0.05, 0.05).castShadow = false;
    const orbits = [];
    for (let i = 0; i < 3; i += 1) {
      const o = new THREE.Group();
      o.rotation.set(i * 1.1, i * 0.7, 0);
      lat.add(o);
      P(o, G.torus(0.26, 0.003, TAU, 40), holo(a, 0.5, 2), 0, 0, 0).castShadow = false;
      const node = P(o, G.sphere(8), glow(a, 5), 0.26, 0, 0, 0.022, 0.022, 0.022);
      node.castShadow = false;
      orbits.push(o);
    }
    tool.update = (t) => {
      lat.rotation.y = t * 0.8;
      lat.rotation.x = Math.sin(t * 0.5) * 0.3;
      orbits.forEach((o, i) => (o.rotation.z = t * (1.4 + i * 0.6)));
      lat.position.y = 1.72 + Math.sin(t * 1.6) * 0.04;
    };
  } else if (topic === "devops") {
    const con = add(r.root, new THREE.Group());
    con.position.set(0, 0, 0.46);
    box(con, M.steelDark, 0, 0.32, 0, 0.42, 0.64, 0.22);
    box(con, M.steel, 0, 0.66, -0.02, 0.44, 0.04, 0.26, 0.3, 0, 0);
    const btn = [0x2fe07c, 0xffb020, 0xff3a2a, 0x3fa0ff];
    btn.forEach((c, i) =>
      box(con, glow(c, 2.4), -0.15 + i * 0.1, 0.69, 0.02, 0.05, 0.02, 0.05, 0.3, 0, 0),
    );
    const levers = [];
    for (const x of [-0.12, 0.12]) {
      const lv = new THREE.Group();
      lv.position.set(x, 0.66, -0.06);
      con.add(lv);
      cyl(lv, M.steel, 0, 0.1, 0, 0.01, 0.2, 6);
      P(lv, G.sphere(10), M.redPaint, 0, 0.2, 0, 0.025, 0.025, 0.025);
      levers.push(lv);
    }
    const graph = new THREE.Group();
    graph.position.set(0, 1.5, 0.05);
    con.add(graph);
    const nodes = [
      [0, 0, 0],
      [0, 0.12, 0],
      [0, 0.24, 0],
      [0.1, 0.18, 0],
      [0.1, 0.3, 0],
      [0, 0.36, 0],
    ];
    nodes.forEach(
      ([x, y, z], i) =>
        (P(
          graph,
          G.sphere(8),
          glow(i === 3 || i === 4 ? 0xffb020 : 0x3fa0ff, 4),
          x,
          y - 0.18,
          z,
          0.022,
          0.022,
          0.022,
        ).castShadow = false),
    );
    const segs = new Float32Array([
      0, -0.18, 0, 0, 0.18, 0, 0, -0.06, 0, 0.1, 0, 0, 0.1, 0, 0, 0.1, 0.12, 0, 0.1, 0.12, 0, 0,
      0.18, 0,
    ]);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(segs, 3));
    lg.userData.owned = true;
    graph.add(
      new THREE.LineSegments(
        lg,
        owned(new THREE.LineBasicMaterial({ color: new THREE.Color(1, 2.4, 4) })),
      ),
    );
    tool.update = (t, pose) => {
      levers[0].rotation.x = -0.5 + pose.tool;
      levers[1].rotation.x = 0.5 - pose.tool;
      graph.rotation.y = t * 0.9;
    };
  } else {
    const book = add(r.j.handL, new THREE.Group());
    box(book, M.woodDark, 0, -0.02, 0.05, 0.17, 0.02, 0.13, -1.1, 0, 0);
    box(book, glow(0xfff4dc, 1.4), 0, -0.012, 0.055, 0.15, 0.004, 0.115, -1.1, 0, 0);
    const quill = add(r.j.handR, new THREE.Group());
    P(quill, G.cone(8), M.whitePaint, 0, -0.06, 0, 0.012, 0.14, 0.012, Math.PI, 0, 0);
    P(quill, G.sphere(8), glow(a, 5), 0, -0.135, 0, 0.01, 0.01, 0.01);
    const lines = add(r.root, new THREE.Group());
    lines.position.set(0, 1.32, 0.38);
    const bars = [];
    for (let i = 0; i < 4; i += 1) {
      const bar = box(lines, holo(a, 0.8, 2.2), 0, -i * 0.06, 0, 0.36, 0.014, 0.004);
      bar.castShadow = false;
      bars.push(bar);
    }
    tool.update = (t, pose) => {
      bars.forEach((bar, i) => {
        const p = clamp(pose.tool * 4 - i, 0, 1);
        bar.scale.x = 0.05 + p * (i === 3 ? 0.55 : 1) * 0.36;
        bar.position.x = -0.18 + (bar.scale.x * 1) / 2;
      });
    };
  }
  const prop = topic === "designer" || topic === "ai" ? null : themeProp(theme, a);
  if (prop) {
    add(prop.attach === "root" ? r.root : r.j.handL, prop.group);
    const base = tool.update;
    tool.update = (t, pose, dt, fx, motion) => {
      base(t, pose, dt, fx, motion);
      prop.update(t, pose);
    };
  }
  for (const part of tool.parts) part.traverse((o) => o.isMesh && (o.castShadow = false));
  return tool;
}

/**
 * Project-domain prop so robots visibly work on *your* kind of product:
 * clapperboard + film strip (video), mic + waveform (audio), envelopes (email),
 * barcode scanner (commerce), controller (game), data cube (data).
 */
function themeProp(theme, accent) {
  const g = new THREE.Group();
  if (theme === "video") {
    box(g, M.slate, 0, -0.04, 0.05, 0.16, 0.11, 0.015, -1.0, 0, 0);
    const clap = new THREE.Group();
    clap.position.set(-0.08, -0.0, 0.035);
    g.add(clap);
    box(clap, M.whitePaint, 0.08, 0.012, 0, 0.16, 0.022, 0.016);
    const strip = new THREE.Group();
    strip.position.set(0.0, 0.42, 0.3);
    const film = [];
    for (let i = 0; i < 6; i += 1) {
      const fr = box(
        strip,
        owned(holo(i % 2 ? 0xffb347 : 0x5ab0ff, 0.75, 2.2).clone()),
        0,
        0,
        0,
        0.09,
        0.07,
        0.004,
      );
      film.push(fr);
    }
    g.add(strip);
    return {
      group: g,
      attach: "hand",
      update(t) {
        clap.rotation.z = Math.max(0, Math.sin(t * 5)) * 0.6;
        film.forEach((fr, i) => {
          const u = (((t * 0.35 + i / film.length) % 1) + 1) % 1;
          fr.position.set(-0.3 + u * 0.6, Math.sin(u * Math.PI) * 0.05, 0);
          fr.material.opacity = Math.sin(u * Math.PI) * 0.85;
        });
      },
    };
  }
  if (theme === "audio") {
    cyl(g, M.steelDark, 0, -0.06, 0.02, 0.012, 0.1, 10);
    P(g, G.sphere(14), M.steel, 0, -0.125, 0.02, 0.028, 0.034, 0.028);
    const waves = [];
    for (let i = 0; i < 7; i += 1) {
      const w = box(g, holo(accent, 0.85, 2.4), -0.09 + i * 0.03, 0.18, 0.12, 0.018, 0.1, 0.004);
      waves.push(w);
    }
    return {
      group: g,
      attach: "hand",
      update(t) {
        waves.forEach((w, i) => (w.scale.y = 0.2 + Math.abs(Math.sin(t * 7 + i * 0.9)) * 1.1));
      },
    };
  }
  if (theme === "email") {
    const env = new THREE.Group();
    env.position.set(0, -0.05, 0.05);
    g.add(env);
    box(env, M.whitePaint, 0, 0, 0, 0.13, 0.085, 0.006, -1.0, 0, 0);
    box(env, glow(0xd04040, 1.4), 0.04, 0.0, 0.006, 0.02, 0.02, 0.004, -1.0, 0, 0);
    const flying = [];
    for (let i = 0; i < 3; i += 1) {
      const f = new THREE.Group();
      g.add(f);
      box(f, holo(accent, 0.8, 2.2), 0, 0, 0, 0.08, 0.05, 0.004);
      flying.push(f);
    }
    return {
      group: g,
      attach: "hand",
      update(t) {
        flying.forEach((f, i) => {
          const u = (((t * 0.5 + i / 3) % 1) + 1) % 1;
          f.position.set(Math.sin(u * 4 + i) * 0.08, 0.05 + u * 0.5, 0.1 + u * 0.25);
          f.scale.setScalar(1 - u * 0.6);
          f.rotation.z = u * 2;
        });
      },
    };
  }
  if (theme === "commerce") {
    box(g, M.steelDark, 0, -0.05, 0.02, 0.05, 0.1, 0.035);
    box(g, M.hazard, 0, -0.01, 0.045, 0.055, 0.06, 0.02);
    const beamMat = owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xff3a26).multiplyScalar(2.2),
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const line = P(g, G.plane(), beamMat, 0, -0.1, 0.3, 0.16, 0.5, 1, Math.PI / 2, 0, 0);
    return {
      group: g,
      attach: "hand",
      update(t) {
        line.scale.x = 0.16 + Math.sin(t * 6) * 0.04;
        beamMat.opacity = Math.sin(t * 3) > -0.2 ? 0.55 : 0.05;
      },
    };
  }
  if (theme === "game") {
    box(g, M.slate, 0, -0.05, 0.04, 0.15, 0.03, 0.07, -0.6, 0, 0);
    for (const x of [-0.08, 0.08]) P(g, G.sphere(10), M.slate, x, -0.06, 0.03, 0.035, 0.022, 0.04);
    const btns = [0x2fe07c, 0xff3a2a, 0x3fa0ff, 0xffb020].map((c, i) =>
      box(
        g,
        glow(c, 2),
        0.03 + (i % 2) * 0.02,
        -0.03,
        0.05 + Math.floor(i / 2) * 0.015,
        0.012,
        0.01,
        0.012,
        -0.6,
        0,
        0,
      ),
    );
    return {
      group: g,
      attach: "hand",
      update(t) {
        btns.forEach(
          (b, i) => (b.position.y = -0.03 - (Math.sin(t * 11 + i * 1.7) > 0.6 ? 0.004 : 0)),
        );
      },
    };
  }
  if (theme === "data") {
    const cube = new THREE.Group();
    cube.position.set(0, 1.62, 0.3);
    g.add(cube);
    const wire = owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(accent).multiplyScalar(2.2),
        wireframe: true,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    P(cube, G.box(), wire, 0, 0, 0, 0.18, 0.18, 0.18);
    for (let i = 0; i < 4; i += 1)
      box(
        cube,
        holo([0x3fa0ff, 0x4fd1a1, 0xffb020, 0xd06af0][i], 0.85, 2.2),
        -0.06 + i * 0.04,
        -0.04 + i * 0.02,
        0,
        0.025,
        0.04 + i * 0.03,
        0.025,
      );
    return {
      group: g,
      attach: "root",
      update(t) {
        cube.rotation.y = t * 0.9;
        cube.position.y = 1.62 + Math.sin(t * 1.4) * 0.03;
      },
    };
  }
  return null;
}

function setRobotOpacity(r, opacity) {
  if (Math.abs(r.opacity - opacity) < 0.01) return;
  const transparent = opacity < 0.99;
  for (const key of ["chrome", "gun", "dark", "seam", "eye", "core", "trim"]) {
    const mm = r.m[key];
    if (mm.transparent !== transparent) mm.needsUpdate = true;
    mm.transparent = transparent;
    mm.opacity = opacity;
  }
  r.opacity = opacity;
}

// ---------------------------------------------------------------------------------------------
// Labels (HTML overlay, CSP-safe: textContent + CSSOM only)
// ---------------------------------------------------------------------------------------------

class LabelLayer {
  constructor(container) {
    this.root = document.createElement("div");
    this.root.className = "l3d-layer";
    container.append(this.root);
    this.items = new Map();
    this.seen = new Set();
    this.frameItems = [];
  }

  begin() {
    this.seen.clear();
    this.frameItems.length = 0;
  }

  put(key, className, x, y, depth, fill, { priority = 2, declutter = false, nudge = false } = {}) {
    let el = this.items.get(key);
    if (!el) {
      el = document.createElement("div");
      this.root.append(el);
      this.items.set(key, el);
      el.dataset.sig = "";
    }
    if (el.className !== className) el.className = className;
    const prevSig = el.dataset.sig;
    fill(el);
    if (!el._w || el.dataset.sig !== prevSig) {
      el.style.display = "";
      el._w = Math.max(48, el.offsetWidth || 120);
      el._h = Math.max(18, el.offsetHeight || 22);
    }
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -100%)`;
    el.style.zIndex = String(Math.max(1, 5000 - Math.round(depth * 10)));
    this.seen.add(key);
    this.frameItems.push({ el, x, y, w: el._w, h: el._h, priority, declutter, nudge });
  }

  end() {
    for (const [key, el] of this.items) {
      if (!this.seen.has(key)) {
        el.remove();
        this.items.delete(key);
      }
    }
    // Suppress lower-priority badges that overlap an already-placed higher-priority pill.
    const sorted = [...this.frameItems].sort((a, b) => a.priority - b.priority);
    const placed = [];
    for (const item of sorted) {
      const box = {
        left: item.x - item.w / 2 - 4,
        right: item.x + item.w / 2 + 4,
        top: item.y - item.h - 3,
        bottom: item.y + 3,
      };
      const overlaps = (p) =>
        box.left < p.right && box.right > p.left && box.top < p.bottom && box.bottom > p.top;
      if (item.declutter && placed.some(overlaps)) {
        item.el.style.display = "none";
        continue;
      }
      if (item.nudge) {
        // Slide down below whatever it collides with instead of hiding (e.g. the founder pill).
        let moved = false;
        for (let tries = 0; tries < 3; tries += 1) {
          const hit = placed.find(overlaps);
          if (!hit) break;
          const dy = hit.bottom - box.top + 4;
          box.top += dy;
          box.bottom += dy;
          item.y += dy;
          moved = true;
        }
        if (moved) {
          item.el.style.transform = `translate3d(${Math.round(item.x)}px, ${Math.round(item.y)}px, 0) translate(-50%, -100%)`;
        }
      }
      item.el.style.display = "";
      placed.push(box);
    }
  }

  dispose() {
    this.root.remove();
  }
}

function setText(el, sig, build) {
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.replaceChildren(...build());
}

function span(className, text) {
  const s = document.createElement("span");
  s.className = className;
  s.textContent = text;
  return s;
}

// ---------------------------------------------------------------------------------------------
// Main scene
// ---------------------------------------------------------------------------------------------

/**
 * Create the realistic 3D village inside `container`.
 * @param {object} opts
 * @param {HTMLElement} opts.container
 * @param {(now:number) => any[]} opts.getFrame  frame villages from village.mjs
 * @param {(hit: {kind:string,key:string}|null) => void} [opts.onHover]
 * @param {(hit: {kind:string,key:string}|null) => void} [opts.onSelect]
 * @param {(info: {zoom:number, azimuth:number, mode:string}) => void} [opts.onCamera]
 * @param {() => void} [opts.onAfterFrame]
 */
export function createScene3D(opts) {
  const { container } = opts;
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  // Robots beam in and out with a world-space clip plane (see addRobotFx).
  renderer.localClippingEnabled = true;
  const canvasEl = renderer.domElement;
  canvasEl.className = "village3d-canvas";
  canvasEl.tabIndex = 0;
  canvasEl.setAttribute("role", "img");
  canvasEl.setAttribute(
    "aria-label",
    "Realistic 3D village. Drag to orbit, right-drag or two fingers to pan, scroll or pinch to zoom, click a robot or building to inspect.",
  );
  container.append(canvasEl);
  const labels = new LabelLayer(container);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1.6, 0.1, 3000);
  camera.position.set(30, 30, 30);
  const controls = new OrbitControls(camera, canvasEl);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = false;
  controls.minDistance = 2.2;
  controls.maxDistance = 220;
  controls.maxPolarAngle = 1.45;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN,
  };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  // Lights
  const hemi = new THREE.HemisphereLight(0xdfeeff, 0x4d5a36, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3);
  sun.castShadow = true;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  // Sky, stars, sea
  const skyMat = makeSkyMaterial();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 16), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(1600 * 3);
  for (let i = 0; i < 1600; i += 1) {
    const u = Math.random() * TAU;
    const v = Math.acos(Math.random() * 0.95);
    starPos.set(
      [Math.sin(v) * Math.cos(u) * 1100, Math.cos(v) * 1100, Math.sin(v) * Math.sin(u) * 1100],
      i * 3,
    );
  }
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 1.6,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  scene.add(stars);
  const waterNormals = waterNormalTexture();
  waterNormals.repeat.set(56, 56);
  const seaMat = new THREE.MeshStandardMaterial({
    color: 0x1d6584,
    roughness: 0.24,
    metalness: 0.08,
    normalMap: waterNormals,
    normalScale: new THREE.Vector2(0.18, 0.18),
  });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -2.3;
  sea.receiveShadow = true;
  scene.add(sea);
  const streamNormals = waterNormals.clone();
  streamNormals.repeat.set(6, 1);
  streamNormals.needsUpdate = true;
  const streamMat = new THREE.MeshStandardMaterial({
    color: 0x2b7090,
    roughness: 0.08,
    metalness: 0.15,
    normalMap: streamNormals,
    normalScale: new THREE.Vector2(0.5, 0.5),
  });
  const fallTex = waterfallTexture();
  const fallMat = new THREE.MeshStandardMaterial({
    map: fallTex,
    transparent: true,
    opacity: 0.85,
    roughness: 0.2,
    emissive: 0x335566,
    emissiveIntensity: 0.2,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  scene.fog = new THREE.Fog(0xcfe2ef, 120, 600);

  const sprite = spriteTexture();
  const fx = {
    sparks: new Particles(900, true, sprite),
    smoke: new Particles(500, false, sprite),
    water: new Particles(700, false, sprite),
  };
  for (const p of Object.values(fx)) scene.add(p.points);

  const envDay = buildEnvironment(renderer, 0);
  const envNight = buildEnvironment(renderer, 1);
  scene.environment = envDay;

  // Post-processing
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.4, 0.55, 0.88);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const worldGroup = new THREE.Group();
  const robotGroup = new THREE.Group();
  scene.add(worldGroup, robotGroup);

  const state = {
    world: null,
    signature: "",
    robots: new Map(),
    leaving: new Set(),
    mode: "orbit",
    azimuth: Math.PI / 4,
    theme: "day",
    night: 0,
    quality: "high",
    reduced: false,
    active: true,
    flight: null,
    tween: null,
    selectedBot: null,
    hover: null,
    pinned: null,
    animT: 0,
    last: performance.now(),
    raf: 0,
    width: 0,
    height: 0,
    lastCameraInfo: "",
    cinematicNext: 0,
    cinematicIndex: 0,
    pointer: null,
    hoverDirty: false,
    frameVillages: [],
    placement: neighborhoodPlacement([]),
    fit: 60,
    // Follow camera: next sight-line check, blocked checks in a row, and a pause after a drag.
    followCheckAt: 0,
    followBlocked: 0,
    camHoldUntil: 0,
    dragging: false,
  };

  // Robots are Prime units (public/models/prime_unit.glb) once that model has loaded. New robots
  // wait a moment for it; when it is missing, broken or slow, or the page has `?bot=classic`, they
  // are the procedural robot instead.
  const botModel = {
    want: botModelChoice(globalThis.location?.search),
    template: null,
    state: "off",
    since: performance.now(),
    swap: false,
    disposed: false,
  };
  if (botModel.want === "prime") {
    botModel.state = "loading";
    new GLTFLoader().load(
      PRIME_MODEL_URL,
      (gltf) => {
        const template = botModel.disposed ? null : primeTemplate(gltf);
        if (!template) {
          disposeModel(gltf.scene);
          botModel.state = "failed";
          return;
        }
        botModel.template = template;
        botModel.state = "ready";
        // Robots built while the model was still on its way beam back in as Prime units.
        botModel.swap = state.robots.size > 0;
      },
      undefined,
      () => {
        botModel.state = "failed";
      },
    );
  }
  const modelPending = () =>
    botModel.state === "loading" && performance.now() - botModel.since < MODEL_WAIT_MS;
  const buildRobot = (role) =>
    botModel.template ? buildPrime(role, botModel.template) : buildUltron(role);

  // ------------------------------------------------------------------ world building
  function worldSignature(villages) {
    return villages
      .map((v) => {
        const bs = (v.buildings ?? [])
          .map((b) => {
            const t = tileFor(b.id, v.tiles);
            return `${b.id}/${shapeKey3d(b)}/${extraFloors(b.level)}/${growthTier(b)}/${b.scaffold ? 1 : 0}/${t.col},${t.row}/${b.gates?.length ?? 0}`;
          })
          .join(",");
        return `${v.id}:${v.theme?.id ?? ""}:${v.board ?? 9}[${bs}]`;
      })
      .join("|");
  }

  /** A village that just grew: new landmarks rise and a ring sweeps out to the new shore. */
  function animateGrowth(nowMs) {
    state.world.rising = state.world.rising.filter((rise) => {
      const u = Math.min(1, Math.max(0, (nowMs - rise.start) / rise.ms));
      const e = 1 - (1 - u) ** 3;
      if (rise.obj) rise.obj.scale.y = Math.max(0.001, e);
      if (rise.wave) {
        rise.wave.scale.setScalar(rise.from + (rise.to - rise.from) * e);
        rise.wave.material.opacity = 0.75 * (1 - u);
        if (u >= 1) {
          rise.wave.parent?.remove(rise.wave);
          rise.wave.material.dispose();
        }
      }
      return u < 1;
    });
  }

  function buildWorld(villages) {
    if (state.world) {
      worldGroup.remove(state.world.group);
      disposeTree(state.world.group);
    }
    const placement = neighborhoodPlacement(villages);
    state.placement = placement;
    const group = new THREE.Group();
    const world = {
      group,
      islands: [],
      buildings: new Map(),
      landmarks: [],
      rising: [],
      grew: false,
    };
    // Board each village had in the last build: a larger one now means it just grew.
    const before = state.boards ?? new Map();
    const startMs = performance.now();
    villages.forEach((v, idx) => {
      const isl = placement.islands[idx] ?? placement.islands[0];
      const was = before.get(v.id) ?? 0;
      const grewFrom = was && isl.board > was ? was : 0;
      if (grewFrom) world.grew = true;
      const ig = new THREE.Group();
      ig.position.set(isl.x0, 0, isl.z0);
      group.add(ig);
      const seed = seedOf(v.id) + idx * 0.13;
      const r = rng(seed + 0.5);
      // Ground of this island: cells loC..hiC (0..10 for a compact 9x9 clearing), lo..hi units.
      const loC = isl.loCell;
      const hiC = isl.hiCell;
      const LO = isl.lo;
      const HI = isl.hi;
      const S = isl.size;
      // Neighbour connectors (paths to bridges)
      const conn = [];
      for (const road of placement.roads) {
        if (road.from === v.id) {
          if (road.axis === "x") for (let c = 6; c <= hiC; c += 1) conn.push({ col: c, row: 5 });
          else for (let row = 7; row <= hiC; row += 1) conn.push({ col: 5, row });
        }
        if (road.to === v.id) {
          if (road.axis === "x") for (let c = loC; c < 5; c += 1) conn.push({ col: c, row: 5 });
          else for (let row = loC; row < 5; row += 1) conn.push({ col: 5, row });
        }
      }
      const paths = [
        ...pathCells(v.buildings ?? [], v.tiles, isl.board),
        ...conn.filter((c) => c.row !== STREAM_ROW),
      ];
      const bCells = (v.buildings ?? []).map((b) => tileFor(b.id, v.tiles));
      const occupied = new Set([...paths, ...bCells].map((c) => `${c.col},${c.row}`));
      // Cliff body
      const body = new THREE.Mesh(
        islandBody(seed, S),
        owned(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 })),
      );
      body.position.set(LO, 0, LO);
      body.castShadow = true;
      body.receiveShadow = true;
      ig.add(body);
      // Grass slabs either side of the stream
      const terrain = ringTerrain(isl.board);
      const tex = groundTexture(renderer, paths, bCells, seed, {
        lo: loC,
        n: hiC - loC + 1,
        terrain,
      });
      const grassMat = owned(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
      const z0s = STREAM_ROW * CELL;
      const z1s = (STREAM_ROW + 1) * CELL;
      const MID = LO + S / 2;
      for (const [za, zb] of [
        [LO, z0s],
        [z1s, HI],
      ]) {
        const depth = zb - za;
        const slab = box(ig, M.earth, MID, -SLAB / 2 - 0.02, (za + zb) / 2, S, SLAB - 0.04, depth);
        slab.castShadow = false;
        const pg = new THREE.PlaneGeometry(S, depth);
        pg.rotateX(-Math.PI / 2);
        pg.translate(MID, 0, (za + zb) / 2);
        const uv = pg.attributes.uv;
        const pp = pg.attributes.position;
        for (let i = 0; i < pp.count; i += 1)
          uv.setXY(i, (pp.getX(i) - LO) / S, 1 - (pp.getZ(i) - LO) / S);
        pg.userData.owned = true;
        const grass = new THREE.Mesh(pg, grassMat);
        grass.receiveShadow = true;
        ig.add(grass);
      }
      // Stream channel, banks, and waterfalls off both cliff edges
      const sg = new THREE.PlaneGeometry(S + 0.9, CELL);
      sg.rotateX(-Math.PI / 2);
      sg.userData.owned = true;
      const stream = new THREE.Mesh(sg, streamMat);
      stream.position.set(MID, -0.17, (z0s + z1s) / 2);
      stream.receiveShadow = true;
      ig.add(stream);
      for (const z of [z0s, z1s]) {
        const bank = box(ig, M.stoneDark, MID, -0.2, z, S, 0.5, 0.16);
        bank.castShadow = false;
      }
      for (const x of [LO - 0.45, HI + 0.45]) {
        const fall = P(
          ig,
          G.plane(),
          fallMat,
          x,
          -1.25,
          (z0s + z1s) / 2,
          CELL * 0.9,
          2.2,
          1,
          0,
          Math.PI / 2,
          0,
        );
        fall.castShadow = false;
        fall.receiveShadow = false;
        fall.userData.keep = true;
      }
      // Buildings
      const obstacles = [];
      for (const b of v.buildings ?? []) {
        const shape = shapeKey3d(b);
        const tile = tileFor(b.id, v.tiles);
        const fp = footprintFor(b);
        const cx = (tile.col + 0.5) * CELL;
        const cz = (tile.row + 0.5) * CELL;
        const bg = new THREE.Group();
        bg.position.set(cx, 0, cz);
        const origin = new THREE.Vector3(isl.x0 + cx, 0, isl.z0 + cz);
        const tier = growthTier(b);
        const k = {
          // Storeys come from finished work (level) or from how big this area of the codebase is.
          floors: Math.max(extraFloors(b.level), shape === "machine" ? 0 : tier),
          gates: b.gates?.length ?? 0,
          theme: v.theme?.id ?? null,
          local: (v3) => new THREE.Vector3(origin.x + v3.x, v3.y, origin.z + v3.z),
        };
        const built = (BUILDERS[shape] ?? BUILDERS.workshop)(b, k);
        bg.add(built.group);
        if (b.scaffold && shape !== "bridge" && shape !== "town_square")
          scaffold(
            built.group,
            fp.w * CELL * 0.8,
            fp.d * CELL * 0.75,
            Math.min(built.top - 0.6, 4.5),
          );
        const spinners = YARDLESS.has(shape) ? [] : growthYard(built.group, tier, fp);
        mergeStatic(built.group);
        let windowMesh = null;
        built.group.traverse((o) => {
          if (o.isMesh && o.material === M.window) windowMesh = o;
        });
        const ringMat = owned(
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(0x6fb6ff).multiplyScalar(2),
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
        );
        const ring = new THREE.Mesh(G.ring(fp.radius + 0.15, fp.radius + 0.3, 72), ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.04;
        bg.add(ring);
        const hit = new THREE.Mesh(G.box(), new THREE.MeshBasicMaterial());
        hit.scale.set(fp.w * CELL, built.top, fp.d * CELL);
        hit.position.y = built.top / 2;
        hit.layers.set(HIT_LAYER);
        hit.userData.pick = { kind: "building", key: b._hitKey ?? b.id };
        bg.add(hit);
        ig.add(bg);
        const radius = shape === "bridge" ? 0.35 : fp.radius * 0.82;
        obstacles.push({ x: origin.x, z: origin.z, radius, id: b.id, top: built.top, shape });
        world.buildings.set(b._hitKey ?? b.id, {
          key: b._hitKey ?? b.id,
          id: b.id,
          name: b.name ?? b.id,
          radius: fp.radius,
          villageId: v.id,
          group: bg,
          anim: spinners.length
            ? (t, dt, s) => {
                built.anim(t, dt, s);
                for (const sp of spinners)
                  sp.obj.rotation[sp.axis] = t * sp.speed * (s.active ? 1 : 0.15);
              }
            : built.anim,
          top: built.top,
          origin,
          ring,
          ringMat,
          windowMesh,
          hit,
          shape,
        });
      }
      // Project-domain landmark (film reels for video apps, mail sorter for email, GPU rack for AI...)
      const lmMake = Object.hasOwn(LANDMARKS, v.theme?.landmark ?? "")
        ? LANDMARKS[v.theme.landmark]
        : null;
      if (lmMake) {
        const cell = LANDMARK_CELLS.find(([c, row]) => {
          if (row === STREAM_ROW || occupied.has(`${c},${row}`)) return false;
          const wx = (c + 0.5) * CELL;
          const wz = (row + 0.5) * CELL;
          // Keep clear of building footprints that spill over their cell.
          return obstacles.every(
            (o) => Math.hypot(o.x - isl.x0 - wx, o.z - isl.z0 - wz) > o.radius + 1.3,
          );
        });
        if (cell) {
          occupied.add(`${cell[0]},${cell[1]}`);
          const lx = (cell[0] + 0.5) * CELL;
          const lz = (cell[1] + 0.5) * CELL;
          const origin = new THREE.Vector3(isl.x0 + lx, 0, isl.z0 + lz);
          const lk = { local: (v3) => new THREE.Vector3(origin.x + v3.x, v3.y, origin.z + v3.z) };
          const lm = lmMake(lk);
          lm.group.position.set(lx, 0, lz);
          const pad = box(lm.group, M.concrete, 0, 0.04, 0, 3.0, 0.08, 1.9);
          pad.castShadow = false;
          mergeStatic(lm.group);
          ig.add(lm.group);
          obstacles.push({
            x: origin.x,
            z: origin.z,
            radius: 1.3,
            id: `landmark:${v.id}`,
            top: 2.6,
            shape: "landmark",
          });
          world.landmarks.push({ villageId: v.id, anim: lm.anim });
        }
      }
      // Growth-ring landmarks: one pair in the corners of each ring the village has grown into.
      for (const ring of ringLandmarks(isl.board)) {
        const make = Object.hasOwn(RING_BUILDERS, ring.id) ? RING_BUILDERS[ring.id] : null;
        if (!make) continue;
        occupied.add(`${ring.col},${ring.row}`);
        const lx = (ring.col + 0.5) * CELL;
        const lz = (ring.row + 0.5) * CELL;
        const lm = make();
        lm.group.position.set(lx, 0, lz);
        lm.group.rotation.y = Math.atan2(5.5 * CELL - lx, 5.5 * CELL - lz);
        mergeStatic(lm.group);
        ig.add(lm.group);
        // Landmarks of a ring the village has just grown into rise out of the ground.
        if (grewFrom && ring.board > grewFrom && !state.reduced) {
          lm.group.scale.y = 0.001;
          world.rising.push({ obj: lm.group, start: startMs + 500, ms: 1500 });
        }
        obstacles.push({
          x: isl.x0 + lx,
          z: isl.z0 + lz,
          radius: lm.radius,
          id: `ring:${v.id}:${ring.id}`,
          top: lm.top,
          shape: "landmark",
        });
        world.landmarks.push({ villageId: v.id, anim: lm.anim });
      }
      // Scenery: trees, lanterns, rocks (placed clear of buildings, landmarks, and robot stand-rings)
      const scenery = new THREE.Group();
      ig.add(scenery);
      // Tree trunks block the 360° walker (robots path through the canopy edge, so they don't).
      const trees = [];
      const plantTree = (tx, tz, kind) => {
        makeTree(scenery, tx, tz, r, kind);
        trees.push({ x: isl.x0 + tx, z: isl.z0 + tz, radius: 0.42, top: 2.2, shape: "tree" });
      };
      // Keep trees and rocks out of the farmland.
      for (const t of terrain) if (t.kind === "field") occupied.add(`${t.col},${t.row}`);
      const free = (c, row) => !occupied.has(`${c},${row}`) && row !== STREAM_ROW;
      const clearForTree = (tx, tz) =>
        tx > LO + 0.7 &&
        tx < HI - 0.7 &&
        tz > LO + 0.7 &&
        tz < HI - 0.7 &&
        obstacles.every((o) => Math.hypot(isl.x0 + tx - o.x, isl.z0 + tz - o.z) > o.radius + 1.45);
      DECOR_TREES.forEach((cell, i) => {
        if (!free(cell.col, cell.row)) return;
        const tx = (cell.col + 0.5) * CELL + (r() - 0.5) * 0.6;
        const tz = (cell.row + 0.5) * CELL + (r() - 0.5) * 0.6;
        if (clearForTree(tx, tz)) plantTree(tx, tz, i % 3);
      });
      // More scenery on bigger islands: the rim stays wooded as the village grows.
      const cellsAcross = hiC - loC + 1;
      for (
        let i = 0, count = Math.round((26 * cellsAcross * cellsAcross) / 121);
        i < count;
        i += 1
      ) {
        const c = loC + Math.floor(r() * cellsAcross);
        const row = loC + Math.floor(r() * cellsAcross);
        const edge = c === loC || c === hiC || row === loC || row === hiC || r() < 0.25;
        if (!edge || !free(c, row)) continue;
        const tx = (c + 0.2 + r() * 0.6) * CELL;
        const tz = (row + 0.2 + r() * 0.6) * CELL;
        if (r() < 0.55) {
          if (clearForTree(tx, tz)) plantTree(tx, tz, Math.floor(r() * 3));
        } else if (clearForTree(tx, tz)) {
          P(
            scenery,
            G.dodeca(),
            M.rock,
            tx,
            0.08,
            tz,
            0.2 + r() * 0.25,
            0.14 + r() * 0.15,
            0.2 + r() * 0.2,
            r(),
            r(),
            r(),
          );
        }
      }
      for (const cell of DECOR_LANTERNS) {
        if (bCells.some((b) => b.col === cell.col && b.row === cell.row)) continue;
        makeLantern(scenery, cell.col * CELL + 0.25, cell.row * CELL + 0.25);
      }
      mergeStatic(scenery);
      const bridgeTile =
        Object.hasOwn(v.tiles ?? {}, "bridge") && (v.buildings ?? []).some((b) => b.id === "bridge")
          ? v.tiles.bridge
          : null;
      if (grewFrom && !state.reduced) {
        // A ring of light sweeps from the old shore to the new one.
        const wave = new THREE.Mesh(
          G.ring(0.97, 1, 96),
          owned(
            new THREE.MeshBasicMaterial({
              color: new THREE.Color(0x8fd3ff).multiplyScalar(1.6),
              transparent: true,
              opacity: 0.75,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              side: THREE.DoubleSide,
            }),
          ),
        );
        wave.rotation.x = -Math.PI / 2;
        wave.position.set(isl.cx, 0.12, isl.cz);
        const from = (gridBounds(grewFrom).cells * CELL) / Math.SQRT2;
        const to = isl.size / Math.SQRT2;
        wave.scale.setScalar(from);
        group.add(wave);
        world.rising.push({ wave, from, to, start: startMs, ms: 1700 });
      }
      world.islands.push({
        id: v.id,
        name: v.name,
        isl,
        obstacles,
        trees,
        paths,
        stream: { z0: isl.z0 + z0s, z1: isl.z0 + z1s },
        bridgeX: bridgeTile
          ? {
              x0: isl.x0 + bridgeTile.col * CELL - 0.1,
              x1: isl.x0 + (bridgeTile.col + 1) * CELL + 0.1,
            }
          : null,
        mist: [
          new THREE.Vector3(isl.minX - 0.45, -2.2, isl.z0 + (z0s + z1s) / 2),
          new THREE.Vector3(isl.maxX + 0.45, -2.2, isl.z0 + (z0s + z1s) / 2),
        ],
      });
    });
    // Neighbour bridges across the sea
    for (const road of placement.roads) {
      const bg = new THREE.Group();
      const along = road.axis === "x";
      const len = (along ? road.x2 - road.x1 : road.z2 - road.z1) + 1.6;
      bg.position.set((road.x1 + road.x2) / 2, 0, (road.z1 + road.z2) / 2);
      if (!along) bg.rotation.y = Math.PI / 2;
      box(bg, M.wood, 0, -0.06, 0, len, 0.12, 1.5);
      for (let x = -len / 2 + 0.1; x < len / 2; x += 0.3)
        box(bg, M.woodDark, x, 0.005, 0, 0.04, 0.01, 1.48);
      for (const s of [-1, 1]) {
        box(bg, M.steelDark, 0, -0.2, s * 0.78, len, 0.26, 0.08);
        box(bg, M.steel, 0, 0.55, s * 0.74, len, 0.05, 0.05);
        for (let x = -len / 2 + 0.2; x <= len / 2; x += 0.7)
          box(bg, M.steelDark, x, 0.28, s * 0.74, 0.05, 0.55, 0.05);
        P(bg, G.torus(len / 2 - 0.3, 0.05, Math.PI, 32), M.steel, 0, -0.1, s * 0.8, 1, 0.22, 1);
      }
      for (const x of [-len / 4, len / 4]) cyl(bg, M.stoneDark, x, -1.3, 0, 0.32, 2.4, 14);
      for (const x of [-len / 2 + 0.2, len / 2 - 0.2]) {
        makeLantern(bg, x, 0.9);
        makeLantern(bg, x, -0.9);
      }
      mergeStatic(bg);
      group.add(bg);
    }
    // 360° view: where a viewer may stand, what blocks the way (bridges are walkable, trees are
    // not), the street network the chevrons follow, and named places for the location card.
    world.pano = {
      // The 360° model works on each island's ground square, so cells count from its first cell.
      islands: world.islands.map((wi) => ({
        id: wi.id,
        x0: wi.isl.minX,
        z0: wi.isl.minZ,
        size: wi.isl.size,
        cells: wi.paths.map((c) => ({ col: c.col - wi.isl.loCell, row: c.row - wi.isl.loCell })),
        stream: wi.stream,
        bridgeX: wi.bridgeX,
        obstacles: [...wi.obstacles.filter((o) => o.shape !== "bridge"), ...wi.trees],
      })),
      roads: placement.roads,
    };
    world.panoObstacles = world.pano.islands.flatMap((i) => i.obstacles);
    state.boards = new Map(villages.map((v, i) => [v.id, placement.islands[i]?.board ?? 9]));
    world.panoGraph = streetGraph(world.pano.islands, placement.roads);
    world.places = [...world.buildings.values()].map((b) => ({
      name: b.name,
      key: b.key,
      x: b.origin.x,
      z: b.origin.z,
      villageId: b.villageId,
    }));
    worldGroup.add(group);
    state.world = world;
    // Lighting & framing follow world size
    const rad = placement.bounds.radius;
    const sh = sun.shadow.camera;
    sh.left = -rad - 4;
    sh.right = rad + 4;
    sh.top = rad + 4;
    sh.bottom = -rad - 4;
    sh.near = 1;
    sh.far = rad * 4 + 120;
    sh.updateProjectionMatrix();
    scene.fog.near = rad * 3 + 40;
    scene.fog.far = rad * 9 + 260;
    controls.maxDistance = rad * 6 + 60;
    state.fit = cameraPreset("orbit", placement.bounds, {
      azimuth: state.azimuth,
      aspect: camera.aspect,
    }).fitDistance;
  }

  // ------------------------------------------------------------------ robots
  function obstacleIsland(villageId) {
    return state.world?.islands.find((i) => i.id === villageId) ?? state.world?.islands[0];
  }

  function robotTarget(bot, idx, island) {
    const isl = state.placement.islands[idx] ?? state.placement.islands[0];
    let p = gridToWorld(bot.col, bot.row, isl);
    p = standPoint(p, island?.obstacles ?? []);
    let y = 0;
    const st = island?.stream;
    if (st && p.z > st.z0 - 0.25 && p.z < st.z1 + 0.25) {
      const onBridge = island.bridgeX && p.x > island.bridgeX.x0 && p.x < island.bridgeX.x1;
      if (onBridge) y = 0.24;
      else if (!bot.walking) p.z = p.z < (st.z0 + st.z1) / 2 ? st.z0 - 0.4 : st.z1 + 0.4;
      else y = -0.12;
    }
    return { x: p.x, y, z: p.z };
  }

  function syncRobots(villages, dt, t) {
    if (botModel.swap) {
      botModel.swap = false;
      for (const r of state.robots.values()) {
        robotGroup.remove(r.root);
        disposeTree(r.root);
      }
      state.robots.clear();
    }
    const seen = new Set();
    let arrivals = 0;
    villages.forEach((v, idx) => {
      const island = obstacleIsland(v.id);
      for (const bot of v.villagers ?? []) {
        const key = bot._botKey ?? `${v.id}:${bot.id}`;
        seen.add(key);
        const dest = bot.dest ?? { col: bot.col, row: bot.row };
        // Working in a neighbour village: the stand point is over there. All islands share one
        // grid, so it is still given in this village's frame; that island has the obstacles.
        const space = bot.visit?.villageId ?? "";
        const there = space ? obstacleIsland(space) : island;
        const destKey = `${space}|${dest.col},${dest.row}`;
        const goal = robotTarget(
          { ...bot, col: dest.col, row: dest.row, walking: false },
          idx,
          there,
        );
        let r = state.robots.get(key);
        if (!r || r.role !== bot.role) {
          if (!r && modelPending()) continue; // beam in as a Prime unit once the model is here
          const swap = Boolean(r);
          if (r) {
            robotGroup.remove(r.root);
            disposeTree(r.root);
          }
          r = buildRobot(bot.role);
          addRobotFx(r);
          r.role = bot.role;
          r.key = key;
          r.seed = seedOf(key);
          r.hit.userData.pick = { kind: "bot", key };
          r.root.position.set(goal.x, goal.y, goal.z);
          r.baseY = goal.y;
          r.destKey = destKey;
          r.space = space;
          r.yaw = Math.PI / 4;
          r.status = bot.status;
          r.trip = null;
          r.action = null;
          // New units beam in, a few at a time so a fresh page cascades instead of popping.
          if (!swap && !state.reduced) startAction(r, "spawn", t + Math.min(1.1, arrivals * 0.14));
          arrivals += 1;
          state.robots.set(key, r);
          robotGroup.add(r.root);
        }
        r.bot = bot;
        if (destKey !== r.destKey) {
          r.destKey = destKey;
          if (state.reduced) {
            r.trip = null;
            r.space = space;
            r.root.position.set(goal.x, r.root.position.y, goal.z);
          } else if (r.trip && r.trip.kind !== "walk") {
            // In the air: land first, then set off again (a flight if the village changes).
            r.nextGoal = goal;
            r.nextSpace = space;
            r.nextIsland = there;
          } else {
            // A change of village is a flight over the border; anything else walks or hops.
            startTrip(r, goal, there, { fly: (r.space ?? "") !== space });
            r.space = space;
          }
        }
        if (r.status !== bot.status) {
          const prev = r.status;
          r.status = bot.status;
          if (!state.reduced && bot.status === "done") startAction(r, "celebrate", t);
          else if (
            !state.reduced &&
            bot.status === "working" &&
            (prev === "idle" || prev === "done")
          )
            startAction(r, "powerup", t);
        }
        const travel = moveRobot(r, space ? { ...bot, at: bot.visit.at } : bot, goal, there, dt, t);
        poseRobot(r, bot, t, dt, travel);
      }
    });
    for (const [key, r] of state.robots) {
      if (seen.has(key)) continue;
      state.robots.delete(key);
      if (state.reduced) {
        robotGroup.remove(r.root);
        disposeTree(r.root);
      } else {
        r.leaving = t;
        r.halo.visible = false;
        r.select.visible = false;
        if (r.heat) r.heat.visible = false;
        r.waitIcon.visible = false;
        for (const tool of r.tools.values()) for (const part of tool.parts) part.visible = false;
        state.leaving.add(r);
      }
    }
    for (const r of state.leaving) beamOut(r, t);
  }

  /**
   * Plan a 3D trip to `goal`: stroll or run along the streets, jet-hop over the roofs, or (with
   * `{ fly: true }`) fly to a neighbour village along an arc high over the border.
   */
  function startTrip(r, goal, island, opts = {}) {
    const from = { x: r.root.position.x, z: r.root.position.z };
    const w = state.world;
    const obstacles = w?.panoObstacles ?? island?.obstacles ?? [];
    const trip = planTrip(from, goal, obstacles, opts);
    r.nextGoal = null;
    if (!trip) return;
    trip.start = state.animT;
    trip.fromY = r.baseY ?? 0;
    trip.toY = goal.y ?? 0;
    if (trip.kind === "walk" && w) {
      trip.pts = routePath(w.panoGraph, from, goal, w.panoObstacles, w.pano);
      // Long walks that bend round buildings would look slow: hop those over the roofs instead.
      const len = pathLength(trip.pts);
      if (len > HOP_MIN_DIST * 1.25 && !opts.walk) {
        const hop = planTrip(from, goal, obstacles, { hop: 1.6 });
        if (hop) {
          Object.assign(trip, hop, { start: trip.start, fromY: trip.fromY, toY: trip.toY });
          delete trip.pts;
        }
      } else {
        trip.pace = len > 3 ? 1.5 : 1;
        trip.dur = Math.max(0.5, len / (WALK_SPEED * trip.pace));
      }
    } else if (trip.kind === "walk") {
      trip.pts = [from, { x: goal.x, z: goal.z }];
      trip.pace = 1;
    }
    trip.phase = "";
    r.trip = trip;
    r.nextGoal = null;
  }

  function groundYAt(x, z) {
    for (const wi of state.world?.islands ?? []) {
      const st = wi.stream;
      if (!st || z < st.z0 - 0.25 || z > st.z1 + 0.25) continue;
      if (x < wi.isl.minX || x > wi.isl.maxX) continue;
      return wi.bridgeX && x > wi.bridgeX.x0 && x < wi.bridgeX.x1 ? 0.24 : -0.12;
    }
    return 0;
  }

  /** Advance a robot along its trip (or settle on its stand point). Returns the hop phase cues. */
  function moveRobot(r, bot, goal, island, dt, t) {
    const pos = r.root.position;
    if (state.reduced) r.trip = null; // the animation clock is frozen: settle at once
    const trip = r.trip;
    let travel = null;
    let heading = null;
    if (trip) {
      const u = (t - trip.start) / trip.dur;
      if (trip.kind === "walk") {
        const e = 0.5 - 0.5 * Math.cos(Math.PI * clamp(u, 0, 1));
        const p = pathPoint(trip.pts, e);
        pos.x = p.x;
        pos.z = p.z;
        r.baseY = groundYAt(p.x, p.z);
        if (u < 1) heading = { x: p.dx, z: p.dz };
      } else {
        travel = tripPoint(trip, u);
        pos.x = travel.x;
        pos.z = travel.z;
        r.baseY = trip.fromY + (trip.toY - trip.fromY) * clamp(u, 0, 1) + travel.y;
        // Flights turn as their path bows; hops face straight at where they land.
        if (trip.kind === "fly") heading = { x: travel.dx, z: travel.dz };
        else if (trip.dist > 0.5)
          heading = { x: trip.to.x - trip.from.x, z: trip.to.z - trip.from.z };
        if (travel.phase !== trip.phase) {
          hopCue(r, trip.phase, travel.phase);
          trip.phase = travel.phase;
        }
        if (trip.kind === "fly" && travel.phase === "air") contrail(r, trip, t);
      }
      if (u >= 1) {
        r.trip = null;
        travel = null;
        if (r.nextGoal) {
          const space = r.nextSpace ?? r.space ?? "";
          startTrip(r, r.nextGoal, r.nextIsland ?? island, { fly: (r.space ?? "") !== space });
          r.space = space;
        }
      }
    }
    if (!r.trip) {
      const k = state.reduced ? 1 : 1 - Math.exp(-dt * 6);
      pos.x += (goal.x - pos.x) * k;
      pos.z += (goal.z - pos.z) * k;
      r.baseY = (r.baseY ?? goal.y) + (goal.y - (r.baseY ?? goal.y)) * k;
    }
    // Facing: along the way when travelling, otherwise toward the building being worked on.
    let yaw = r.yaw;
    if (heading && Math.hypot(heading.x, heading.z) > 1e-4)
      yaw = facingYaw(heading.x, heading.z, r.yaw);
    else if (!r.trip && (bot.status === "working" || bot.status === "waiting")) {
      const b = island?.obstacles.find((o) => o.id === bot.at);
      if (b) yaw = facingYaw(b.x - pos.x, b.z - pos.z, r.yaw);
    }
    r.yaw = lerpAngle(r.yaw, yaw, state.reduced ? 1 : 1 - Math.exp(-dt * (r.trip ? 10 : 8)));
    r.root.rotation.y = r.yaw;
    return travel;
  }

  /** A thin vapour trail behind a robot flying between villages. */
  function contrail(r, trip, t) {
    if (state.reduced || t - (trip.trailAt ?? -1) < 0.045) return;
    trip.trailAt = t;
    const p = r.root.position;
    const night = state.night > 0.5;
    fx.smoke.emit(
      p.x + (Math.random() - 0.5) * 0.12,
      p.y + 0.18,
      p.z + (Math.random() - 0.5) * 0.12,
      (Math.random() - 0.5) * 0.1,
      -0.12,
      (Math.random() - 0.5) * 0.1,
      1.1,
      0.16,
      night ? 0.7 : 0.94,
      night ? 0.78 : 0.95,
      night ? 0.95 : 0.98,
      0.42,
      0,
      0.55,
    );
  }

  /** Lift-off and touch-down effects for jet hops. */
  function hopCue(r, from, to) {
    if (state.reduced) return;
    const p = r.root.position;
    if (to === "air") {
      for (let i = 0; i < 14; i += 1) {
        const a = Math.random() * TAU;
        fx.smoke.emit(
          p.x,
          0.1,
          p.z,
          Math.cos(a) * 1.4,
          0.25 + Math.random() * 0.4,
          Math.sin(a) * 1.4,
          0.9,
          0.34,
          0.82,
          0.8,
          0.76,
          0.5,
          0,
          0.7,
        );
      }
    } else if (to === "land" && from === "air") {
      for (let i = 0; i < 22; i += 1) {
        const a = (i / 22) * TAU;
        fx.smoke.emit(
          p.x + Math.cos(a) * 0.2,
          0.06,
          p.z + Math.sin(a) * 0.2,
          Math.cos(a) * 1.9,
          0.12 + Math.random() * 0.2,
          Math.sin(a) * 1.9,
          0.75,
          0.3,
          0.78,
          0.74,
          0.68,
          0.55,
          0,
          0.9,
        );
      }
    }
  }

  /** Start a one-shot action (spawn is never interrupted). Returns the action or null. */
  function startAction(r, name, start = state.animT) {
    if (!Object.hasOwn(ROBOT_ACTIONS, name)) return null;
    const cur = r.action;
    if (cur?.name === "spawn" && state.animT < cur.start + ROBOT_ACTIONS.spawn.dur) return null;
    r.action = { name, start, partner: null, fx: {} };
    return r.action;
  }

  /** Head and body look target: a conversation partner, otherwise a nearby camera. */
  function lookFor(r, action) {
    const pos = r.root.position;
    let target = null;
    let weight = 1;
    if (action?.partner) {
      if (action.partner === "founder" && founder.visible) target = founder.position;
      else target = state.robots.get(action.partner)?.root.position ?? null;
      if (target) target = tmpLook.set(target.x, target.y + 1.2, target.z);
    }
    if (!target) {
      const d = camera.position.distanceTo(pos);
      if (d > 9 || state.tween) return action?.name === "transmit" ? { yaw: 0, pitch: 0 } : null;
      weight = clamp((9 - d) / 3, 0, 1);
      target = camera.position;
    }
    const dx = target.x - pos.x;
    const dz = target.z - pos.z;
    const head = pos.y + 1.32;
    return {
      yaw: normalizeYaw(Math.atan2(dx, dz) - r.yaw),
      pitch: -Math.atan2(target.y - head, Math.max(0.3, Math.hypot(dx, dz))),
      weight,
    };
  }
  const tmpLook = new THREE.Vector3();
  const tmpFoot = new THREE.Vector3();

  function poseRobot(r, bot, t, dt, travel) {
    if (state.reduced) r.action = null;
    let action = null;
    if (r.action) {
      const dur = ROBOT_ACTIONS[r.action.name].dur;
      const u = (t - r.action.start) / dur;
      if (u >= 1) r.action = null;
      else if (u >= 0) action = { name: r.action.name, u, partner: r.action.partner };
    }
    const waiting = r.action?.name === "spawn" && t < r.action.start;
    const spawning = waiting || action?.name === "spawn";
    const walking = r.trip?.kind === "walk";
    const poseBot = { ...bot, walking, pace: walking ? r.trip.pace : 1 };
    const look = lookFor(r, action);
    const pose = robotPose(poseBot, t, r.seed, { travel, action, look });
    const { j } = r;
    j.hipL.rotation.x = pose.hipL;
    j.hipR.rotation.x = pose.hipR;
    j.kneeL.rotation.x = pose.kneeL;
    j.kneeR.rotation.x = pose.kneeR;
    j.shL.rotation.set(pose.shoulderL, 0, pose.shoulderLz);
    j.shR.rotation.set(pose.shoulderR, 0, pose.shoulderRz);
    j.elL.rotation.x = pose.elbowL;
    j.elR.rotation.x = pose.elbowR;
    j.spine.rotation.set(pose.spine, pose.twist, 0);
    j.neck.rotation.set(pose.headPitch, pose.headYaw, 0);
    r.root.position.y = (r.baseY ?? 0) + pose.bob;
    const flicker = state.reduced ? 1 : 0.94 + Math.random() * 0.06;
    r.m.eye.emissiveIntensity = 4.2 * pose.eye * flicker;
    r.m.seam.emissiveIntensity = 1.4 + 1.2 * pose.core;
    r.m.core.emissiveIntensity = 3.2 * pose.core;
    const working = pose.mode === "work" && !spawning;
    const topic = bot.topic ?? "mechanic";
    const toolKey = `${topic}|${bot.theme ?? ""}`;
    if (working) {
      if (!r.tools.has(toolKey)) r.tools.set(toolKey, buildTool(r, topic, bot.theme ?? null));
    }
    for (const [tp, tool] of r.tools) {
      const show = working && tp === toolKey;
      for (const part of tool.parts) part.visible = show;
      if (show) tool.update(t, pose, dt, fx, !state.reduced);
    }
    r.halo.visible = working;
    r.halo.material.opacity = 0.35 + 0.3 * Math.sin(t * 4 + r.seed * 6);
    r.waitIcon.visible = pose.mode === "wait" && !spawning;
    r.waitIcon.rotation.y = t * 1.5;
    r.select.visible = (Boolean(bot.selected) || state.selectedBot === r.key) && !spawning;
    r.select.rotation.z = t * 0.8;
    poseHeat(r, bot, t, spawning);
    const alpha = Number.isFinite(bot.alpha) ? bot.alpha : 1;
    setRobotOpacity(r, alpha >= 0.55 ? 1 : Math.max(0.4, alpha * 1.5));
    robotFx(r, pose, action, waiting, t, dt);
  }

  /** Ground ring colours: teal while spending, amber for a fast burn, crimson for a loop or conflict. */
  const HEAT_COLORS = { normal: 0x2fd6c0, high: 0xffb020, alert: 0xff1a3c };

  /**
   * The heat ring under a robot, made the first time it has something to show. It stays on the
   * ground while the robot bobs or jet-hops, and it is not part of the robot's clipped materials,
   * so it waits until the robot has beamed in.
   */
  function poseHeat(r, bot, t, spawning) {
    const level = Object.hasOwn(HEAT_COLORS, bot.heat) ? bot.heat : "none";
    if (!r.heat) {
      if (level === "none") return;
      r.heat = new THREE.Mesh(
        G.ring(0.74, 0.88),
        owned(
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
        ),
      );
      r.heat.rotation.x = -Math.PI / 2;
      r.heat.castShadow = false;
      r.heat.receiveShadow = false;
      r.heat.renderOrder = 2;
      r.heatLevel = "none";
      r.root.add(r.heat);
    }
    const show = level !== "none" && !spawning && !r.leaving;
    r.heat.visible = show;
    if (!show) return;
    if (r.heatLevel !== level) {
      r.heatLevel = level;
      r.heat.material.color
        .setHex(HEAT_COLORS[level])
        .multiplyScalar(level === "alert" ? 2.4 : 1.9);
    }
    r.heat.material.opacity = 0.8 * heatPulse(level, t, state.reduced);
    const p = r.root.position;
    r.heat.position.y = groundYAt(p.x, p.z) + 0.02 - p.y;
  }

  // Crimson warning beams between robots editing the same file: a pool of six, reused every frame.
  const conflictBeams = [];
  const beamGroup = new THREE.Group();
  for (let i = 0; i < 6; i += 1) {
    const beam = new THREE.Mesh(
      geo("conflictBeam", () => new THREE.CylinderGeometry(1, 1, 1, 10, 1, true)),
      owned(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(HEAT_COLORS.alert).multiplyScalar(2.2),
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      ),
    );
    beam.castShadow = false;
    beam.receiveShadow = false;
    beam.visible = false;
    beamGroup.add(beam);
    conflictBeams.push(beam);
  }
  scene.add(beamGroup);
  const beamFrom = new THREE.Vector3();
  const beamTo = new THREE.Vector3();
  const beamDir = new THREE.Vector3();
  const BEAM_UP = new THREE.Vector3(0, 1, 0);

  /** Point one beam from chest to chest for each pair of robots in an edit conflict. */
  function updateConflictBeams(villages, t) {
    let used = 0;
    if (state.world) {
      for (const [a, b] of conflictPairs(villages, conflictBeams.length)) {
        if (!linkEnd(a, beamFrom, true) || !linkEnd(b, beamTo, true)) continue;
        if (state.robots.get(a)?.leaving || state.robots.get(b)?.leaving) continue;
        beamDir.subVectors(beamTo, beamFrom);
        const len = beamDir.length();
        if (len < 0.05) continue;
        const beam = conflictBeams[used];
        used += 1;
        const pulse = heatPulse("alert", t, state.reduced);
        const w = 0.02 + 0.016 * pulse;
        beam.position.copy(beamFrom).addScaledVector(beamDir, 0.5);
        beam.quaternion.setFromUnitVectors(BEAM_UP, beamDir.divideScalar(len));
        beam.scale.set(w, len, w);
        beam.material.opacity = 0.35 + 0.55 * pulse;
        beam.visible = true;
      }
    }
    for (let i = used; i < conflictBeams.length; i += 1) conflictBeams[i].visible = false;
  }

  /** Jet flames, palm glow, the teleport scan, and celebration bursts. */
  function robotFx(r, pose, action, waiting, t, dt) {
    const motion = !state.reduced;
    const thrust = pose.thrust;
    for (const f of r.flames) {
      f.g.visible = thrust > 0.02;
      if (!f.g.visible) continue;
      const len = (0.1 + 0.42 * thrust) * (motion ? 0.82 + Math.random() * 0.36 : 1);
      const w = 0.045 + 0.02 * thrust;
      f.g.scale.set(w, len, w);
      if (motion && thrust > 0.2 && Math.random() < 0.4 + thrust * 0.5) {
        f.knee.localToWorld(tmpFoot.set(0, -0.36, 0.03));
        fx.sparks.emit(
          tmpFoot.x + (Math.random() - 0.5) * 0.05,
          tmpFoot.y - 0.05,
          tmpFoot.z + (Math.random() - 0.5) * 0.05,
          (Math.random() - 0.5) * 0.5,
          -1.6 - Math.random() * 1.6 * thrust,
          (Math.random() - 0.5) * 0.5,
          0.28 + Math.random() * 0.2,
          0.07 + 0.05 * thrust,
          1,
          0.62 + Math.random() * 0.25,
          0.3,
          0.9,
          0,
          -0.1,
        );
      }
    }
    r.palm.visible = pose.palm > 0.02;
    if (r.palm.visible) {
      r.palm.scale.setScalar(0.026 + 0.034 * pose.palm);
      r.palm.material.opacity = Math.min(1, 0.35 + pose.palm);
    }
    // Teleport: a beam and a scan ring build the body from the feet up (beam-out reverses it).
    const spawning = waiting || action?.name === "spawn";
    if (spawning) {
      const u = waiting ? 0 : action.u;
      const build = clamp((u - 0.06) / 0.5, 0, 1);
      const h = build * 1.95;
      r.clip.constant = waiting ? -1e4 : r.root.position.y + h;
      // Up close (street level, 360° view) the glow would swamp the screen: tone it down.
      const near = nearFade(r);
      r.scan.visible = !waiting && build > 0 && build < 1;
      r.scan.position.y = h;
      r.scanMat.opacity = 0.9 * (0.35 + 0.65 * near);
      r.beam.visible = !waiting && u < 0.85;
      r.beamMat.opacity = 0.32 * near * Math.sin(Math.PI * clamp(u / 0.85, 0, 1));
      if (motion && r.scan.visible && Math.random() < 0.8) {
        const a = Math.random() * TAU;
        const p = r.root.position;
        tmpCol.setHex(r.accent);
        fx.sparks.emit(
          p.x + Math.cos(a) * 0.33,
          p.y + h,
          p.z + Math.sin(a) * 0.33,
          Math.cos(a) * 0.3,
          0.2,
          Math.sin(a) * 0.3,
          0.45,
          0.07,
          tmpCol.r * 1.6,
          tmpCol.g * 1.6,
          tmpCol.b * 1.6,
          1,
          0,
          -0.05,
        );
      }
    } else if (r.clip.constant < 1e3) {
      r.clip.constant = 1e4;
      r.scan.visible = false;
      r.beam.visible = false;
    }
    if (!action || !motion) return;
    const p = r.root.position;
    if (action.name === "celebrate" && !r.action.fx.burst && action.u > 0.08) {
      r.action.fx.burst = true;
      tmpCol.setHex(r.accent);
      const colors = [
        [tmpCol.r * 1.8, tmpCol.g * 1.8, tmpCol.b * 1.8],
        [1.6, 1.25, 0.35],
        [1.4, 1.4, 1.5],
      ];
      for (let i = 0; i < 42; i += 1) {
        const a = Math.random() * TAU;
        const sp = 0.6 + Math.random() * 1.4;
        const c = colors[i % 3];
        fx.sparks.emit(
          p.x,
          p.y + 1.75,
          p.z,
          Math.cos(a) * sp,
          2.4 + Math.random() * 1.8,
          Math.sin(a) * sp,
          1.3 + Math.random() * 0.5,
          0.08,
          c[0],
          c[1],
          c[2],
          1,
          4.2,
          0,
        );
      }
    }
    if (action.name === "powerup" && !r.action.fx.burst && action.u > 0.46) {
      r.action.fx.burst = true;
      tmpCol.setHex(r.accent);
      for (let i = 0; i < 32; i += 1) {
        const a = (i / 32) * TAU;
        fx.sparks.emit(
          p.x,
          p.y + 0.95,
          p.z,
          Math.cos(a) * 2.6,
          0.15,
          Math.sin(a) * 2.6,
          0.5,
          0.09,
          tmpCol.r * 2,
          tmpCol.g * 2,
          tmpCol.b * 2,
          1,
          0,
          -0.1,
        );
      }
    }
    if (action.name === "scan" && Math.random() < 0.5) {
      r.j.head.localToWorld(tmpFoot.copy(r.eyeAt));
      fx.sparks.emit(
        tmpFoot.x,
        tmpFoot.y,
        tmpFoot.z,
        (Math.random() - 0.5) * 0.2,
        (Math.random() - 0.5) * 0.2,
        (Math.random() - 0.5) * 0.2,
        0.25,
        0.05,
        1.8,
        0.3,
        0.2,
        1,
        0,
        0,
      );
    }
  }

  /** 0.15 right next to the camera, rising to 1 from about 8 units away. */
  function nearFade(r) {
    return clamp((camera.position.distanceTo(r.root.position) - 1.5) / 6.5, 0.15, 1);
  }

  /** A removed unit beams out: the scan erases it from the head down, then it is disposed. */
  function beamOut(r, t) {
    const u = state.reduced ? 1 : clamp((t - r.leaving) / 0.9, 0, 1);
    const h = (1 - u) * 1.95;
    r.clip.constant = r.root.position.y + h;
    const near = nearFade(r);
    r.scan.visible = u < 1;
    r.scan.position.y = h;
    r.scanMat.opacity = 0.9 * (0.35 + 0.65 * near);
    r.beam.visible = true;
    r.beamMat.opacity = 0.34 * near * Math.sin(Math.PI * u);
    if (Math.random() < 0.8) {
      const a = Math.random() * TAU;
      const p = r.root.position;
      tmpCol.setHex(r.accent);
      fx.sparks.emit(
        p.x + Math.cos(a) * 0.3,
        p.y + h,
        p.z + Math.sin(a) * 0.3,
        0,
        1.4,
        0,
        0.6,
        0.07,
        tmpCol.r * 1.6,
        tmpCol.g * 1.6,
        tmpCol.b * 1.6,
        1,
        0,
        -0.05,
      );
    }
    if (u >= 1) {
      state.leaving.delete(r);
      robotGroup.remove(r.root);
      disposeTree(r.root);
    }
  }

  // ------------------------------------------------------------------ buildings per frame
  function animateBuildings(villages, t, dt) {
    if (!state.world) return;
    const night = state.night;
    for (const v of villages) {
      for (const b of v.buildings ?? []) {
        const inst = state.world.buildings.get(b._hitKey ?? b.id);
        if (!inst) continue;
        const s = { active: Boolean(b.active), night, fx, gates: b.gates, motion: !state.reduced };
        inst.anim(t, dt, s);
        if (inst.windowMesh) inst.windowMesh.material = b.active ? M.windowActive : M.window;
        const focused = b.focused || state.hover?.key === inst.key || state.pinned === inst.key;
        const target = focused ? 0.85 : b.active ? 0.22 : 0;
        inst.ringMat.opacity += (target - inst.ringMat.opacity) * Math.min(1, dt * 8);
        if (focused) inst.ringMat.opacity *= 0.85 + 0.15 * Math.sin(t * 5);
        inst.ringMat.color.setHex(focused ? 0x6fb6ff : 0x2fe07c).multiplyScalar(2);
        inst.ring.visible = inst.ringMat.opacity > 0.01;
      }
    }
    for (const lm of state.world.landmarks) {
      const v = villages.find((x) => x.id === lm.villageId);
      const busy = (v?.villagers ?? []).some((bot) => bot.status === "working");
      lm.anim(t, dt, { active: busy, night, fx, motion: !state.reduced });
    }
    if (state.world.rising.length > 0) animateGrowth(performance.now());
    if (!state.reduced) {
      for (const isl of state.world.islands) {
        for (const p of isl.mist) {
          if (Math.random() < 0.5)
            fx.water.emit(
              p.x + (Math.random() - 0.5) * 0.5,
              p.y + 0.15,
              p.z + (Math.random() - 0.5) * 1.6,
              (Math.random() - 0.5) * 0.4,
              0.5 + Math.random() * 0.4,
              (Math.random() - 0.5) * 0.4,
              1.4,
              0.4,
              0.92,
              0.96,
              1,
              0.22,
              0.1,
              0.9,
            );
        }
      }
    }
  }

  // ------------------------------------------------------------------ day / night
  const cDay = {
    hemiSky: new THREE.Color(0xdfeeff),
    hemiGround: new THREE.Color(0x4d5a36),
    sun: new THREE.Color(0xfff1dc),
    sea: new THREE.Color(0x1d6584),
    fog: new THREE.Color(SKY.day.horizon),
  };
  const cNight = {
    hemiSky: new THREE.Color(0x5168a8),
    hemiGround: new THREE.Color(0x1a2130),
    sun: new THREE.Color(0xa9bcff),
    sea: new THREE.Color(0x08192b),
    fog: new THREE.Color(SKY.night.horizon),
  };
  const sunDir = new THREE.Vector3();
  function applyLighting() {
    const n = state.night;
    const b = state.placement.bounds;
    const rad = b.radius;
    const day = new THREE.Vector3(-0.55, 0.75, 0.45).normalize();
    const moon = new THREE.Vector3(0.5, 0.62, -0.55).normalize();
    sunDir.copy(day).lerp(moon, n).normalize();
    sun.position.set(
      b.cx + sunDir.x * (rad * 2 + 40),
      sunDir.y * (rad * 2 + 40),
      b.cz + sunDir.z * (rad * 2 + 40),
    );
    sun.target.position.set(b.cx, 0, b.cz);
    sun.color.lerpColors(cDay.sun, cNight.sun, n);
    // Moonlight bright enough to read the islands; lamps and windows supply the warm accents.
    sun.intensity = 3.1 * (1 - n) + 1.05 * n;
    hemi.color.lerpColors(cDay.hemiSky, cNight.hemiSky, n);
    hemi.groundColor.lerpColors(cDay.hemiGround, cNight.hemiGround, n);
    hemi.intensity = 1.05 * (1 - n) + 0.72 * n;
    applySky(skyMat, n, sunDir);
    scene.fog.color.lerpColors(cDay.fog, cNight.fog, n);
    seaMat.color.lerpColors(cDay.sea, cNight.sea, n);
    starMat.opacity = Math.max(0, n * 1.1 - 0.1);
    scene.environment = n > 0.5 ? envNight : envDay;
    scene.environmentIntensity = 0.95 * (1 - n) + 0.6 * n;
    renderer.toneMappingExposure = 1.0 + 0.15 * n;
    M.window.emissiveIntensity = 0.15 + 1.9 * n;
    M.windowActive.emissiveIntensity = 0.9 + 2.3 * n;
    M.lamp.emissiveIntensity = 0.08 + 3 * n;
    // At street level lamps and beams are close and large, so the glow is gentler there.
    const close = state.mode === "pano" ? 0.6 : 1;
    bloom.strength = (0.3 + 0.38 * n) * close;
    bloom.threshold = 0.9 - 0.2 * n;
    fallMat.emissiveIntensity = 0.2 - 0.12 * n;
  }

  // ------------------------------------------------------------------ camera
  function currentSpherical() {
    return new THREE.Spherical().setFromVector3(
      new THREE.Vector3().subVectors(camera.position, controls.target),
    );
  }

  function flyTo(target, spherical, dur = 1100, botKey = null) {
    const t1 = new THREE.Vector3(
      ...(Array.isArray(target) ? target : [target.x, target.y, target.z]),
    );
    if (state.reduced || dur <= 0) {
      controls.target.copy(t1);
      camera.position.copy(t1).add(new THREE.Vector3().setFromSpherical(spherical));
      controls.update();
      state.flight = null;
      return;
    }
    state.flight = {
      t0: controls.target.clone(),
      t1,
      botKey,
      s0: currentSpherical(),
      s1: spherical,
      start: performance.now(),
      dur,
    };
  }

  function stepFlight(now) {
    const f = state.flight;
    if (!f) return;
    if (f.botKey) {
      const live = botWorld(f.botKey);
      if (live) f.t1.copy(live);
    }
    const k = easeInOut(clamp((now - f.start) / f.dur, 0, 1));
    controls.target.lerpVectors(f.t0, f.t1, k);
    const s = new THREE.Spherical(
      f.s0.radius + (f.s1.radius - f.s0.radius) * k,
      f.s0.phi + (f.s1.phi - f.s0.phi) * k,
      lerpAngle(f.s0.theta, f.s1.theta, k),
    );
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
    if (k >= 1) state.flight = null;
  }

  function presetSpherical(p) {
    const [tx, ty, tz] = p.target;
    const [px, py, pz] = p.position;
    return new THREE.Spherical().setFromVector3(new THREE.Vector3(px - tx, py - ty, pz - tz));
  }

  function applyModeLimits() {
    const mode = state.mode;
    controls.autoRotate = mode === "cinematic" && !state.reduced;
    controls.autoRotateSpeed = 0.55;
    controls.minPolarAngle = mode === "top" ? 0 : mode === "street" ? 0.9 : 0.05;
    controls.maxPolarAngle = mode === "top" ? 0.0001 : 1.45;
    controls.mouseButtons.LEFT = mode === "top" ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    controls.touches.ONE = mode === "top" ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  }

  function botWorld(key) {
    const r = state.robots.get(key);
    return r ? r.root.position.clone().add(new THREE.Vector3(0, 0.85, 0)) : null;
  }

  function pickFollowTarget() {
    if (state.selectedBot && state.robots.has(state.selectedBot)) return state.selectedBot;
    for (const [key, r] of state.robots) if (r.bot?.status === "working") return key;
    return state.robots.keys().next().value ?? null;
  }

  function heroThetaForBot(key, fallback) {
    const r = state.robots.get(key);
    if (!r) return fallback;
    // Prefer a front three-quarter portrait angle so the robot's visor/face, chest core, and tool show clearly.
    if (Number.isFinite(r.yaw)) return r.yaw + 0.48;
    const vid = r.bot?._villageId ?? key.split(":")[0];
    const bKey = r.bot?.at ? `${vid}:${r.bot.at}` : null;
    const b =
      (bKey && state.world?.buildings.get(bKey)) ??
      [...(state.world?.buildings.values() ?? [])].find(
        (x) => x.villageId === vid && x.id === r.bot?.at,
      );
    if (b) return Math.atan2(b.origin.x - r.root.position.x, b.origin.z - r.root.position.z) + 0.48;
    return fallback;
  }

  /** First camera azimuth near `theta` with a clear line of sight (no tree/wall) to the robot. */
  const sightRay = new THREE.Raycaster();
  function clearThetaForBot(key, theta, radius, phi) {
    const target = botWorld(key);
    if (!target || !state.world) return theta;
    // A freshly built world has no world matrices until the first render.
    state.world.group.updateMatrixWorld(true);
    const from = new THREE.Vector3();
    const offsets = [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI];
    for (const off of offsets) {
      const s = new THREE.Spherical(radius, phi, theta + off);
      from.setFromSpherical(s).add(target);
      const dir = target.clone().sub(from);
      const dist = dir.length();
      sightRay.set(from, dir.normalize());
      sightRay.far = dist - 0.45;
      if (sightRay.intersectObject(state.world.group, true).length === 0) return theta + off;
    }
    return theta;
  }

  function setCameraMode(mode, { instant = false } = {}) {
    const next = CAMERA_MODES.includes(mode) ? mode : "orbit";
    if (next === "pano") return enterPano({ instant });
    if (state.mode === "pano") return leavePano(next, instant);
    state.mode = next;
    applyModeLimits();
    applyMode(instant);
    emitCamera(true);
  }

  /** Place the overview camera for `state.mode` (orbit, top, street, follow or cinematic). */
  function applyMode(instant) {
    const b = state.placement.bounds;
    const preset = cameraPreset(state.mode, b, { azimuth: state.azimuth, aspect: camera.aspect });
    state.fit = preset.fitDistance;
    if (state.mode === "follow") {
      const key = pickFollowTarget();
      state.selectedBot = key;
      const pos = key ? botWorld(key) : null;
      if (pos) {
        state.followPending = false;
        const s = presetSpherical(preset);
        // Three-quarter view: looks clearly over trees/walls at the robot's face, torso core, and tool.
        s.radius = FOLLOW_RADIUS;
        s.phi = 0.88;
        s.theta = clearThetaForBot(key, heroThetaForBot(key, s.theta), s.radius, s.phi);
        flyTo(pos, s, instant ? 0 : 1100, key);
      } else {
        state.followPending = true;
        flyTo(preset.target, presetSpherical(preset), 0);
      }
    } else if (state.mode === "street") {
      const target = controls.target.clone();
      if (target.length() > b.radius) target.set(b.cx, 0, b.cz);
      target.y = 1;
      const s = presetSpherical(preset);
      flyTo(target, s, instant ? 0 : 1200);
    } else {
      flyTo(preset.target, presetSpherical(preset), instant ? 0 : 1100);
      state.cinematicNext = performance.now() + 9000;
    }
  }

  function zoomBy(factor) {
    if (state.mode === "pano") {
      pano.fov = zoomFov(pano.fov, factor);
      pano.touched = true;
      emitCamera(true);
      return;
    }
    const s = currentSpherical();
    s.radius = clamp(s.radius / factor, controls.minDistance, controls.maxDistance);
    const botTarget =
      state.mode === "follow" && state.selectedBot ? botWorld(state.selectedBot) : null;
    flyTo(
      botTarget ?? controls.target.clone(),
      s,
      380,
      state.mode === "follow" ? state.selectedBot : null,
    );
  }

  function fit() {
    if (state.mode === "pano") return setCameraMode("orbit");
    if (state.mode === "follow" || state.mode === "cinematic" || state.mode === "street")
      state.mode = "orbit";
    setCameraMode(state.mode);
  }

  function rotate90() {
    if (state.mode === "pano") return panoTurn(-Math.PI / 2);
    state.azimuth = (state.azimuth + Math.PI / 2) % TAU;
    const s = currentSpherical();
    s.theta += Math.PI / 2;
    flyTo(controls.target.clone(), s, 900, state.mode === "follow" ? state.selectedBot : null);
  }

  function focusVillage(id) {
    if (id === "all" || !state.world) return setCameraMode("orbit");
    const isl = state.world.islands.find((i) => i.id === id);
    if (!isl) return;
    if (state.mode === "pano") {
      const node = nearestNode(state.world.panoGraph, { x: isl.isl.cx, z: isl.isl.cz + 3 }, 6);
      if (node) panoGoTo(node, { face: new THREE.Vector3(isl.isl.cx, 1.2, isl.isl.cz) });
      return;
    }
    if (state.mode !== "top") state.mode = "orbit";
    applyModeLimits();
    const p = cameraPreset(
      state.mode,
      { cx: isl.isl.cx, cz: isl.isl.cz, radius: isl.isl.size * 0.72 },
      { azimuth: state.azimuth, aspect: camera.aspect },
    );
    flyTo(p.target, presetSpherical(p));
  }

  function focusBuilding(key) {
    const inst = state.world?.buildings.get(key);
    if (!inst) return;
    if (state.mode === "pano") {
      const face = new THREE.Vector3(inst.origin.x, Math.min(3, inst.top * 0.45), inst.origin.z);
      if (Math.hypot(inst.origin.x - pano.pos.x, inst.origin.z - pano.pos.z) > 16)
        panoFrom("building", key);
      else panoLookAt(face);
      return;
    }
    const s = currentSpherical();
    s.radius = clamp(Math.max(9, inst.top * 2.4), controls.minDistance, controls.maxDistance);
    if (state.mode === "follow" || state.mode === "cinematic") {
      state.mode = "orbit";
      applyModeLimits();
    }
    flyTo(new THREE.Vector3(inst.origin.x, Math.min(1.5, inst.top / 3), inst.origin.z), s, 900);
    emitCamera(true);
  }

  function focusBot(key) {
    state.selectedBot = key;
    if (state.mode === "pano") {
      const r = state.robots.get(key);
      if (r) panoLookAt(new THREE.Vector3(r.root.position.x, r.baseY + 1.1, r.root.position.z));
      emitCamera(true);
      return;
    }
    state.mode = "follow";
    applyModeLimits();
    const pos = botWorld(key);
    if (pos) {
      const s = currentSpherical();
      s.radius = FOLLOW_RADIUS;
      s.phi = 0.85;
      s.theta = clearThetaForBot(key, heroThetaForBot(key, s.theta), s.radius, s.phi);
      flyTo(pos, s, 900, key);
    }
    emitCamera(true);
  }

  function updateFollow(dt) {
    if (state.mode !== "follow" || state.flight) return;
    const key = pickFollowTarget();
    state.selectedBot = key;
    const pos = key ? botWorld(key) : null;
    if (!pos) return;
    const k = state.reduced ? 1 : 1 - Math.exp(-dt * 10);
    const delta = pos.clone().sub(controls.target).multiplyScalar(k);
    controls.target.add(delta);
    camera.position.add(delta);
    keepFollowInSight(key, pos);
  }

  /**
   * The followed robot walks and hops, so trees and buildings drift between it and the camera.
   * A few times a second, check the sight line; when it stays blocked, swing round to a clear
   * side, or rise to look down over the obstacle. Never while the user is steering.
   */
  function keepFollowInSight(key, target) {
    const now = performance.now();
    if (now < state.followCheckAt || state.dragging || now < state.camHoldUntil) return;
    state.followCheckAt = now + 400;
    const canopy = { treePad: 0.5, treeRise: 0.6 };
    if (clearView(camera.position, target, canopy)) {
      state.followBlocked = 0;
      return;
    }
    // Two blocked checks in a row, so a branch brushing past does not swing the camera.
    state.followBlocked += 1;
    if (state.followBlocked < 2) return;
    state.followBlocked = 0;
    const s = currentSpherical();
    const from = new THREE.Vector3();
    let theta = null;
    for (const off of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) {
      from.setFromSpherical(new THREE.Spherical(s.radius, s.phi, s.theta + off)).add(target);
      if (clearView(from, target, canopy)) {
        theta = s.theta + off;
        break;
      }
    }
    if (theta === null) s.phi = Math.max(controls.minPolarAngle + 0.05, s.phi - 0.3);
    else s.theta = theta;
    flyTo(target, s, 800, key);
  }

  function updateCinematic(now) {
    if (state.mode !== "cinematic" || state.reduced || now < state.cinematicNext) return;
    state.cinematicNext = now + 10000;
    const working = [...state.robots.values()].filter((r) => r.bot?.status === "working");
    const stops = [
      "world",
      ...working.map((r) => r.key),
      ...(state.world?.islands.length > 1 ? state.world.islands.map((i) => `island:${i.id}`) : []),
    ];
    state.cinematicIndex = (state.cinematicIndex + 1) % stops.length;
    const stop = stops[state.cinematicIndex];
    const s = currentSpherical();
    if (stop === "world") {
      const p = cameraPreset("cinematic", state.placement.bounds, {
        azimuth: s.theta,
        aspect: camera.aspect,
      });
      flyTo(p.target, presetSpherical(p), 2600);
    } else if (stop.startsWith("island:")) {
      const isl = state.world.islands.find((i) => `island:${i.id}` === stop);
      s.radius = isl.isl.size * 1.3;
      s.phi = 0.95;
      flyTo(new THREE.Vector3(isl.isl.cx, 0, isl.isl.cz), s, 2600);
    } else {
      const pos = botWorld(stop);
      if (!pos) return;
      s.radius = 5 + Math.random() * 2.5;
      s.phi = 1.05 + Math.random() * 0.25;
      flyTo(pos, s, 2600, stop);
    }
  }

  function emitCamera(force = false) {
    const street = state.mode === "pano";
    const base = state.mode === "follow" ? FOLLOW_RADIUS : state.fit;
    const zoom = street
      ? panoZoomPercent(pano.fov)
      : zoomPercent(base, camera.position.distanceTo(controls.target));
    const az = street
      ? compassHeading(pano.yaw).deg
      : Math.round(((((currentSpherical().theta * 180) / Math.PI) % 360) + 360) % 360);
    const sig = `${zoom}|${az}|${state.mode}`;
    if (!force && sig === state.lastCameraInfo) return;
    state.lastCameraInfo = sig;
    opts.onCamera?.({ zoom, azimuth: az, mode: state.mode });
  }

  controls.addEventListener("start", () => {
    state.dragging = true;
    state.flight = null;
    if (state.mode === "cinematic") {
      state.mode = "orbit";
      applyModeLimits();
      emitCamera(true);
    }
  });

  controls.addEventListener("end", () => {
    state.dragging = false;
    state.camHoldUntil = performance.now() + 2500;
  });

  // ------------------------------------------------------------------ picking
  const raycaster = new THREE.Raycaster();
  raycaster.layers.set(HIT_LAYER);
  const ndc = new THREE.Vector2();
  function pickAt(clientX, clientY) {
    const rect = canvasEl.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const targets = [];
    for (const r of state.robots.values()) targets.push(r.hit);
    if (state.world) for (const b of state.world.buildings.values()) targets.push(b.hit);
    const hits = raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    const bot = hits.find((h) => h.object.userData.pick?.kind === "bot");
    if (bot && bot.distance - hits[0].distance < 2.5)
      return { ...bot.object.userData.pick, point: bot.point };
    return { ...hits[0].object.userData.pick, point: hits[0].point };
  }

  let down = null;
  canvasEl.addEventListener("pointerdown", (e) => {
    down = state.mode === "pano" ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  canvasEl.addEventListener("pointerup", (e) => {
    if (!down || state.mode === "pano") return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 450;
    down = null;
    if (moved > 5 || !quick || e.button !== 0) return;
    const hit = pickAt(e.clientX, e.clientY);
    opts.onSelect?.(hit ? { kind: hit.kind, key: hit.key } : null);
  });
  canvasEl.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    state.pointer = { x: e.clientX, y: e.clientY };
    state.hoverDirty = true;
  });
  canvasEl.addEventListener("pointerleave", () => {
    state.pointer = null;
    if (state.hover) {
      state.hover = null;
      opts.onHover?.(null);
    }
  });
  canvasEl.addEventListener("dblclick", (e) => {
    if (state.mode === "pano" || state.tween) return;
    const hit = pickAt(e.clientX, e.clientY);
    const s = currentSpherical();
    s.radius = clamp(s.radius * 0.5, controls.minDistance, controls.maxDistance);
    if (hit?.point)
      flyTo(new THREE.Vector3(hit.point.x, Math.min(hit.point.y, 1.2), hit.point.z), s, 700);
    else zoomBy(1.6);
  });

  function updateHover() {
    if (!state.hoverDirty || !state.pointer) return;
    state.hoverDirty = false;
    if (state.mode === "pano") return updatePanoHover();
    const hit = pickAt(state.pointer.x, state.pointer.y);
    const sig = hit ? `${hit.kind}:${hit.key}` : "";
    const prev = state.hover ? `${state.hover.kind}:${state.hover.key}` : "";
    canvasEl.style.cursor = hit ? "pointer" : "";
    if (sig === prev) return;
    state.hover = hit ? { kind: hit.kind, key: hit.key } : null;
    opts.onHover?.(state.hover);
  }

  // ------------------------------------------------------------------ 360° street view
  // Street View style: stand at eye level, drag to look around (the scene follows the pointer),
  // scroll or pinch to zoom the field of view, click the ground or a chevron to walk there along
  // the streets, and swoop down from / back up to the overview camera. OrbitControls sleeps here.
  const ORBIT_FOV = 42;
  const PANO_PITCH0 = -0.12; // a slight downward tilt keeps the street chevrons in view
  const CHEV_DIST = 3; // chevrons sit this far ahead on the ground, like Street View arrows
  const pano = {
    pos: new THREE.Vector3(),
    yaw: 0,
    pitch: PANO_PITCH0,
    fov: PANO_FOV.initial,
    vyaw: 0,
    vpitch: 0,
    glide: null,
    lookTo: null,
    drag: null,
    pointers: new Map(),
    pinch: null,
    spin: true,
    touched: false,
    node: null,
    chevFade: 0,
    hoverChev: -1,
    hudSig: "",
    hudAt: 0,
    flash: 0,
  };
  const panoEuler = new THREE.Euler(0, 0, 0, "YXZ");
  function panoQuat(yaw, pitch, out = new THREE.Quaternion()) {
    panoEuler.set(pitch, yaw, 0, "YXZ");
    return out.setFromEuler(panoEuler);
  }
  function panoEye(out = new THREE.Vector3()) {
    return out.set(pano.pos.x, pano.pos.y + PANO_EYE, pano.pos.z);
  }
  function setFov(fov) {
    if (Math.abs(camera.fov - fov) < 1e-4) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
    particleScale();
  }

  // Ground cursor ring (where a click walks to) and Street View chevrons on the cobblestones.
  const panoProps = new THREE.Group();
  panoProps.visible = false;
  scene.add(panoProps);
  // Overlays like Street View's arrows: never hidden under plazas, paving or bridge decks.
  const uiMat = (color, opacity) =>
    owned(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        depthTest: false,
        fog: false,
        toneMapped: false,
      }),
    );
  const cursor = new THREE.Group();
  const cursorRingMat = uiMat(0xffffff, 0.9);
  const cursorDiscMat = uiMat(0xffffff, 0.16);
  const cursorRing = new THREE.Mesh(G.ring(0.3, 0.37, 48), cursorRingMat);
  const discGeo = new THREE.CircleGeometry(0.3, 36);
  discGeo.userData.owned = true;
  const cursorDisc = new THREE.Mesh(discGeo, cursorDiscMat);
  for (const m of [cursorRing, cursorDisc]) {
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 20;
    cursor.add(m);
  }
  cursor.visible = false;
  panoProps.add(cursor);
  const chevShape = new THREE.Shape();
  chevShape.moveTo(0, 0.42);
  chevShape.lineTo(0.44, 0.0);
  chevShape.lineTo(0.44, -0.22);
  chevShape.lineTo(0, 0.18);
  chevShape.lineTo(-0.44, -0.22);
  chevShape.lineTo(-0.44, 0.0);
  chevShape.lineTo(0, 0.42);
  const chevGeo = new THREE.ShapeGeometry(chevShape);
  chevGeo.rotateX(-Math.PI / 2);
  chevGeo.userData.owned = true;
  const chevHitGeo = new THREE.CircleGeometry(0.62, 18);
  chevHitGeo.rotateX(-Math.PI / 2);
  chevHitGeo.userData.owned = true;
  const chevHitMat = owned(new THREE.MeshBasicMaterial({ visible: false }));
  const chevrons = [];
  for (let i = 0; i < 8; i += 1) {
    const group = new THREE.Group();
    const shadowMat = uiMat(0x000000, 0.34);
    const arrowMat = uiMat(0xffffff, 0.92);
    const shadow = new THREE.Mesh(chevGeo, shadowMat);
    shadow.scale.setScalar(1.22);
    shadow.position.y = 0.005;
    shadow.renderOrder = 20;
    const arrow = new THREE.Mesh(chevGeo, arrowMat);
    arrow.position.y = 0.02;
    arrow.renderOrder = 21;
    const hit = new THREE.Mesh(chevHitGeo, chevHitMat);
    hit.userData.chevron = i;
    group.add(shadow, arrow, hit);
    group.visible = false;
    panoProps.add(group);
    chevrons.push({ group, arrowMat, shadowMat, hit, dir: null });
  }

  /** Where to stand when entering the 360° view: the street nearest what the camera looks at. */
  function panoSpot(at = null) {
    const w = state.world;
    if (!w?.pano) return null;
    if (at) {
      const p = walkablePoint(at, w.pano);
      if (p) return p;
    }
    const t = controls.target;
    let best = w.islands[0];
    let bestD = Infinity;
    for (const wi of w.islands) {
      const inside = onIsland(wi.isl, t.x, t.z);
      const d = inside ? -1 : Math.hypot(t.x - wi.isl.cx, t.z - wi.isl.cz);
      if (d < bestD) {
        best = wi;
        bestD = d;
      }
    }
    if (bestD < 0 && Math.hypot(t.x - best.isl.cx, t.z - best.isl.cz) > 2.5) {
      const node = nearestNode(w.panoGraph, t, 3);
      return walkablePoint(node ?? { x: t.x, z: t.z }, w.pano);
    }
    // Default: a street 3-6 units from the town square whose chevron leads straight at it, so
    // the first view looks along the street at the fountain with the way forward in sight.
    const cx = best.isl.cx;
    const cz = best.isl.cz;
    let pick = null;
    let score = -Infinity;
    for (const n of w.panoGraph.values()) {
      if (n.island !== best.id) continue;
      const d = Math.hypot(n.x - cx, n.z - cz);
      if (d < 3 || d > 6.5) continue;
      const ahead = streetChevrons(w.panoGraph, n).some(
        (c) => (c.dx * (cx - n.x) + c.dz * (cz - n.z)) / d > 0.92,
      );
      const s = (ahead ? 10 : 0) + (n.street ? 3 : 0) - Math.abs(d - 4.4) - (n.z > cz ? 1.5 : 0);
      if (s > score) {
        pick = n;
        score = s;
      }
    }
    return walkablePoint(pick ?? { x: cx, z: cz - 4 }, w.pano);
  }

  /** A good spot to look at a robot from: in front of it with nothing in the way. */
  /** True when no building, prop or tree stands between an eye point and a target point. */
  /**
   * Nothing solid between two points? Trees by their footprint and height (pad and rise widen
   * them toward the canopy), buildings by a raycast against the ones near the line.
   */
  function clearView(from, to, { treePad = 0.02, treeRise = 0 } = {}) {
    const w = state.world;
    const len = from.distanceTo(to);
    if (!w || len < 1e-3) return true;
    const trees = w.panoObstacles.filter((o) => o.shape === "tree");
    if (!sightClear(from, to, trees, treePad, treeRise)) return false;
    const mx = (from.x + to.x) / 2;
    const mz = (from.z + to.z) / 2;
    const near = [];
    for (const b of w.buildings.values()) {
      if (Math.hypot(b.origin.x - mx, b.origin.z - mz) < len / 2 + (b.radius ?? 2) + 1)
        near.push(b.group);
    }
    if (near.length === 0) return true;
    viewRay.set(from, tmpView.subVectors(to, from).divideScalar(len));
    viewRay.far = Math.max(0.01, len - 0.4);
    return viewRay.intersectObjects(near, true).length === 0;
  }
  const viewRay = new THREE.Raycaster();
  const tmpView = new THREE.Vector3();

  /** A street-level spot a few steps in front of a robot with a clear view of it. */
  function spotFacingBot(r) {
    const w = state.world;
    const rp = r.root.position;
    const chest = new THREE.Vector3(rp.x, (r.baseY ?? 0) + 1.1, rp.z);
    const eye = new THREE.Vector3();
    let fallback = null;
    for (const dist of [2.7, 3.5, 2.1]) {
      for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) {
        const a = r.yaw + off;
        const want = { x: rp.x + Math.sin(a) * dist, z: rp.z + Math.cos(a) * dist };
        const p = walkablePoint(want, w.pano);
        if (!p || Math.hypot(p.x - want.x, p.z - want.z) > 0.45) continue;
        fallback ??= p;
        if (clearView(eye.set(p.x, PANO_EYE, p.z), chest)) return p;
      }
    }
    return (
      fallback ??
      walkablePoint({ x: rp.x + Math.sin(r.yaw) * 2.6, z: rp.z + Math.cos(r.yaw) * 2.6 }, w.pano)
    );
  }

  /** Chest height of a robot right now (robots move while the viewer walks over). */
  function botChest(key) {
    const r = state.robots.get(key);
    return r
      ? new THREE.Vector3(r.root.position.x, (r.baseY ?? 0) + 1.15, r.root.position.z)
      : null;
  }

  /** After arriving, look at the robot where it is now (or the fixed point we aimed for). */
  function reaim(faceBot, face) {
    const p = (faceBot && botChest(faceBot)) || face;
    if (p && state.mode === "pano") panoLookAt(p, 500);
  }

  function enterPano({ at = null, face = null, faceBot = null, instant = false } = {}) {
    const was = state.mode;
    state.mode = "pano";
    const p = panoSpot(at);
    if (!p) {
      // No world yet: the first frame places the viewer.
      emitCamera(true);
      return;
    }
    state.flight = null;
    controls.enabled = false;
    controls.autoRotate = false;
    pano.glide = null;
    pano.lookTo = null;
    pano.drag = null;
    pano.pinch = null;
    pano.pointers.clear();
    pano.vyaw = 0;
    pano.vpitch = 0;
    pano.pos.set(p.x, p.y, p.z);
    const eye = panoEye();
    let look = face;
    if (!look) {
      const isl = state.world.islands.find((wi) => wi.id === p.island) ?? state.world.islands[0];
      const toCentre = Math.hypot(isl.isl.cx - p.x, isl.isl.cz - p.z);
      look = toCentre > 1.5 ? new THREE.Vector3(isl.isl.cx, PANO_EYE * 0.9, isl.isl.cz) : null;
    }
    const yp = look ? yawPitchTo(eye, look) : { yaw: compassYawOfCamera(), pitch: 0 };
    pano.yaw = normalizeYaw(yp.yaw);
    pano.pitch = clampPitch(face ? clamp(yp.pitch, -0.5, 0.3) : PANO_PITCH0);
    pano.fov = PANO_FOV.initial;
    pano.touched = Boolean(face);
    pano.spin = !state.reduced;
    pano.chevFade = 0;
    camera.rotation.order = "YXZ";
    panoProps.visible = true;
    const to = { pos: eye, quat: panoQuat(pano.yaw, pano.pitch), fov: pano.fov };
    if (instant || state.reduced || was === "pano") {
      state.tween = null;
      camera.position.copy(to.pos);
      camera.quaternion.copy(to.quat);
      setFov(to.fov);
    } else {
      startTween(to, 1500, "drop", faceBot ? () => reaim(faceBot, null) : null);
    }
    emitCamera(true);
    emitPano(true);
  }

  function compassYawOfCamera() {
    const d = new THREE.Vector3();
    camera.getWorldDirection(d);
    return Math.atan2(-d.x, -d.z);
  }

  function leavePano(next, instant) {
    const from = { pos: camera.position.clone(), quat: camera.quaternion.clone(), fov: camera.fov };
    pano.glide = null;
    pano.lookTo = null;
    pano.drag = null;
    pano.pinch = null;
    pano.pointers.clear();
    panoProps.visible = false;
    cursor.visible = false;
    camera.rotation.order = "XYZ";
    controls.enabled = true;
    setFov(ORBIT_FOV);
    state.mode = next;
    applyModeLimits();
    applyMode(true);
    emitPano(true);
    if (!instant && !state.reduced) {
      const to = { pos: camera.position.clone(), quat: camera.quaternion.clone(), fov: ORBIT_FOV };
      camera.position.copy(from.pos);
      camera.quaternion.copy(from.quat);
      setFov(from.fov);
      startTween(to, 1300, "rise", () => controls.update());
    }
    emitCamera(true);
  }

  // Overview <-> street level camera tween (bezier path, slerped orientation, eased FOV).
  function startTween(to, dur, arc, onDone = null) {
    const p0 = camera.position.clone();
    const p1 = to.pos.clone();
    let c;
    if (arc === "drop") {
      c = new THREE.Vector3(p1.x, p1.y + Math.max(5, (p0.y - p1.y) * 0.55), p1.z);
    } else if (arc === "rise") {
      c = new THREE.Vector3(p0.x, p0.y + Math.max(5, (p1.y - p0.y) * 0.55), p0.z);
    } else {
      c = p0.clone().lerp(p1, 0.5);
      c.y = Math.max(p0.y, p1.y) + clamp(p0.distanceTo(p1) * 0.28, 3, 14);
    }
    state.tween = {
      p0,
      p1,
      c,
      q0: camera.quaternion.clone(),
      q1: to.quat.clone(),
      f0: camera.fov,
      f1: to.fov,
      arc,
      start: performance.now(),
      dur,
      onDone,
    };
  }

  function stepTween(now) {
    const tw = state.tween;
    const k = clamp((now - tw.start) / tw.dur, 0, 1);
    const e = easeInOut(k);
    bezier(tw.p0, tw.c, tw.p1, e, camera.position);
    const ko =
      tw.arc === "drop"
        ? easeInOut(clamp((k - 0.15) / 0.85, 0, 1))
        : tw.arc === "rise"
          ? easeInOut(clamp(k / 0.85, 0, 1))
          : e;
    camera.quaternion.slerpQuaternions(tw.q0, tw.q1, ko);
    setFov(tw.f0 + (tw.f1 - tw.f0) * e);
    if (k >= 1) {
      state.tween = null;
      tw.onDone?.();
    }
  }

  /** Walk (or, far away, jump over the roofs) to a ground point. Returns false if unreachable. */
  function panoGoTo(target, { face = null, faceBot = null } = {}) {
    const w = state.world;
    if (!w?.pano || state.mode !== "pano") return false;
    const goal = walkablePoint(target, w.pano);
    if (!goal) return false;
    const from = { x: pano.pos.x, y: pano.pos.y, z: pano.pos.z };
    const dist = Math.hypot(goal.x - from.x, goal.z - from.z);
    pano.touched = true;
    pano.lookTo = null;
    if (dist < 0.3) {
      if (face) panoLookAt(face);
      return false;
    }
    if (state.reduced) {
      pano.pos.set(goal.x, goal.y, goal.z);
      if (face) panoLookAt(face);
      return true;
    }
    const route = routePath(w.panoGraph, from, goal, w.panoObstacles, w.pano);
    const far = dist > 26 || (route.length === 2 && !segmentOnGround(route[0], route[1], w.pano));
    if (far) {
      // Another village or across the map: a quick hop over the roofs keeps you oriented.
      pano.glide = null;
      pano.pos.set(goal.x, goal.y, goal.z);
      const eye = panoEye();
      if (face) {
        const yp = yawPitchTo(eye, face);
        pano.yaw = normalizeYaw(yp.yaw);
        pano.pitch = clampPitch(clamp(yp.pitch, -0.5, 0.3));
      }
      startTween(
        { pos: eye, quat: panoQuat(pano.yaw, pano.pitch), fov: camera.fov },
        1300,
        "hop",
        faceBot ? () => reaim(faceBot, null) : null,
      );
      return true;
    }
    const pts = route.map((q, i, all) => ({
      x: q.x,
      z: q.z,
      y: i === 0 ? from.y : i === all.length - 1 ? goal.y : (walkablePoint(q, w.pano)?.y ?? 0),
    }));
    const len = pathLength(pts);
    pano.glide = {
      pts,
      start: performance.now(),
      dur: clamp(380 + len * 115, 420, 2600),
      face,
      faceBot,
    };
    pano.chevFade = 0;
    return true;
  }

  function panoLookAt(point, dur = 700) {
    const yp = yawPitchTo(panoEye(), point);
    lookTween(yp.yaw, clamp(yp.pitch, -0.6, 0.5), dur);
  }

  function lookTween(yaw, pitch, dur = 420) {
    pano.touched = true;
    pano.vyaw = 0;
    pano.vpitch = 0;
    if (state.reduced) {
      pano.yaw = normalizeYaw(yaw);
      pano.pitch = clampPitch(pitch);
      pano.lookTo = null;
      return;
    }
    pano.lookTo = {
      y0: pano.yaw,
      p0: pano.pitch,
      y1: normalizeYaw(yaw),
      p1: clampPitch(pitch),
      start: performance.now(),
      dur,
    };
  }

  function panoTurn(delta) {
    if (state.mode !== "pano") return;
    const base = pano.lookTo ? pano.lookTo.y1 : pano.yaw;
    const pitch = pano.lookTo ? pano.lookTo.p1 : pano.pitch;
    lookTween(base + delta, pitch, 300);
  }

  function panoTilt(delta) {
    if (state.mode !== "pano") return;
    const base = pano.lookTo ? pano.lookTo.p1 : pano.pitch;
    const yaw = pano.lookTo ? pano.lookTo.y1 : pano.yaw;
    lookTween(yaw, base + delta, 260);
  }

  function panoStep(sign = 1) {
    if (state.mode !== "pano" || !state.world || state.tween) return false;
    const goal = forwardTarget(state.world.panoGraph, state.world.pano, pano.pos, pano.yaw, sign);
    return goal ? panoGoTo(goal) : false;
  }

  function walkChevron(index) {
    const c = chevrons[index];
    const node = pano.node;
    if (!c?.dir || !node) return;
    const dest = walkStreet(state.world.panoGraph, node, c.dir.dx, c.dir.dz, { maxSteps: 2 });
    if (dest) panoGoTo(dest);
  }

  function groundPoint(clientX, clientY) {
    const rect = canvasEl.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    groundRay.setFromCamera(ndc, camera);
    const out = new THREE.Vector3();
    if (!groundRay.ray.intersectPlane(groundPlane, out)) return null;
    return out.distanceTo(camera.position) > 70 ? null : out;
  }
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const groundRay = new THREE.Raycaster();

  function pickChevron(clientX, clientY) {
    if (!panoProps.visible || pano.chevFade < 0.2) return -1;
    const rect = canvasEl.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    groundRay.setFromCamera(ndc, camera);
    const live = chevrons.filter((c) => c.group.visible).map((c) => c.hit);
    const hits = groundRay.intersectObjects(live, false);
    return hits.length ? hits[0].object.userData.chevron : -1;
  }

  /**
   * Picking at street level: building hitboxes cover whole footprints, so a ray that only meets
   * floor-level parts (plazas, paving, the selection ring) counts as ground you can walk to.
   */
  const preciseRay = new THREE.Raycaster();
  function pickPano(x, y) {
    const hit = pickAt(x, y);
    if (!hit || hit.kind !== "building") return hit;
    const inst = state.world?.buildings.get(hit.key);
    if (!inst) return hit;
    preciseRay.setFromCamera(ndc, camera);
    const first = preciseRay.intersectObject(inst.group, true)[0];
    return !first || first.point.y < 0.3 ? null : hit;
  }

  function panoClick(x, y) {
    const chev = pickChevron(x, y);
    if (chev >= 0) return walkChevron(chev);
    const hit = pickPano(x, y);
    if (hit) {
      opts.onSelect?.({ kind: hit.kind, key: hit.key });
      return;
    }
    const g = groundPoint(x, y);
    if (g && panoGoTo(g)) {
      cursor.position.set(g.x, 0.03, g.z);
      cursor.visible = true;
      pano.flash = 1;
    }
  }

  function updatePanoHover() {
    const { x, y } = state.pointer;
    const chev = pickChevron(x, y);
    pano.hoverChev = chev;
    const hit = chev >= 0 ? null : pickPano(x, y);
    const sig = hit ? `${hit.kind}:${hit.key}` : "";
    const prev = state.hover ? `${state.hover.kind}:${state.hover.key}` : "";
    if (sig !== prev) {
      state.hover = hit ? { kind: hit.kind, key: hit.key } : null;
      opts.onHover?.(state.hover);
    }
    if (chev >= 0 || hit) {
      canvasEl.style.cursor = "pointer";
      if (pano.flash <= 0) cursor.visible = false;
      return;
    }
    canvasEl.style.cursor = "";
    if (pano.flash > 0) return;
    const g = groundPoint(x, y);
    const walk = g && state.world ? walkablePoint(g, state.world.pano) : null;
    if (walk && Math.hypot(walk.x - g.x, walk.z - g.z) < 0.9) {
      cursor.position.set(g.x, walk.y + 0.03, g.z);
      const d = Math.hypot(g.x - pano.pos.x, g.z - pano.pos.z);
      cursor.scale.setScalar(clamp(0.7 + d * 0.05, 0.7, 2.2));
      cursor.visible = true;
    } else cursor.visible = false;
  }

  function updateChevrons(dt) {
    const w = state.world;
    let list = [];
    pano.node = null;
    if (w && !pano.glide && !state.tween) {
      pano.node = nearestNode(w.panoGraph, pano.pos, 1.25);
      list = pano.node ? streetChevrons(w.panoGraph, pano.node) : [];
    }
    pano.chevFade = list.length ? Math.min(1, pano.chevFade + dt * (state.reduced ? 99 : 3)) : 0;
    chevrons.forEach((c, i) => {
      const item = list[i] ?? null;
      c.dir = item;
      c.group.visible = Boolean(item) && pano.chevFade > 0.01;
      if (!c.group.visible) return;
      c.group.position.set(
        pano.pos.x + item.dx * CHEV_DIST,
        pano.pos.y + 0.03,
        pano.pos.z + item.dz * CHEV_DIST,
      );
      c.group.rotation.y = Math.atan2(-item.dx, -item.dz);
      const hot = pano.hoverChev === i;
      c.arrowMat.opacity = (hot ? 1 : 0.86) * pano.chevFade;
      c.shadowMat.opacity = 0.34 * pano.chevFade;
      c.group.scale.setScalar(hot ? 1.45 : 1.3);
    });
  }

  function updatePano(now, dt) {
    const g = pano.glide;
    if (g) {
      const k = clamp((now - g.start) / g.dur, 0, 1);
      const pt = pathPoint(g.pts, easeInOut(k));
      pano.pos.set(pt.x, pt.y, pt.z);
      if (k >= 1) {
        pano.glide = null;
        if (g.faceBot || g.face) reaim(g.faceBot, g.face);
      }
    }
    if (pano.lookTo) {
      const l = pano.lookTo;
      const k = clamp((now - l.start) / l.dur, 0, 1);
      const e = easeInOut(k);
      pano.yaw = normalizeYaw(lerpAngle(l.y0, l.y1, e));
      pano.pitch = l.p0 + (l.p1 - l.p0) * e;
      if (k >= 1) pano.lookTo = null;
    } else if (!pano.drag) {
      if (Math.abs(pano.vyaw) > 1e-3 || Math.abs(pano.vpitch) > 1e-3) {
        pano.yaw = normalizeYaw(pano.yaw + pano.vyaw * dt);
        pano.pitch = clampPitch(pano.pitch + pano.vpitch * dt);
        const decay = Math.exp(-dt * 4.2);
        pano.vyaw *= decay;
        pano.vpitch *= decay;
      } else if (pano.spin && !pano.touched && !state.reduced && !g) {
        pano.yaw = normalizeYaw(pano.yaw + dt * 0.075);
      }
    }
    setFov(
      state.reduced ? pano.fov : camera.fov + (pano.fov - camera.fov) * (1 - Math.exp(-dt * 12)),
    );
    panoEye(camera.position);
    panoQuat(pano.yaw, pano.pitch, camera.quaternion);
    updateChevrons(dt);
    if (pano.flash > 0) {
      pano.flash = Math.max(0, pano.flash - dt * 1.6);
      cursorRingMat.opacity = 0.9 * Math.min(1, pano.flash * 1.5);
      cursorDiscMat.opacity = 0.16 * Math.min(1, pano.flash * 1.5);
      if (pano.flash <= 0) cursor.visible = false;
    } else {
      cursorRingMat.opacity = 0.9;
      cursorDiscMat.opacity = 0.16;
    }
    if (state.pointer) state.hoverDirty = true;
    emitPano();
  }

  function islandAt(x, z) {
    return state.world?.islands.find((wi) => onIsland(wi.isl, x, z, 0.5)) ?? null;
  }

  function panoInfo() {
    const w = state.world;
    const isl = islandAt(pano.pos.x, pano.pos.z);
    const place = w ? nearestPlace(pano.pos, w.places, 6.5) : null;
    const road = isl
      ? null
      : state.placement.roads.find(
          (r) =>
            Math.hypot(pano.pos.x - (r.x1 + r.x2) / 2, pano.pos.z - (r.z1 + r.z2) / 2) <
            Math.hypot(r.x2 - r.x1, r.z2 - r.z1) / 2 + 1.5,
        );
    const nameOf = (id) => w?.islands.find((wi) => wi.id === id)?.name ?? id;
    return {
      active: true,
      heading: compassHeading(pano.yaw),
      yaw: pano.yaw,
      pitch: pano.pitch,
      fov: camera.fov,
      zoom: panoZoomPercent(pano.fov),
      aspect: camera.aspect,
      x: pano.pos.x,
      z: pano.pos.z,
      village: isl ? { id: isl.id, name: isl.name } : null,
      place:
        place && isl && place.villageId === isl.id ? { name: place.name, key: place.key } : null,
      bridge: road ? { from: nameOf(road.from), to: nameOf(road.to) } : null,
      spinning: pano.spin && !pano.touched && !state.reduced,
      walking: Boolean(pano.glide) || Boolean(state.tween),
      robots: [...state.robots.values()].map((r) => ({
        key: r.key,
        x: r.root.position.x,
        z: r.root.position.z,
        status: r.bot?.status ?? "idle",
        selected: state.selectedBot === r.key,
      })),
    };
  }

  function emitPano(force = false) {
    if (!opts.onPano) return;
    if (state.mode !== "pano") {
      if (force || pano.hudSig !== "off") {
        pano.hudSig = "off";
        opts.onPano({ active: false });
      }
      return;
    }
    if (!state.world) return;
    const now = performance.now();
    const h = compassHeading(pano.yaw);
    const sig = `${h.deg}|${Math.round(pano.pos.x * 4)}|${Math.round(pano.pos.z * 4)}|${Math.round(camera.fov)}|${Math.round(pano.pitch * 30)}|${pano.touched}|${Boolean(pano.glide)}`;
    if (!force && now - pano.hudAt < 33) return;
    if (!force && sig === pano.hudSig && now - pano.hudAt < 250) return;
    pano.hudSig = sig;
    pano.hudAt = now;
    opts.onPano(panoInfo());
  }

  /** Enter (or, already in 360°, walk to) a viewpoint looking at a robot or a building. */
  function panoFrom(kind, key) {
    if (!state.world) return;
    let at = null;
    let face = null;
    if (kind === "bot") {
      const r = state.robots.get(key);
      if (!r) return;
      state.selectedBot = key;
      at = spotFacingBot(r);
      face = new THREE.Vector3(r.root.position.x, (r.baseY ?? 0) + 1.15, r.root.position.z);
    } else if (kind === "building") {
      const b = state.world.buildings.get(key);
      if (!b) return;
      const ref = state.mode === "pano" ? panoEye() : camera.position;
      let dx = ref.x - b.origin.x;
      let dz = ref.z - b.origin.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const reach = b.radius + 2.6;
      at = walkablePoint(
        { x: b.origin.x + dx * reach, z: b.origin.z + dz * reach },
        state.world.pano,
      );
      face = new THREE.Vector3(b.origin.x, Math.min(3, b.top * 0.45), b.origin.z);
    } else return;
    if (!at) return;
    const faceBot = kind === "bot" ? key : null;
    if (state.mode === "pano") panoGoTo(at, { face, faceBot });
    else enterPano({ at, face, faceBot });
  }

  canvasEl.addEventListener("pointerdown", (e) => {
    if (state.mode !== "pano" || state.tween) return;
    pano.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvasEl.setPointerCapture?.(e.pointerId);
    pano.touched = true;
    pano.vyaw = 0;
    pano.vpitch = 0;
    pano.lookTo = null;
    if (pano.pointers.size >= 2) {
      const [a, b] = [...pano.pointers.values()];
      pano.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, fov: pano.fov };
      pano.drag = null;
    } else {
      const now = performance.now();
      pano.drag = {
        x: e.clientX,
        y: e.clientY,
        lx: e.clientX,
        ly: e.clientY,
        lt: now,
        t0: now,
        moved: false,
        button: e.button,
        vy: 0,
        vp: 0,
      };
    }
  });
  canvasEl.addEventListener("pointermove", (e) => {
    if (state.mode !== "pano") return;
    const pt = pano.pointers.get(e.pointerId);
    if (!pt) return;
    pt.x = e.clientX;
    pt.y = e.clientY;
    if (pano.pinch && pano.pointers.size >= 2) {
      const [a, b] = [...pano.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      pano.fov = clampFov(pano.pinch.fov * (pano.pinch.dist / d));
      return;
    }
    const d = pano.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) {
      d.moved = true;
      canvasEl.style.cursor = "grabbing";
      cursor.visible = false;
    }
    if (!d.moved) return;
    const now = performance.now();
    const next = dragLook(
      { yaw: pano.yaw, pitch: pano.pitch, fov: camera.fov },
      e.clientX - d.lx,
      e.clientY - d.ly,
      state.height,
    );
    const ms = Math.max(1, now - d.lt);
    d.vy = d.vy * 0.5 + (normalizeYaw(next.yaw - pano.yaw) / ms) * 1000 * 0.5;
    d.vp = d.vp * 0.5 + ((next.pitch - pano.pitch) / ms) * 1000 * 0.5;
    pano.yaw = next.yaw;
    pano.pitch = next.pitch;
    d.lx = e.clientX;
    d.ly = e.clientY;
    d.lt = now;
  });
  const panoPointerUp = (e) => {
    if (state.mode !== "pano" || !pano.pointers.delete(e.pointerId)) return;
    if (pano.pinch) {
      if (pano.pointers.size < 2) pano.pinch = null;
      pano.drag = null;
      return;
    }
    const d = pano.drag;
    pano.drag = null;
    canvasEl.style.cursor = "";
    if (!d) return;
    if (d.moved) {
      if (!state.reduced && performance.now() - d.lt < 90) {
        pano.vyaw = clamp(d.vy, -5, 5);
        pano.vpitch = clamp(d.vp, -3, 3);
      }
      return;
    }
    if (e.type === "pointercancel" || d.button !== 0 || performance.now() - d.t0 > 650) return;
    panoClick(e.clientX, e.clientY);
  };
  canvasEl.addEventListener("pointerup", panoPointerUp);
  canvasEl.addEventListener("pointercancel", panoPointerUp);
  canvasEl.addEventListener(
    "wheel",
    (e) => {
      if (state.mode !== "pano") return;
      e.preventDefault();
      if (state.tween) return;
      pano.touched = true;
      pano.fov = zoomFov(pano.fov, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    },
    { passive: false },
  );

  // ------------------------------------------------------------------ labels
  const tmp = new THREE.Vector3();
  function project(v3) {
    tmp.copy(v3).project(camera);
    if (tmp.z > 1 || tmp.z < -1) return null;
    const x = ((tmp.x + 1) / 2) * state.width;
    const y = ((1 - tmp.y) / 2) * state.height;
    if (x < -80 || y < -80 || x > state.width + 80 || y > state.height + 80) return null;
    return { x, y };
  }

  function updateLabels(villages) {
    labels.begin();
    const camPos = camera.position;
    const street = state.mode === "pano";
    if (villages.length > 1 && state.world && !street) {
      for (const isl of state.world.islands) {
        const v = villages.find((x) => x.id === isl.id);
        const p = project(new THREE.Vector3(isl.isl.cx, 7.5, isl.isl.z0 - 0.5));
        if (!p || !v) continue;
        const active = (v.villagers ?? []).filter((b) => b.status === "working").length;
        labels.put(
          `v:${isl.id}`,
          `l3d l3d-village${active ? " is-active" : ""}`,
          p.x,
          p.y,
          0,
          (el) =>
            setText(el, `${v.name}|${active}`, () => [
              span("l3d-title", v.name),
              span("l3d-sub", active ? `${active} active` : "quiet"),
            ]),
          { priority: 0 },
        );
      }
    }
    if (commGroup.visible && founder.visible && !street) {
      const p = project(tmpA.copy(founder.position).setY(founder.position.y + 0.9));
      if (p) {
        labels.put(
          "founder",
          "l3d l3d-founder",
          p.x,
          p.y,
          0,
          (el) =>
            setText(el, "founder", () => [
              span("l3d-title", "You"),
              span("l3d-sub", "Founder & CEO"),
            ]),
          { priority: 0, nudge: true },
        );
      }
    }
    for (const r of state.robots.values()) {
      const bot = r.bot;
      if (!bot) continue;
      const d = camPos.distanceTo(r.root.position);
      const selected = state.selectedBot === r.key || bot.selected;
      if (!selected && d > (street ? 24 : 52)) continue;
      const p = project(
        new THREE.Vector3(r.root.position.x, r.root.position.y + 1.65, r.root.position.z),
      );
      if (!p) continue;
      const status = bot.status ?? "idle";
      labels.put(
        `r:${r.key}`,
        `l3d l3d-bot st-${status}${selected ? " is-focus" : ""}`,
        p.x,
        p.y,
        d,
        (el) =>
          setText(el, `${bot.name}|${status}|${bot.title ?? ""}|${d < 26 || selected}`, () => {
            const parts = [span("l3d-dot", ""), span("l3d-title", bot.name)];
            if (bot.title && (d < 26 || selected)) parts.push(span("l3d-role", bot.title));
            return parts;
          }),
        { priority: selected ? 1 : 2, declutter: !selected },
      );
      if ((status === "working" || status === "waiting") && (selected || d < 24) && bot.activity) {
        const q = project(
          new THREE.Vector3(r.root.position.x, r.root.position.y + 2.05, r.root.position.z),
        );
        if (q) {
          labels.put(
            `a:${r.key}`,
            `l3d l3d-say st-${status}`,
            q.x,
            q.y - 6,
            d - 0.1,
            (el) =>
              setText(el, bot.activity, () => [
                span(
                  "l3d-text",
                  bot.activity.length > 64 ? `${bot.activity.slice(0, 63)}…` : bot.activity,
                ),
              ]),
            { priority: selected ? 1 : 2, declutter: !selected },
          );
        }
      }
    }
    if (state.world) {
      for (const v of villages) {
        for (const b of v.buildings ?? []) {
          const inst = state.world.buildings.get(b._hitKey ?? b.id);
          if (!inst) continue;
          const d = camPos.distanceTo(inst.origin);
          const focus = b.focused || state.hover?.key === inst.key || state.pinned === inst.key;
          if (!focus && d > (street ? 20 : 46)) continue;
          const p = project(new THREE.Vector3(inst.origin.x, inst.top + 0.3, inst.origin.z));
          if (!p) continue;
          const lvl = Number(b.level) || 0;
          labels.put(
            `b:${inst.key}`,
            `l3d l3d-bld${b.active ? " is-active" : ""}${focus ? " is-focus" : ""}`,
            p.x,
            p.y,
            d,
            (el) =>
              setText(el, `${b.name}|${lvl}|${b.active}`, () => [
                span("l3d-title", b.name),
                span("l3d-sub", `Lv ${lvl}${b.active ? " · active" : ""}`),
              ]),
            { priority: focus ? 1 : 3, declutter: !focus },
          );
        }
      }
    }
    if (commGroup.visible) {
      let n = 0;
      for (const s of comms.shown ?? []) {
        if (n >= 5 || !s.fresh || s.link.ageMs > 12_000) continue;
        const d = camPos.distanceTo(s.mid);
        if (d > 60) continue;
        const p = project(s.mid);
        if (!p) continue;
        const l = s.link;
        const head = l.pairing ? "Pairing" : (LINK_LABEL[l.kind] ?? "Sync");
        const subj = String(l.subject ?? "");
        labels.put(
          `k:${l.id}`,
          `l3d l3d-link k-${l.kind}`,
          p.x,
          p.y,
          d,
          (el) =>
            setText(el, `${head}|${subj}`, () => [
              span("l3d-title", head),
              span("l3d-text", subj.length > 48 ? `${subj.slice(0, 47)}…` : subj),
            ]),
          { priority: 4, declutter: true },
        );
        n += 1;
      }
    }
    labels.end();
  }

  // ------------------------------------------------------------------ agent graph in the world
  // Live conversations between robots (dotted arcs flowing sender -> receiver with a glowing
  // packet), faint "reports to" lines (manager -> subagent), and a founder beacon for you.
  const LINK_COLORS = {
    handoff: 0x3fa0ff,
    question: 0xffb020,
    answer: 0xd06af0,
    blocker: 0xff3a2a,
    done: 0x2fe07c,
    note: 0x9fb0c0,
    conflict: 0xff1a3c,
  };
  const MAX_ARCS = 24;
  const ARC_SEG = 28;
  const BEADS = 12;
  const MAX_REPORTS = 64;
  const comms = { links: null, next: 0, arcs: [] };
  const commGroup = new THREE.Group();
  scene.add(commGroup);
  for (let i = 0; i < MAX_ARCS; i += 1) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array((ARC_SEG + 1) * 3), 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    geo.userData.owned = true;
    const mat = owned(
      new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    line.visible = false;
    commGroup.add(line);
    comms.arcs.push(line);
  }
  const beadMat = owned(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const beads = new THREE.InstancedMesh(G.sphere(8), beadMat, MAX_ARCS * (BEADS + 1));
  beads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  beads.frustumCulled = false;
  beads.count = 0;
  commGroup.add(beads);
  const reportGeo = new THREE.BufferGeometry();
  reportGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(MAX_REPORTS * 6), 3).setUsage(
      THREE.DynamicDrawUsage,
    ),
  );
  reportGeo.userData.owned = true;
  const reportLines = new THREE.LineSegments(
    reportGeo,
    owned(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(0x8fb8ff).multiplyScalar(1.4),
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
    ),
  );
  reportLines.frustumCulled = false;
  commGroup.add(reportLines);
  // Founder beacon ("You"): the top of the company, floating over the first village square.
  const founder = new THREE.Group();
  const founderCore = P(
    founder,
    G.ico(1),
    owned(glow(0xffcf6a, 3.2).clone()),
    0,
    0,
    0,
    0.32,
    0.32,
    0.32,
  );
  const founderRings = [0, 1].map((i) => {
    const ring = P(
      founder,
      G.torus(0.62 + i * 0.22, 0.018, TAU, 48),
      holo(0xffcf6a, 0.7, 2.2),
      0,
      0,
      0,
    );
    ring.rotation.x = Math.PI / 2 + i * 0.5;
    return ring;
  });
  const founderBeam = P(
    founder,
    G.cyl(18),
    owned(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xffcf6a).multiplyScalar(1.6),
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    ),
    0,
    -3.2,
    0,
    0.08,
    6.2,
    0.08,
  );
  founder.traverse((o) => (o.castShadow = false));
  founder.visible = false;
  commGroup.add(founder);
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const tmpP = new THREE.Vector3();
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  function placeFounder() {
    const first = state.world?.islands[0];
    if (!first) return false;
    const sq = [...state.world.buildings.values()].find(
      (b) => b.villageId === first.id && b.shape === "town_square",
    );
    if (sq) founder.position.set(sq.origin.x, sq.top + 4.2, sq.origin.z);
    else founder.position.set(first.isl.cx, 6.5, first.isl.cz);
    return true;
  }

  function linkEnd(key, out, chest = false) {
    if (key === "founder") {
      if (!founder.visible) return false;
      out.copy(founder.position);
      return true;
    }
    const r = state.robots.get(key);
    if (!r) return false;
    out.set(r.root.position.x, r.root.position.y + (chest ? 0.95 : 1.85), r.root.position.z);
    return true;
  }

  function bezier(a, c, b, u, out) {
    const v = 1 - u;
    return out.set(
      v * v * a.x + 2 * v * u * c.x + u * u * b.x,
      v * v * a.y + 2 * v * u * c.y + u * u * b.y,
      v * v * a.z + 2 * v * u * c.z + u * u * b.z,
    );
  }

  /** A fresh message makes the sender transmit from its palm and the receiver turn to listen. */
  function cueComms(links, t) {
    const seen = (comms.seen ??= new Set());
    const live = new Set();
    for (const l of links?.comms ?? []) {
      live.add(l.id);
      if (seen.has(l.id)) continue;
      seen.add(l.id);
      // Pairing links come and go with work assignments; only real messages get a gesture.
      if (l.pairing || state.reduced || !(l.ageMs < 6000)) continue;
      const from = state.robots.get(l.from);
      const to = state.robots.get(l.to);
      const sent = from ? startAction(from, "transmit", t) : null;
      if (sent) sent.partner = l.to;
      const heard = to ? startAction(to, "receive", t + 0.5) : null;
      if (heard) heard.partner = l.from;
    }
    for (const id of seen) if (!live.has(id)) seen.delete(id);
  }

  function updateComms(now, t) {
    if (now >= comms.next) {
      comms.next = now + 250;
      try {
        comms.links = opts.getLinks ? opts.getLinks() : null;
      } catch {
        comms.links = null;
      }
      cueComms(comms.links, t);
    }
    const data = comms.links;
    commGroup.visible = Boolean(data) && Boolean(state.world);
    comms.shown = [];
    if (!commGroup.visible) return;
    founder.visible = placeFounder();
    if (founder.visible) {
      founder.position.y += state.reduced ? 0 : Math.sin(t * 1.3) * 0.12;
      founderCore.rotation.set(t * 0.4, t * 0.7, 0);
      founderRings[0].rotation.z = t * 0.9;
      founderRings[1].rotation.z = -t * 0.6;
      const dx = camera.position.x - founder.position.x;
      const dz = camera.position.z - founder.position.z;
      const near = state.mode === "pano" ? 0 : clamp((Math.hypot(dx, dz) - 4) / 10, 0, 1);
      founderBeam.visible = near > 0.01;
      founderBeam.material.opacity = near * (0.08 + 0.05 * (0.5 + 0.5 * Math.sin(t * 2.2)));
    }
    // Reports-to lines
    const rp = reportGeo.attributes.position;
    let nr = 0;
    for (const e of data.reports ?? []) {
      if (nr >= MAX_REPORTS) break;
      if (!linkEnd(e.from, tmpA, true) || !linkEnd(e.to, tmpB, true)) continue;
      rp.setXYZ(nr * 2, tmpA.x, tmpA.y, tmpA.z);
      rp.setXYZ(nr * 2 + 1, tmpB.x, tmpB.y, tmpB.z);
      nr += 1;
    }
    reportGeo.setDrawRange(0, nr * 2);
    rp.needsUpdate = true;
    // Conversation arcs
    let used = 0;
    let bead = 0;
    for (const l of data.comms ?? []) {
      if (used >= MAX_ARCS) break;
      if (!linkEnd(l.from, tmpA) || !linkEnd(l.to, tmpB)) continue;
      const dist = tmpA.distanceTo(tmpB);
      if (dist < 0.05) continue;
      tmpC.addVectors(tmpA, tmpB).multiplyScalar(0.5);
      tmpC.y += 0.8 + dist * 0.28;
      const line = comms.arcs[used];
      const pos = line.geometry.attributes.position;
      for (let i = 0; i <= ARC_SEG; i += 1) {
        bezier(tmpA, tmpC, tmpB, i / ARC_SEG, tmpP);
        pos.setXYZ(i, tmpP.x, tmpP.y, tmpP.z);
      }
      pos.needsUpdate = true;
      const fresh = l.pairing || l.ageMs < 30_000;
      const fade = fresh ? 1 : Math.max(0.25, 1 - (l.ageMs - 30_000) / 90_000);
      const hex = LINK_COLORS[l.kind] ?? LINK_COLORS.note;
      line.material.color.setHex(hex).multiplyScalar(1.6);
      line.material.opacity = 0.22 + 0.4 * fade;
      line.visible = true;
      // Beads flow from sender to receiver so the direction reads at a glance.
      const flow = state.reduced ? 0 : (t * (fresh ? 0.7 : 0.25)) % 1;
      tmpCol.setHex(hex).multiplyScalar(2.6 * fade);
      for (let i = 0; i < BEADS; i += 1) {
        const u = (i + flow) / BEADS;
        bezier(tmpA, tmpC, tmpB, u, tmpP);
        const sc = 0.035 * (0.6 + 0.4 * Math.sin(u * Math.PI));
        tmpM.compose(tmpP, tmpQ, tmpS.setScalar(sc));
        beads.setMatrixAt(bead, tmpM);
        beads.setColorAt(bead, tmpCol);
        bead += 1;
      }
      if (fresh) {
        const u = state.reduced ? 0.5 : (((t * 0.55 + used * 0.37) % 1) + 1) % 1;
        bezier(tmpA, tmpC, tmpB, u, tmpP);
        tmpM.compose(tmpP, tmpQ, tmpS.setScalar(0.11));
        beads.setMatrixAt(bead, tmpM);
        tmpCol.setHex(hex).multiplyScalar(4);
        beads.setColorAt(bead, tmpCol);
        bead += 1;
      }
      bezier(tmpA, tmpC, tmpB, 0.5, tmpP);
      comms.shown.push({ link: l, mid: tmpP.clone(), fresh });
      used += 1;
    }
    for (let i = used; i < MAX_ARCS; i += 1) comms.arcs[i].visible = false;
    beads.count = bead;
    beads.instanceMatrix.needsUpdate = true;
    if (beads.instanceColor) beads.instanceColor.needsUpdate = true;
  }

  const LINK_LABEL = {
    handoff: "Handoff",
    question: "Question",
    answer: "Answer",
    blocker: "Blocker",
    done: "Done",
    note: "Sync",
    conflict: "Conflict",
  };

  // ------------------------------------------------------------------ loop
  function resize() {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    if (w === state.width && h === state.height && !resize.force) return;
    resize.force = false;
    state.width = w;
    state.height = h;
    const pr = Math.min(window.devicePixelRatio || 1, state.quality === "high" ? 2 : 1);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    particleScale();
  }

  /** Particle sprites size with the viewport height and the field of view. */
  function particleScale() {
    const pr = renderer.getPixelRatio();
    const h = Math.max(1, state.height);
    const scale = (h * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    for (const p of Object.values(fx)) p.material.uniforms.scale.value = scale;
  }
  resize.force = true;
  const ro = new ResizeObserver(() => resize());
  ro.observe(container);

  function applyQuality() {
    const high = state.quality === "high";
    sun.shadow.mapSize.set(high ? 2048 : 1024, high ? 2048 : 1024);
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
    bloom.enabled = high;
    resize.force = true;
    resize();
  }

  function frame(now) {
    state.raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0.001, (now - state.last) / 1000));
    state.last = now;
    if (!state.active || document.hidden) return;
    resize();
    if (!state.reduced) state.animT += dt;
    const t = state.animT;
    const target = state.theme === "night" ? 1 : 0;
    if (state.night !== target) {
      state.night = state.reduced
        ? target
        : clamp(state.night + Math.sign(target - state.night) * dt * 1.2, 0, 1);
    }
    let villages = [];
    try {
      villages = opts.getFrame(now) ?? [];
    } catch {
      villages = [];
    }
    state.frameVillages = villages;
    const sig = worldSignature(villages);
    let first = false;
    if (sig !== state.signature) {
      first = !state.world;
      state.signature = sig;
      buildWorld(villages);
      // Re-frame the overview so a village that just grew is fully in view.
      if (!first && state.world.grew && (state.mode === "orbit" || state.mode === "top"))
        setCameraMode(state.mode);
    }
    applyLighting();
    syncRobots(villages, dt, t);
    updateConflictBeams(villages, t);
    // Initial framing (and deferred Follow Bot lock) waits for robots so Follow Bot locks onto a live unit.
    if (first || (state.followPending && state.mode === "follow" && state.robots.size > 0)) {
      setCameraMode(state.mode, { instant: true });
    }
    if (state.mode === "pano" && !panoProps.visible && !state.tween) enterPano({ instant: true });
    animateBuildings(villages, t, dt);
    updateComms(now, t);
    for (const p of Object.values(fx)) p.update(state.reduced ? 0 : dt);
    waterNormals.offset.set((t * 0.004) % 1, (t * 0.006) % 1);
    streamNormals.offset.x = (-t * 0.12) % 1;
    fallTex.offset.y = (t * 0.9) % 1;
    if (state.tween) stepTween(now);
    else if (state.mode === "pano") updatePano(now, dt);
    else {
      updateCinematic(now);
      stepFlight(now);
      updateFollow(dt);
      controls.update(dt);
    }
    sky.position.copy(camera.position);
    stars.position.copy(camera.position);
    updateHover();
    if (state.quality === "high") composer.render(dt);
    else renderer.render(scene, camera);
    updateLabels(villages);
    emitCamera();
    opts.onAfterFrame?.();
  }
  state.raf = requestAnimationFrame(frame);

  return {
    canvas: canvasEl,
    setTheme(theme) {
      state.theme = theme === "night" ? "night" : "day";
      // No dusk fade on first load: start directly in the requested time of day.
      if (!state.world) state.night = state.theme === "night" ? 1 : 0;
    },
    setQuality(q) {
      state.quality = q === "low" ? "low" : "high";
      applyQuality();
    },
    getQuality: () => state.quality,
    setReduced(value) {
      state.reduced = Boolean(value);
      applyModeLimits();
    },
    setActive(value) {
      state.active = Boolean(value);
      if (state.active) resize.force = true;
    },
    setCameraMode,
    getCameraMode: () => state.mode,
    /** 360° view: look from in front of a robot ("bot") or a building ("building"). */
    panoFrom,
    /** 360° view: walk to a ground point {x, z} (the minimap uses this). */
    panoGoTo: (p) => panoGoTo(p),
    /** 360° view: step forward (1) or back (-1) along the street you face. */
    panoStep,
    /** 360° view: turn left (+) or right (-) by `delta` radians. */
    panoTurn,
    /** 360° view: tilt up (+) or down (-) by `delta` radians. */
    panoTilt,
    /** 360° view: face north, level the view, and reset the zoom. */
    panoResetView() {
      if (state.mode !== "pano") return;
      pano.fov = PANO_FOV.initial;
      lookTween(0, PANO_PITCH0, 600);
    },
    setPanoSpin(on) {
      pano.spin = Boolean(on);
      if (on) pano.touched = false;
      emitPano(true);
    },
    /** Static map data for the 360° minimap (islands, bridges, buildings, streets). */
    panoMap() {
      const w = state.world;
      if (!w?.pano) return null;
      const b = state.placement.bounds;
      return {
        signature: state.signature,
        bounds: { cx: b.cx, cz: b.cz, width: b.width, depth: b.depth },
        islands: w.islands.map((wi) => ({
          id: wi.id,
          name: wi.name,
          x0: wi.isl.minX,
          z0: wi.isl.minZ,
          size: wi.isl.size,
          board: wi.isl.board,
          stream: { ...wi.stream },
          bridgeX: wi.bridgeX ? { ...wi.bridgeX } : null,
        })),
        roads: state.placement.roads.map((r) => ({ ...r })),
        buildings: [...w.buildings.values()]
          .filter((x) => x.shape !== "bridge")
          .map((x) => ({ key: x.key, name: x.name, x: x.origin.x, z: x.origin.z, r: x.radius })),
        streets: [...w.panoGraph.values()].filter((n) => n.street).map((n) => ({ x: n.x, z: n.z })),
      };
    },
    /**
     * Play an emote on a robot (see EMOTES). "hop" is a jet hop on the spot. Returns false when the
     * robot is unknown, busy beaming in, mid-trip (for hops), or motion is reduced.
     */
    emote(key, name) {
      const r = state.robots.get(key);
      if (!r || state.reduced || !EMOTES.includes(name)) return false;
      if (name === "hop") {
        if (r.trip) return false;
        const p = r.root.position;
        startTrip(r, { x: p.x, y: r.baseY ?? 0, z: p.z }, null, { hop: 3.2 });
        return Boolean(r.trip);
      }
      return Boolean(startAction(r, name, state.animT));
    },
    zoomBy,
    fit,
    rotate90,
    focusVillage,
    focusBuilding,
    focusBot,
    setSelectedBot(key) {
      state.selectedBot = key ?? null;
      if (!key && state.mode === "follow") {
        state.mode = "orbit";
        applyModeLimits();
        emitCamera(true);
      }
    },
    setPinned(key) {
      state.pinned = key ?? null;
    },
    /** CSS pixel anchor (relative to the container) above a building or robot, or null. */
    anchorFor(kind, key) {
      if (kind === "bot") {
        const r = state.robots.get(key);
        return r
          ? project(
              new THREE.Vector3(r.root.position.x, r.root.position.y + 2.05, r.root.position.z),
            )
          : null;
      }
      const inst = state.world?.buildings.get(key);
      return inst ? project(new THREE.Vector3(inst.origin.x, inst.top, inst.origin.z)) : null;
    },
    dispose() {
      cancelAnimationFrame(state.raf);
      ro.disconnect();
      controls.dispose();
      if (state.world) disposeTree(state.world.group);
      for (const r of state.robots.values()) disposeTree(r.root);
      for (const r of state.leaving) disposeTree(r.root);
      botModel.disposed = true;
      if (botModel.template) disposeModel(botModel.template.body);
      disposeTree(commGroup);
      disposeTree(panoProps);
      composer.dispose?.();
      renderer.dispose();
      labels.dispose();
      canvasEl.remove();
    },
  };
}

export { CELL };
