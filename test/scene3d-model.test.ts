// @ts-nocheck
import { describe, expect, it } from "vitest";
import {
  CAMERA_LABELS,
  CAMERA_MODES,
  CELL,
  ISLAND_SIZE,
  ROBOT_HEIGHT,
  SHAPE_KEYS,
  buildingWorld,
  cameraPreset,
  extraFloors,
  facingYaw,
  footprintFor,
  gridToWorld,
  lerpAngle,
  neighborhoodPlacement,
  nextCameraMode,
  nightTarget,
  pathCells,
  robotPose,
  seedOf,
  shapeKey3d,
  standPoint,
  zoomPercent,
} from "../public/scene3d-model.mjs";

describe("scene3d-model geometry & placement", () => {
  it("exports valid world dimensions and all 12 building shapes including machine", () => {
    expect(CELL).toBe(2);
    expect(ISLAND_SIZE).toBe(22);
    expect(ROBOT_HEIGHT).toBeGreaterThan(1);
    expect(SHAPE_KEYS).toContain("machine");
    expect(SHAPE_KEYS).toHaveLength(12);
    expect(shapeKey3d("machine")).toBe("machine");
    expect(shapeKey3d({ id: "feat_mail", shape: "machine" })).toBe("machine");
    expect(shapeKey3d({ shape: "unknown" })).toBe("workshop");

    const fp = footprintFor("machine");
    expect(fp.w).toBeGreaterThan(0);
    expect(fp.radius).toBeGreaterThan(0);
  });

  it("computes extraFloors monotonically capped at 3", () => {
    expect(extraFloors(0)).toBe(0);
    expect(extraFloors(-2)).toBe(0);
    expect(extraFloors(1)).toBe(1);
    expect(extraFloors(4)).toBe(2);
    expect(extraFloors(9)).toBe(3);
    expect(extraFloors(40)).toBe(3);
  });

  it("places single and multi-village islands centered around origin with connecting roads", () => {
    const single = neighborhoodPlacement([{ id: "main" }]);
    expect(single.islands).toHaveLength(1);
    expect(single.roads).toHaveLength(0);
    expect(single.islands[0].cx).toBeCloseTo(0, 6);
    expect(single.islands[0].cz).toBeCloseTo(0, 6);

    const multi = neighborhoodPlacement([{ id: "a" }, { id: "b" }, { id: "c" }]);
    expect(multi.islands).toHaveLength(3);
    expect(multi.roads.length).toBeGreaterThanOrEqual(2);
    for (const r of multi.roads) {
      expect(["x", "z"]).toContain(r.axis);
    }
    expect(multi.bounds.radius).toBeGreaterThan(ISLAND_SIZE / 2);
  });

  it("pushes robot stand points radially outside building footprints", () => {
    const b = buildingWorld("workshop");
    const obstacles = [{ x: b.x, z: b.z, radius: 1.5 }];
    const pushed = standPoint({ x: b.x, z: b.z }, obstacles, 0.55);
    expect(Math.hypot(pushed.x - b.x, pushed.z - b.z)).toBeGreaterThanOrEqual(2.04);

    const g = gridToWorld(1, 2);
    expect(g).toEqual({ x: 2, z: 4 });
  });

  it("builds cobblestone paths and computes facing angles cleanly", () => {
    const cells = pathCells([{ id: "workshop" }, { id: "guard_tower" }, { id: "bridge" }]);
    expect(cells.length).toBeGreaterThan(2);
    expect(facingYaw(0, 0, 1.2)).toBe(1.2);
    expect(facingYaw(1, 0, 0)).toBeCloseTo(Math.PI / 2, 5);
    expect(lerpAngle(0, Math.PI * 1.9, 0.5)).toBeLessThan(0);
  });
});

describe("scene3d-model camera presets & articulated robot poses", () => {
  const bounds = { cx: 0, cz: 0, width: 22, depth: 22, radius: 15.5 };

  it("provides finite presets for all camera modes and cycles modes cleanly", () => {
    expect(CAMERA_MODES).toEqual(["orbit", "top", "street", "follow", "cinematic"]);
    for (const m of CAMERA_MODES) {
      expect(CAMERA_LABELS[m]).toBeTruthy();
      const p = cameraPreset(m, bounds, { azimuth: Math.PI / 4, aspect: 1.6 });
      for (const n of [...p.target, ...p.position, p.distance, p.fitDistance]) {
        expect(Number.isFinite(n)).toBe(true);
      }
      expect(p.distance).toBeGreaterThan(0);
    }
    expect(zoomPercent(40, 20)).toBe(200);
    expect(nextCameraMode("orbit")).toBe("top");
    expect(nextCameraMode("cinematic")).toBe("orbit");
  });

  it("computes deterministic, opposite-swing walking poses and distinct working tool poses", () => {
    const walk = robotPose({ walking: true, status: "working", topic: "mechanic" }, 0.12, 0);
    expect(walk.mode).toBe("walk");
    expect(walk.hipL).toBeCloseTo(-walk.hipR, 6);
    expect(walk.shoulderL).toBeCloseTo(-walk.shoulderR, 6);
    expect(Math.sign(walk.shoulderL)).not.toBe(Math.sign(walk.hipL));

    const wait = robotPose({ status: "waiting" }, 1.2);
    const done = robotPose({ status: "done" }, 1.2);
    const idle = robotPose({ status: "idle" }, 1.2);
    expect(wait.mode).toBe("wait");
    expect(done.mode).toBe("done");
    expect(idle.mode).toBe("idle");

    for (const topic of ["mechanic", "security", "designer", "tester", "ai", "devops", "writer"]) {
      const work = robotPose({ walking: false, status: "working", topic }, 0.7, 0.3);
      expect(work.mode).toBe("work");
      for (const [k, val] of Object.entries(work)) {
        if (k === "mode") continue;
        expect(Number.isFinite(val)).toBe(true);
      }
    }

    expect(seedOf("bot-a")).toBe(seedOf("bot-a"));
    expect(seedOf("bot-a")).not.toBe(seedOf("bot-b"));
    expect(nightTarget("night")).toBe(1);
    expect(nightTarget("day")).toBe(0);
  });
});
