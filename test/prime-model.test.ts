// @ts-nocheck
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  botModelChoice,
  missingJoints,
  PRIME_GLOW,
  PRIME_JOINTS,
  PRIME_MODEL_URL,
  PRIME_RIG,
  PRIME_SURFACES,
  primeMeshInfo,
} from "../public/prime-model.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL_FILE = path.join(HERE, "..", "public", PRIME_MODEL_URL);
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Split a .glb into its JSON document and binary chunk. */
function readGlb(file) {
  const buf = readFileSync(file);
  let offset = 12;
  let doc = null;
  let bin = null;
  while (offset < buf.length) {
    const length = buf.readUInt32LE(offset);
    const kind = buf.readUInt32LE(offset + 4);
    const chunk = buf.subarray(offset + 8, offset + 8 + length);
    if (kind === CHUNK_JSON) doc = JSON.parse(chunk.toString("utf8"));
    if (kind === CHUNK_BIN) bin = chunk;
    offset += 8 + length;
  }
  return { buf, doc, bin };
}

/** The decoded value an accessor bound stands for (normalized integers become -1..1). */
function denormalize(accessor, value) {
  if (!accessor.normalized) return value;
  if (accessor.componentType === 5122) return Math.max(value / 32767, -1);
  if (accessor.componentType === 5120) return Math.max(value / 127, -1);
  throw new Error(`unexpected normalized type ${accessor.componentType}`);
}

describe("prime-model helpers", () => {
  it("reads mesh names as joint, surface kind and robot material", () => {
    expect(primeMeshInfo("M_chest_steel")).toEqual({
      joint: "chest",
      kind: "steel",
      material: "chrome",
      glow: false,
    });
    expect(primeMeshInfo("M_kneeR_iron")).toMatchObject({ joint: "kneeR", material: "dark" });
    expect(primeMeshInfo("M_neck_eye")).toMatchObject({ material: "eye", glow: true });
    expect(primeMeshInfo("M_chest_core")).toMatchObject({ material: "core", glow: true });
    expect(primeMeshInfo("M_shL_seam")).toMatchObject({ material: "seam", glow: true });
    for (const bad of [
      "M_tail_steel",
      "M_chest_gold",
      "J_chest",
      "M_chest_steel.001",
      "m_chest_steel",
      "",
      null,
      undefined,
    ]) {
      expect(primeMeshInfo(bad)).toBeNull();
    }
  });

  it("maps every surface kind onto a material the procedural robot also has", () => {
    const robotMaterials = ["chrome", "gun", "dark", "seam", "eye", "core", "trim"];
    for (const material of Object.values(PRIME_SURFACES)) {
      expect(robotMaterials).toContain(material);
    }
    expect([...PRIME_GLOW].sort()).toEqual(["core", "eye", "seam"]);
  });

  it("builds the Prime unit unless the page asks for the classic robot", () => {
    expect(botModelChoice("")).toBe("prime");
    expect(botModelChoice(undefined)).toBe("prime");
    expect(botModelChoice("?bot=prime")).toBe("prime");
    expect(botModelChoice("?demo=1&bot=classic")).toBe("classic");
    expect(botModelChoice("?bot=something")).toBe("prime");
  });

  it("lists the joints a model is missing", () => {
    const all = PRIME_JOINTS.map((j) => `J_${j}`);
    expect(missingJoints(["PrimeUnit", ...all])).toEqual([]);
    expect(missingJoints(all.filter((n) => n !== "J_handR" && n !== "J_neck"))).toEqual([
      "neck",
      "handR",
    ]);
  });

  it("keeps a mirrored rig: right joints are left joints reflected across x = 0", () => {
    expect(Object.keys(PRIME_RIG).sort()).toEqual([...PRIME_JOINTS].sort());
    for (const joint of PRIME_JOINTS.filter((j) => j.endsWith("L"))) {
      const [x, y, z] = PRIME_RIG[joint];
      const right = PRIME_RIG[joint.slice(0, -1) + "R"];
      expect(right[0]).toBeCloseTo(-x, 9);
      expect(right[1]).toBe(y);
      expect(right[2]).toBe(z);
    }
  });
});

describe("public/models/prime_unit.glb", () => {
  const { buf, doc, bin } = readGlb(MODEL_FILE);
  const nodes = doc.nodes;
  const byName = new Map(nodes.map((n, i) => [n.name, i]));
  const parentOf = new Map();
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parentOf.set(c, i)));

  it("is a small glTF 2.0 binary three.js can read without extra decoders", () => {
    expect(buf.readUInt32LE(0)).toBe(GLB_MAGIC);
    expect(buf.readUInt32LE(4)).toBe(2);
    expect(buf.readUInt32LE(8)).toBe(buf.length);
    expect(buf.length).toBeLessThan(1_500_000);
    expect(doc.asset.version).toBe("2.0");
    expect(bin.length).toBeGreaterThanOrEqual(doc.buffers[0].byteLength);
    // No textures or images (nothing for the CSP to fetch), no skins, no wasm-only compression.
    for (const key of ["images", "textures", "samplers", "skins", "animations"]) {
      expect(doc[key]).toBeUndefined();
    }
    expect(doc.extensionsRequired ?? []).toEqual(["KHR_mesh_quantization"]);
    for (const ext of doc.extensionsUsed ?? []) {
      expect(["KHR_mesh_quantization", "KHR_materials_emissive_strength"]).toContain(ext);
    }
  });

  it("carries the village rig: every joint, placed like the procedural robot's", () => {
    const root = byName.get("PrimeUnit");
    expect(root).toBeDefined();
    expect(doc.scenes[doc.scene].nodes).toEqual([root]);
    expect(missingJoints(nodes.map((n) => n.name))).toEqual([]);
    for (const joint of PRIME_JOINTS) {
      const node = nodes[byName.get(`J_${joint}`)];
      expect(node.rotation).toBeUndefined();
      expect(node.scale).toBeUndefined();
      const t = node.translation ?? [0, 0, 0];
      PRIME_RIG[joint].forEach((v, i) => expect(t[i]).toBeCloseTo(v, 5));
    }
    const parent = (joint) => nodes[parentOf.get(byName.get(`J_${joint}`))].name;
    expect(parent("hips")).toBe("PrimeUnit");
    expect(parent("chest")).toBe("J_spine");
    expect(parent("handR")).toBe("J_wristR");
    expect(parent("kneeL")).toBe("J_hipL");
  });

  it("hangs one triangle mesh per surface kind under its joint", () => {
    const meshNodes = nodes.filter((n) => n.mesh !== undefined);
    expect(meshNodes.length).toBeGreaterThan(20);
    const kinds = new Set();
    for (const node of meshNodes) {
      const info = primeMeshInfo(node.name);
      expect(info, node.name).not.toBeNull();
      kinds.add(info.kind);
      expect(nodes[parentOf.get(byName.get(node.name))].name).toBe(`J_${info.joint}`);
      const prims = doc.meshes[node.mesh].primitives;
      expect(prims).toHaveLength(1);
      expect(prims[0].mode ?? 4).toBe(4);
      expect(Object.keys(prims[0].attributes).sort()).toEqual(["NORMAL", "POSITION"]);
      expect(prims[0].indices).toBeDefined();
    }
    expect([...kinds].sort()).toEqual(["core", "eye", "iron", "seam", "steel"]);
    expect(byName.has("M_neck_eye")).toBe(true);
    expect(byName.has("M_chest_core")).toBe(true);
    // Both hands and feet are there, as separate left and right parts.
    for (const joint of ["wristL", "wristR", "kneeL", "kneeR"]) {
      expect(byName.has(`M_${joint}_steel`), joint).toBe(true);
    }
  });

  it("stays within the triangle budget", () => {
    const triangles = doc.meshes
      .flatMap((m) => m.primitives)
      .reduce((sum, p) => sum + doc.accessors[p.indices].count / 3, 0);
    expect(triangles).toBeGreaterThan(30_000);
    expect(triangles).toBeLessThanOrEqual(60_000);
  });

  it("stands on the ground at the procedural robot's height (2.31 m at 1.885 m to the neck)", () => {
    const worldOffset = (index) => {
      const out = [0, 0, 0];
      for (let i = parentOf.get(index); i !== undefined; i = parentOf.get(i)) {
        (nodes[i].translation ?? [0, 0, 0]).forEach((v, k) => (out[k] += v));
      }
      return out;
    };
    let lo = Infinity;
    let hi = -Infinity;
    let wide = 0;
    nodes.forEach((node, index) => {
      if (node.mesh === undefined) return;
      const acc = doc.accessors[doc.meshes[node.mesh].primitives[0].attributes.POSITION];
      const base = worldOffset(index);
      const t = node.translation ?? [0, 0, 0];
      const s = node.scale ?? [1, 1, 1];
      const y = (k) => base[1] + t[1] + s[1] * denormalize(acc, acc[k][1]);
      lo = Math.min(lo, y("min"));
      hi = Math.max(hi, y("max"));
      for (const k of ["min", "max"]) {
        wide = Math.max(wide, Math.abs(base[0] + t[0] + s[0] * denormalize(acc, acc[k][0])));
      }
    });
    expect(lo).toBeCloseTo(0, 2);
    expect(hi).toBeCloseTo((2.31 * 1.15) / 1.885, 2);
    expect(wide).toBeLessThan(0.45);
  });

  it("names the requested PBR materials", () => {
    const mats = new Map(doc.materials.map((m) => [m.name, m]));
    const steel = mats.get("Ultron_Primary_Steel").pbrMetallicRoughness;
    expect(steel.metallicFactor).toBeCloseTo(0.95, 6);
    expect(steel.roughnessFactor).toBeCloseTo(0.28, 6);
    const iron = mats.get("Ultron_Underframe_Iron").pbrMetallicRoughness;
    expect(iron.metallicFactor).toBeCloseTo(0.8, 6);
    expect(iron.roughnessFactor).toBeCloseTo(0.5, 6);
    const crimson = mats.get("Ultron_Active_Crimson");
    expect(crimson.emissiveFactor).toEqual([1, 0, 0]);
    expect(crimson.extensions.KHR_materials_emissive_strength.emissiveStrength).toBe(12);
  });
});
