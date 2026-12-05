// The Prime unit model for the 3D village: where it is served from and how its parts map onto a
// robot's rig and materials. Pure data and helpers (no DOM, no three.js) so Node tests check them.
//
// public/models/prime_unit.glb is built in Blender by tools/blender/build_prime_unit.py
// (--web-glb). Each joint the village animates is a node named J_<joint>, placed like the
// procedural robot's rig (village units, +Y up, facing +Z, arms hanging). Each joint holds one mesh
// per kind of surface, named M_<joint>_<kind>, so every robot can colour its own copy.

/** Relative to the page, so it loads at a domain's root and under a sub-path. */
export const PRIME_MODEL_URL = "./models/prime_unit.glb";

/** Joints in the model, as `J_<joint>`; the village rotates or attaches to every one but wrists. */
export const PRIME_JOINTS = Object.freeze([
  "hips",
  "spine",
  "chest",
  "neck",
  "head",
  "hipL",
  "hipR",
  "kneeL",
  "kneeR",
  "shL",
  "shR",
  "elL",
  "elR",
  "wristL",
  "wristR",
  "handL",
  "handR",
]);

/** Joint offsets from each parent, in village units: the same rig as the procedural robot. */
export const PRIME_RIG = Object.freeze({
  hips: [0, 0.66, 0],
  spine: [0, 0.05, 0],
  chest: [0, 0.15, 0],
  neck: [0, 0.29, 0],
  head: [0, 0.06, 0],
  hipL: [0.08, -0.03, 0],
  hipR: [-0.08, -0.03, 0],
  kneeL: [0, -0.3, 0],
  kneeR: [0, -0.3, 0],
  shL: [0.2, 0.205, 0],
  shR: [-0.2, 0.205, 0],
  elL: [0, -0.26, 0],
  elR: [0, -0.26, 0],
  wristL: [0, -0.24, 0],
  wristR: [0, -0.24, 0],
  handL: [0, -0.085, 0.02],
  handR: [0, -0.085, 0.02],
});

/** Surface kind in the model -> the robot material that paints it. */
export const PRIME_SURFACES = Object.freeze({
  steel: "chrome",
  iron: "dark",
  seam: "seam",
  eye: "eye",
  core: "core",
});

/** Glowing surfaces: they cast no shadow. */
export const PRIME_GLOW = Object.freeze(new Set(["seam", "eye", "core"]));

const MESH_NAME = /^M_([A-Za-z]+)_(steel|iron|seam|eye|core)$/;

/**
 * What a model mesh is, from its name: `M_chest_steel` -> { joint: "chest", kind: "steel",
 * material: "chrome", glow: false }. Null for any other name.
 * @param {unknown} name
 */
export function primeMeshInfo(name) {
  const m = MESH_NAME.exec(String(name ?? ""));
  if (!m || !PRIME_JOINTS.includes(m[1])) return null;
  return { joint: m[1], kind: m[2], material: PRIME_SURFACES[m[2]], glow: PRIME_GLOW.has(m[2]) };
}

/**
 * Which robot the 3D village builds: the Prime unit, or the procedural robot when the page URL
 * asks for it with `?bot=classic`.
 * @param {string | undefined | null} search - a URL query string such as `location.search`
 */
export function botModelChoice(search) {
  let value = null;
  try {
    value = new URLSearchParams(search ?? "").get("bot");
  } catch {
    value = null;
  }
  return value === "classic" ? "classic" : "prime";
}

/**
 * Joints the model is missing, by name. The village falls back to the procedural robot unless
 * this is empty.
 * @param {Iterable<string>} names - every node name in the loaded model
 */
export function missingJoints(names) {
  const have = new Set(names);
  return PRIME_JOINTS.filter((j) => !have.has(`J_${j}`));
}
