// @ts-nocheck
import { describe, expect, it } from "vitest";
import {
  CAMERA_LABELS,
  CAMERA_MODES,
  CELL,
  EMOTES,
  EMOTE_LABELS,
  HOP_MIN_DIST,
  ISLAND_SIZE,
  ROBOT_ACTIONS,
  ROBOT_HEIGHT,
  SHAPE_KEYS,
  WALK_SPEED,
  actionWeight,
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
  planTrip,
  robotPose,
  seedOf,
  shapeKey3d,
  standPoint,
  tripPoint,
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
    expect(CAMERA_MODES).toEqual(["orbit", "top", "street", "pano", "follow", "cinematic"]);
    expect(CAMERA_LABELS.pano).toBe("360° View");
    expect(nextCameraMode("street")).toBe("pano");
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

  it("gives blocked androids their own frustrated pose and idle ones a breathing rhythm", () => {
    const blocked = robotPose({ status: "blocked" }, 2);
    expect(blocked.mode).toBe("blocked");
    expect(blocked.shoulderR).toBeLessThan(-1.5);
    expect(robotPose({ status: "stuck" }, 2).mode).toBe("blocked");
    const a = robotPose({ status: "idle" }, 0.1);
    const b = robotPose({ status: "idle" }, 1.1);
    expect(a.shoulderLz).not.toBeCloseTo(b.shoulderLz, 4);
    const run = robotPose({ walking: true, pace: 1.8 }, 0.12);
    const walk = robotPose({ walking: true }, 0.12);
    expect(Math.abs(run.elbowL)).toBeGreaterThan(Math.abs(walk.elbowL));
  });
});

describe("scene3d-model travel: walks and jet hops", () => {
  const tower = { x: 5, z: 0, radius: 1.2, top: 7.5 };

  it("walks short trips and jet-hops long ones over the tallest building in the way", () => {
    expect(planTrip({ x: 0, z: 0 }, { x: 0, z: 0 })).toBeNull();
    const walk = planTrip({ x: 0, z: 0 }, { x: 3, z: 0 });
    expect(walk.kind).toBe("walk");
    expect(walk.dur).toBeCloseTo(3 / WALK_SPEED, 6);
    const hop = planTrip({ x: 0, z: 0 }, { x: 10, z: 0 }, [tower]);
    expect(hop.kind).toBe("hop");
    expect(hop.dist).toBeGreaterThanOrEqual(HOP_MIN_DIST);
    expect(hop.peak).toBeGreaterThan(tower.top);
    const clearHop = planTrip({ x: 0, z: 0 }, { x: 10, z: 0 }, [{ ...tower, z: 8 }]);
    expect(clearHop.peak).toBeLessThan(tower.top);
    const onSpot = planTrip({ x: 2, z: 2 }, { x: 2, z: 2 }, [], { hop: 3 });
    expect(onSpot.kind).toBe("hop");
    expect(onSpot.peak).toBe(3);
  });

  it("crouches, arcs through the air with thrusters, then lands exactly on target", () => {
    const hop = planTrip({ x: 0, z: 0 }, { x: 12, z: 4 });
    const start = tripPoint(hop, 0.05);
    expect(start.phase).toBe("crouch");
    expect(start.x).toBe(0);
    const mid = tripPoint(hop, 0.5);
    expect(mid.phase).toBe("air");
    expect(mid.y).toBeGreaterThan(hop.peak * 0.9);
    expect(mid.thrust).toBeGreaterThan(0);
    const end = tripPoint(hop, 1);
    expect(end).toMatchObject({ x: 12, z: 4, y: 0, phase: "land" });
    const walk = planTrip({ x: 0, z: 0 }, { x: 2, z: 0 });
    expect(tripPoint(walk, 0.5).x).toBeCloseTo(1, 9);
    expect(tripPoint(walk, 0.5).phase).toBe("walk");
  });

  it("poses a flying android with tucked legs, swept arms, and lit thrusters", () => {
    const hop = planTrip({ x: 0, z: 0 }, { x: 12, z: 0 });
    const pose = robotPose({ status: "working" }, 1, 0, { travel: tripPoint(hop, 0.5) });
    expect(pose.mode).toBe("fly");
    expect(pose.thrust).toBeGreaterThan(0);
    expect(pose.shoulderL).toBeGreaterThan(0);
    const crouch = robotPose({ status: "idle" }, 1, 0, { travel: tripPoint(hop, 0.1) });
    expect(crouch.kneeL).toBeGreaterThan(0.6);
    expect(crouch.bob).toBeLessThan(0);
  });
});

describe("scene3d-model actions and emotes", () => {
  it("lists every emote with a label and a known action or the hop", () => {
    for (const e of EMOTES) {
      expect(EMOTE_LABELS[e]).toBeTruthy();
      expect(e === "hop" || Object.hasOwn(ROBOT_ACTIONS, e)).toBe(true);
    }
    for (const a of Object.values(ROBOT_ACTIONS)) expect(a.dur).toBeGreaterThan(0.5);
  });

  it("eases actions in and out", () => {
    expect(actionWeight(0)).toBe(0);
    expect(actionWeight(1)).toBe(0);
    expect(actionWeight(0.5)).toBe(1);
    expect(actionWeight(0.05)).toBeGreaterThan(0);
    expect(actionWeight(0.05)).toBeLessThan(1);
  });

  it("raises both arms to celebrate, one to wave, and reaches out to transmit", () => {
    const base = robotPose({ status: "idle" }, 1);
    const cheer = robotPose({ status: "idle" }, 1, 0, { action: { name: "celebrate", u: 0.5 } });
    expect(cheer.shoulderL).toBeLessThan(-2);
    expect(cheer.shoulderR).toBeLessThan(-2);
    const wave = robotPose({ status: "idle" }, 1, 0, { action: { name: "wave", u: 0.5 } });
    expect(wave.shoulderR).toBeLessThan(-2);
    expect(wave.shoulderL).toBeCloseTo(base.shoulderL, 6);
    const talk = robotPose({ status: "working", topic: "writer" }, 1, 0, {
      action: { name: "transmit", u: 0.5 },
      look: { yaw: 0.8 },
    });
    expect(talk.palm).toBeGreaterThan(0);
    expect(talk.headYaw).toBeGreaterThan(0.3);
    for (const [k, val] of Object.entries(talk)) {
      if (k === "mode") continue;
      expect(Number.isFinite(val)).toBe(true);
    }
  });

  it("kneels dark then rises with lit eyes when spawning, and flares on power-up", () => {
    const early = robotPose({ status: "idle" }, 1, 0, { action: { name: "spawn", u: 0.2 } });
    const late = robotPose({ status: "idle" }, 1, 0, { action: { name: "spawn", u: 0.95 } });
    expect(early.eye).toBe(0);
    expect(early.kneeL).toBeGreaterThan(1);
    expect(late.eye).toBeGreaterThan(0.9);
    expect(late.kneeL).toBeLessThan(0.2);
    const burst = robotPose({ status: "idle" }, 1, 0, { action: { name: "powerup", u: 0.75 } });
    expect(burst.core).toBeGreaterThan(1.4);
    expect(burst.thrust).toBeGreaterThan(0);
  });

  it("turns an idle head toward a nearby camera, within neck limits", () => {
    const pose = robotPose({ status: "idle" }, 0, 0, { look: { yaw: 3, pitch: -2, weight: 1 } });
    expect(pose.headYaw).toBeCloseTo(1.1, 6);
    expect(pose.headPitch).toBeCloseTo(-0.5, 6);
    const busy = robotPose({ status: "working", topic: "ai" }, 0, 0, { look: { yaw: 1 } });
    expect(busy.headYaw).toBeCloseTo(robotPose({ status: "working", topic: "ai" }, 0).headYaw, 9);
  });
});
