// @ts-nocheck
import { describe, expect, it } from "vitest";
import { STREAM_ROW, TILES } from "../public/layout.mjs";
import {
  clampFov,
  clampPitch,
  compassHeading,
  dragLook,
  forwardTarget,
  fromMinimap,
  horizontalFov,
  lookDir,
  minimapFit,
  nearestNode,
  nearestPlace,
  normalizeYaw,
  onGround,
  PANO_EYE,
  PANO_FOV,
  PANO_PITCH,
  panoZoomPercent,
  pathLength,
  pathPoint,
  routePath,
  segmentClear,
  segmentOnGround,
  sightClear,
  streetChevrons,
  streetGraph,
  toMinimap,
  viewCone,
  walkablePoint,
  walkStreet,
  yawPitchTo,
  zoomFov,
} from "../public/pano-model.mjs";
import {
  CELL,
  ISLAND_SIZE,
  footprintFor,
  neighborhoodPlacement,
  pathCells,
} from "../public/scene3d-model.mjs";

/** A canonical village laid out the way the 3D scene builds it (bridge excluded from obstacles). */
function villageWorld(ids = ["a"]) {
  const placement = neighborhoodPlacement(ids.map((id) => ({ id })));
  const buildings = Object.keys(TILES).map((id) => ({ id }));
  const islands = placement.islands.map((isl) => {
    const obstacles = buildings
      .filter((b) => b.id !== "bridge")
      .map((b) => {
        const t = TILES[b.id];
        const fp = footprintFor(b);
        return {
          x: isl.x0 + (t.col + 0.5) * CELL,
          z: isl.z0 + (t.row + 0.5) * CELL,
          radius: fp.radius * 0.82,
          top: fp.h,
        };
      });
    return {
      id: isl.id,
      x0: isl.x0,
      z0: isl.z0,
      size: ISLAND_SIZE,
      cells: pathCells(buildings, TILES),
      stream: { z0: isl.z0 + STREAM_ROW * CELL, z1: isl.z0 + (STREAM_ROW + 1) * CELL },
      bridgeX: {
        x0: isl.x0 + TILES.bridge.col * CELL - 0.1,
        x1: isl.x0 + (TILES.bridge.col + 1) * CELL + 0.1,
      },
      obstacles,
    };
  });
  return { placement, world: { islands, roads: placement.roads } };
}

function reachable(graph, start) {
  const seen = new Set([start.key]);
  const queue = [start];
  while (queue.length) {
    const n = queue.shift();
    for (const k of n.links) {
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push(graph.get(k));
    }
  }
  return seen;
}

describe("pano-model look, zoom and compass", () => {
  it("clamps pitch and field of view, and reports zoom relative to the default FOV", () => {
    expect(PANO_EYE).toBeGreaterThan(1.3);
    expect(clampPitch(5)).toBe(PANO_PITCH.max);
    expect(clampPitch(-5)).toBe(PANO_PITCH.min);
    expect(clampPitch(Number.NaN)).toBe(0);
    expect(clampFov(500)).toBe(PANO_FOV.max);
    expect(clampFov(1)).toBe(PANO_FOV.min);
    expect(zoomFov(PANO_FOV.initial, 1.5)).toBeCloseTo(50, 6);
    expect(zoomFov(PANO_FOV.initial, 0)).toBe(PANO_FOV.initial);
    expect(panoZoomPercent(PANO_FOV.initial)).toBe(100);
    expect(panoZoomPercent(37.5)).toBe(200);
  });

  it("uses the three.js camera convention for look directions and inverts it", () => {
    const north = lookDir(0, 0);
    expect(north.x).toBeCloseTo(0, 9);
    expect(north.z).toBeCloseTo(-1, 9);
    const left = lookDir(Math.PI / 2, 0);
    expect(left.x).toBeCloseTo(-1, 9);
    expect(lookDir(0, Math.PI / 2).y).toBeCloseTo(1, 9);
    const from = { x: 1, y: 1.7, z: 2 };
    const d = lookDir(0.7, -0.2);
    const yp = yawPitchTo(from, { x: from.x + d.x, y: from.y + d.y, z: from.z + d.z });
    expect(yp.yaw).toBeCloseTo(0.7, 9);
    expect(yp.pitch).toBeCloseTo(-0.2, 9);
    expect(normalizeYaw(Math.PI * 3)).toBeCloseTo(Math.PI, 9);
    expect(normalizeYaw(-Math.PI * 1.5)).toBeCloseTo(Math.PI / 2, 9);
  });

  it("drags like Street View: right turns left, down tilts up, pitch stays clamped", () => {
    const v = { yaw: 0, pitch: 0, fov: 75 };
    const r = dragLook(v, 100, 0, 800);
    expect(r.yaw).toBeGreaterThan(0);
    const down = dragLook(v, 0, 120, 800);
    expect(down.pitch).toBeGreaterThan(0);
    expect(dragLook(v, 0, 100_000, 800).pitch).toBe(PANO_PITCH.max);
    // A zoomed-in view turns slower for the same drag.
    expect(dragLook({ ...v, fov: 30 }, 100, 0, 800).yaw).toBeLessThan(r.yaw);
  });

  it("reports compass headings clockwise from north", () => {
    expect(compassHeading(0)).toEqual({ deg: 0, label: "N" });
    expect(compassHeading(-Math.PI / 2)).toEqual({ deg: 90, label: "E" });
    expect(compassHeading(Math.PI)).toEqual({ deg: 180, label: "S" });
    expect(compassHeading(Math.PI / 2)).toEqual({ deg: 270, label: "W" });
    expect(compassHeading(-Math.PI / 4).label).toBe("NE");
  });

  it("builds a symmetric view wedge that widens with the aspect ratio", () => {
    const cone = viewCone(0, 75, 1.6);
    expect(cone.center.z).toBeCloseTo(-1, 9);
    expect(cone.left.x).toBeCloseTo(-cone.right.x, 9);
    expect(horizontalFov(75, 2)).toBeGreaterThan(horizontalFov(75, 1));
    expect(cone.half).toBeLessThan(Math.PI / 2);
  });
});

describe("pano-model walkable ground and street navigation", () => {
  it("keeps the viewer out of buildings and the stream, allows bridges, rejects the sea", () => {
    const { world } = villageWorld();
    const isl = world.islands[0];
    const tower = isl.obstacles[0];
    const p = walkablePoint({ x: tower.x, z: tower.z }, world);
    expect(p).toBeTruthy();
    expect(Math.hypot(p.x - tower.x, p.z - tower.z)).toBeGreaterThanOrEqual(tower.radius + 0.44);

    const midStream = (isl.stream.z0 + isl.stream.z1) / 2;
    const wet = walkablePoint({ x: isl.x0 + 1.5, z: midStream }, world);
    expect(wet.z < isl.stream.z0 || wet.z > isl.stream.z1).toBe(true);

    const onBridge = walkablePoint(
      { x: (isl.bridgeX.x0 + isl.bridgeX.x1) / 2, z: midStream },
      world,
    );
    expect(onBridge.y).toBeGreaterThan(0);
    expect(walkablePoint({ x: 500, z: 500 }, world)).toBeNull();
    expect(walkablePoint({ x: Number.NaN, z: 0 }, world)).toBeNull();
  });

  it("links every free cell of a village into one network around the fountain and over the bridge", () => {
    const { world } = villageWorld();
    const graph = streetGraph(world.islands, world.roads);
    expect(graph.size).toBeGreaterThan(60);
    for (const n of graph.values()) {
      for (const o of world.islands[0].obstacles) {
        expect(Math.hypot(n.x - o.x, n.z - o.z)).toBeGreaterThan(o.radius + 0.3);
      }
    }
    const first = graph.values().next().value;
    expect(reachable(graph, first).size).toBe(graph.size);
    expect([...graph.values()].some((n) => n.street)).toBe(true);
  });

  it("joins neighbour villages through their bridge", () => {
    const { world } = villageWorld(["a", "b"]);
    const graph = streetGraph(world.islands, world.roads);
    const a = nearestNode(graph, { x: world.islands[0].x0 + 3, z: world.islands[0].z0 + 3 });
    const b = nearestNode(graph, { x: world.islands[1].x0 + 3, z: world.islands[1].z0 + 3 });
    expect(a.island).toBe("a");
    expect(b.island).toBe("b");
    expect(reachable(graph, a).has(b.key)).toBe(true);
    const bridgeNode = [...graph.values()].find((n) => n.island === null);
    expect(bridgeNode).toBeTruthy();
    expect(walkablePoint(bridgeNode, world)).toBeTruthy();
  });

  it("shows chevrons along streets, walks straight on, and steps forward on open grass", () => {
    const { world } = villageWorld();
    const graph = streetGraph(world.islands, world.roads);
    const street = [...graph.values()].find(
      (n) => n.street && streetChevrons(graph, n).length >= 2,
    );
    expect(street).toBeTruthy();
    const chev = streetChevrons(graph, street);
    for (const c of chev) expect(Math.hypot(c.dx, c.dz)).toBeCloseTo(1, 9);
    const dest = walkStreet(graph, street, chev[0].dx, chev[0].dz, { maxSteps: 2 });
    expect(dest).toBeTruthy();
    expect(dest.key).not.toBe(street.key);
    expect(walkStreet(graph, street, 0, 0)).toBeNull();

    const isl = world.islands[0];
    const start = { x: isl.x0 + 2.4, z: isl.z0 + 15 };
    const ahead = forwardTarget(graph, world, start, -Math.PI / 2); // facing east
    expect(ahead).toBeTruthy();
    expect(ahead.x).toBeGreaterThan(start.x);
    const back = forwardTarget(graph, world, start, -Math.PI / 2, -1);
    expect(back === null || back.x < start.x).toBe(true);
  });
});

describe("pano-model walking routes", () => {
  it("walks straight when the way is clear and around buildings when it is not", () => {
    const { world } = villageWorld();
    const graph = streetGraph(world.islands, world.roads);
    const isl = world.islands[0];
    const obstacles = isl.obstacles;
    // Open grass along the south edge: a straight line.
    const a = { x: isl.x0 + 1.2, z: isl.z0 + 21 };
    const b = { x: isl.x0 + 5.2, z: isl.z0 + 21 };
    expect(segmentClear(a, b, obstacles)).toBe(true);
    expect(routePath(graph, a, b, obstacles)).toEqual([a, b]);
    // Across a building: the route bends around it and every leg stays clear of footprints.
    const o = obstacles.reduce((big, x) => (x.radius > big.radius ? x : big));
    const from = walkablePoint({ x: o.x - o.radius - 1.2, z: o.z }, world);
    const to = walkablePoint({ x: o.x + o.radius + 1.2, z: o.z }, world);
    expect(segmentClear(from, to, obstacles)).toBe(false);
    const route = routePath(graph, from, to, obstacles);
    expect(route.length).toBeGreaterThan(2);
    expect(route[0]).toEqual({ x: from.x, z: from.z });
    expect(route.at(-1)).toEqual({ x: to.x, z: to.z });
    for (let i = 2; i < route.length - 1; i += 1) {
      expect(segmentClear(route[i - 1], route[i], obstacles, 0.05)).toBe(true);
    }
  });

  it("keeps routes out of the stream (except over the bridge) and off the sea", () => {
    const wade = villageWorld(["a"]).world;
    const w0 = wade.islands[0];
    const mid = (w0.bridgeX.x0 + w0.bridgeX.x1) / 2;
    const n = w0.stream.z0 - 1;
    const sth = w0.stream.z1 + 1;
    expect(segmentOnGround({ x: mid, z: n }, { x: mid, z: sth }, wade)).toBe(true);
    expect(segmentOnGround({ x: w0.x0 + 2, z: n }, { x: w0.x0 + 2, z: sth }, wade)).toBe(false);
    expect(segmentOnGround({ x: mid - 2.5, z: n }, { x: mid + 2.5, z: sth }, wade)).toBe(false);
    const { world } = villageWorld(["a", "b"]);
    const isl = world.islands[0];
    const obstacles = isl.obstacles;
    const graph = streetGraph(world.islands, world.roads);
    const north = { x: isl.x0 + 3, z: isl.stream.z0 - 1.2 };
    const south = { x: isl.x0 + 3, z: isl.stream.z1 + 1.2 };
    const route = routePath(graph, north, south, obstacles, world);
    expect(route.length).toBeGreaterThan(2);
    // Every leg crosses the stream only between the bridge rails.
    for (let i = 1; i < route.length; i += 1) {
      const [p, q] = [route[i - 1], route[i]];
      if ((p.z - isl.stream.z0) * (q.z - isl.stream.z0) < 0) {
        const t = (isl.stream.z0 - p.z) / (q.z - p.z);
        const x = p.x + (q.x - p.x) * t;
        expect(x).toBeGreaterThan(isl.bridgeX.x0 - 0.2);
        expect(x).toBeLessThan(isl.bridgeX.x1 + 0.2);
      }
    }
    // Between neighbours: over the bridge, never straight across the sea.
    const other = world.islands[1];
    expect(onGround({ x: isl.x0 + 1, z: isl.z0 + 1 }, world)).toBe(true);
    expect(onGround({ x: -500, z: 0 }, world)).toBe(false);
    const a = { x: isl.x0 + isl.size - 1, z: isl.z0 + 1 };
    const b = { x: other.x0 + 1, z: other.z0 + other.size - 1 };
    expect(segmentOnGround(a, b, world)).toBe(false);
    const hop = routePath(graph, a, b, obstacles, world);
    for (let i = 1; i < hop.length; i += 1)
      expect(segmentOnGround(hop[i - 1], hop[i], world)).toBe(true);
  });

  it("samples points along a route by distance and interpolates extra fields", () => {
    const pts = [
      { x: 0, y: 0, z: 0 },
      { x: 3, y: 0.3, z: 0 },
      { x: 3, y: 0.3, z: 4 },
    ];
    expect(pathLength(pts)).toBeCloseTo(7, 9);
    const start = pathPoint(pts, 0);
    expect(start).toMatchObject({ x: 0, z: 0, dx: 1, dz: 0, index: 0 });
    const mid = pathPoint(pts, 1.5 / 7);
    expect(mid.x).toBeCloseTo(1.5, 9);
    expect(mid.y).toBeCloseTo(0.15, 9);
    const turn = pathPoint(pts, 5 / 7);
    expect(turn).toMatchObject({ x: 3, dx: 0, dz: 1, index: 1 });
    expect(turn.z).toBeCloseTo(2, 9);
    expect(pathPoint(pts, 2)).toMatchObject({ x: 3, z: 4 });
    expect(pathPoint([], 0.5)).toMatchObject({ x: 0, z: 0 });
  });
});

describe("pano-model sight lines", () => {
  const tree = { x: 5, z: 0, radius: 0.5, top: 2.2 };
  it("lets a raised camera look over a tree but not through it", () => {
    const robot = { x: 10, y: 1, z: 0 };
    expect(sightClear({ x: 0, y: 1.6, z: 0 }, robot, [tree], 0)).toBe(false);
    expect(sightClear({ x: 0, y: 6, z: 0 }, robot, [tree], 0)).toBe(true);
    // The canopy margin (`rise`) and footprint padding make the same view count as blocked.
    expect(sightClear({ x: 0, y: 6, z: 0 }, robot, [tree], 0.5, 1.5)).toBe(false);
    expect(sightClear({ x: 0, y: 1.6, z: 3 }, { x: 10, y: 1, z: 3 }, [tree], 0.5)).toBe(true);
  });

  it("treats obstacles without a height as walls and handles a zero-length segment", () => {
    const wall = { x: 5, z: 0, radius: 0.5 };
    expect(sightClear({ x: 0, y: 30, z: 0 }, { x: 10, y: 30, z: 0 }, [wall], 0)).toBe(false);
    expect(sightClear({ x: 5, y: 1, z: 0 }, { x: 5, y: 1, z: 0 }, [tree], 0)).toBe(false);
    expect(sightClear({ x: 9, y: 1, z: 9 }, { x: 9, y: 1, z: 9 }, [tree], 0)).toBe(true);
    expect(sightClear({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 }, [])).toBe(true);
  });
});

describe("pano-model minimap and places", () => {
  it("fits the world north-up and round-trips minimap coordinates", () => {
    const { placement } = villageWorld(["a", "b"]);
    const fit = minimapFit(placement.bounds, 200, 140, 8);
    const corner = toMinimap(placement.islands[0].x0, placement.islands[0].z0, fit);
    expect(corner.x).toBeGreaterThanOrEqual(7.9);
    expect(corner.y).toBeGreaterThanOrEqual(0);
    const back = fromMinimap(corner.x, corner.y, fit);
    expect(back.x).toBeCloseTo(placement.islands[0].x0, 9);
    expect(back.z).toBeCloseTo(placement.islands[0].z0, 9);
    const north = toMinimap(0, -10, fit);
    const south = toMinimap(0, 10, fit);
    expect(north.y).toBeLessThan(south.y);
  });

  it("names the closest place within reach only", () => {
    const places = [
      { name: "Town Square", x: 0, z: 0 },
      { name: "Vault", x: 8, z: 8 },
    ];
    expect(nearestPlace({ x: 1, z: 1 }, places).name).toBe("Town Square");
    expect(nearestPlace({ x: 7, z: 7.5 }, places).name).toBe("Vault");
    expect(nearestPlace({ x: 40, z: 40 }, places)).toBeNull();
  });
});
