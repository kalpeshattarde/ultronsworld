import { describe, expect, it } from "vitest";
import {
  GRID_SIZE,
  GRID_SIZES,
  GROWTH_STEPS,
  RING_LANDMARKS,
  STREAM_ROW,
  TILES,
  boardFor,
  boardPaths,
  boardSize,
  gridBounds,
  layoutNeighborhood,
  layoutTiles,
  ringLandmarks,
  ringOf,
  ringTerrain,
  villageGridSize,
} from "../public/layout.mjs";
import {
  CELL,
  ISLAND_SIZE,
  neighborhoodPlacement,
  onIsland,
  pathCells,
} from "../public/scene3d-model.mjs";
import { streetGraph } from "../public/pano-model.mjs";

const SPECIALS = [{ id: "gatehouse" }, { id: "proving_ground" }, { id: "town_square" }];
const custom = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `area_${i}` }));
const key = (t: { col: number; row: number }) => `${t.col},${t.row}`;
const cheb = (a: { col: number; row: number }, b: { col: number; row: number }) =>
  Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));

describe("village grid sizes", () => {
  it("grows in 2-cell rings round the town square: 9, 13, 17, 21", () => {
    expect(GRID_SIZES).toEqual([9, 13, 17, 21]);
    expect(gridBounds(9)).toMatchObject({ size: 9, min: 1, max: 9, lo: 0, hi: 10, cells: 11 });
    expect(gridBounds(13)).toMatchObject({ min: -1, max: 11, lo: -2, hi: 12, cells: 15 });
    expect(gridBounds(17)).toMatchObject({ min: -3, max: 13, lo: -4, hi: 14, cells: 19 });
    expect(gridBounds(21)).toMatchObject({ min: -5, max: 15, lo: -6, hi: 16, cells: 23 });
    for (const size of GRID_SIZES) {
      const b = gridBounds(size);
      // Every board shares the canonical centre, so buildings never move as it grows.
      expect((b.lo + b.hi + 1) / 2).toBe(GRID_SIZE / 2);
    }
    // The compact board plus its rim is the canonical 11x11 frame the village always had.
    expect(gridBounds(9).cells).toBe(GRID_SIZE);
  });

  it("snaps any requested size to an allowed board", () => {
    expect(boardSize(0)).toBe(9);
    expect(boardSize(undefined)).toBe(9);
    expect(boardSize(11)).toBe(13);
    expect(boardSize(13)).toBe(13);
    expect(boardSize(18)).toBe(21);
    expect(boardSize(99)).toBe(21);
    expect(boardSize("17")).toBe(17);
  });

  it("fits every canonical building on the compact board, the gate in its rim", () => {
    for (const tile of Object.values(TILES)) expect(boardFor(tile)).toBe(9);
    expect(villageGridSize({ tiles: TILES })).toBe(9);
    expect(villageGridSize({ tiles: layoutTiles(SPECIALS) })).toBe(9);
    expect(ringOf(TILES.gatehouse.col, TILES.gatehouse.row)).toBe(0);
    expect(ringOf(5, -1)).toBe(1);
    expect(ringOf(-3, 5)).toBe(2);
    expect(ringOf(15, 15)).toBe(3);
  });

  it("expands as tracked files and feature folders grow", () => {
    const tiles = layoutTiles(SPECIALS);
    const at = (growth: object) => villageGridSize({ tiles, growth });
    expect(at({ files: 0, features: 0 })).toBe(9);
    expect(at({ files: 149, features: 2 })).toBe(9);
    expect(at({ files: 150, features: 0 })).toBe(13);
    expect(at({ files: 10, features: 3 })).toBe(13);
    expect(at({ files: 600, features: 0 })).toBe(17);
    expect(at({ files: 0, features: 5 })).toBe(17);
    expect(at({ files: 2000, features: 0 })).toBe(21);
    expect(at({ files: 0, features: 7 })).toBe(21);
    // A scan that hit the file cap is a huge project.
    expect(at({ files: 40, features: 0, truncated: true })).toBe(21);
    expect(GROWTH_STEPS.map((s) => s.size)).toEqual([13, 17, 21]);
  });

  it("never shrinks below the size the browser has already shown", () => {
    const tiles = layoutTiles(SPECIALS);
    expect(villageGridSize({ tiles, growth: { files: 5 }, min: 17 })).toBe(17);
    expect(villageGridSize({ tiles, growth: { files: 900 }, min: 13 })).toBe(17);
    expect(villageGridSize({ tiles: null, growth: null })).toBe(9);
  });
});

describe("building slots as the village grows", () => {
  it("keeps every existing building tile fixed when more buildings arrive", () => {
    const all = [...SPECIALS, { id: "workshop" }, { id: "vault" }, ...custom(90)];
    let prev = layoutTiles(all.slice(0, 1));
    for (let n = 2; n <= all.length; n += 1) {
      const next = layoutTiles(all.slice(0, n));
      for (const [id, tile] of Object.entries(prev)) expect(next[id]).toEqual(tile);
      prev = next;
    }
    for (const id of Object.keys(TILES)) {
      if (Object.hasOwn(prev, id)) expect(prev[id]).toEqual(TILES[id as keyof typeof TILES]);
    }
  });

  it("fills the 9x9 clearing first, then one ring at a time", () => {
    const sizeFor = (n: number) =>
      villageGridSize({ tiles: layoutTiles([...SPECIALS, ...custom(n)]) });
    expect(sizeFor(13)).toBe(9);
    expect(sizeFor(14)).toBe(13);
    expect(sizeFor(29)).toBe(13);
    expect(sizeFor(30)).toBe(17);
    expect(sizeFor(55)).toBe(17);
    expect(sizeFor(56)).toBe(21);
  });

  it("spaces ring slots a clear cell apart, off the stream, avenues and landmarks", () => {
    const tiles = layoutTiles([...SPECIALS, ...custom(85)]);
    const cells = Object.values(tiles);
    expect(new Set(cells.map(key)).size).toBe(cells.length);
    const ring = cells.filter((t) => ringOf(t.col, t.row) > 1);
    expect(ring.length).toBeGreaterThan(30);
    const outer = gridBounds(21);
    for (const t of ring) {
      expect(t.row).not.toBe(STREAM_ROW);
      expect(t.col === 5 || t.row === 5).toBe(false);
      expect(t.col >= outer.min && t.col <= outer.max).toBe(true);
      expect(t.row >= outer.min && t.row <= outer.max).toBe(true);
      for (const lm of RING_LANDMARKS) expect(cheb(t, lm)).toBeGreaterThanOrEqual(2);
      for (const o of cells) if (o !== t) expect(cheb(t, o)).toBeGreaterThanOrEqual(2);
    }
  });

  it("spreads a new ring's first buildings round the village", () => {
    const tiles = layoutTiles([...SPECIALS, ...custom(34)]);
    const ring2 = Object.values(tiles).filter((t) => ringOf(t.col, t.row) === 2);
    expect(ring2.length).toBeGreaterThanOrEqual(4);
    const sides = new Set(
      ring2.slice(0, 4).map((t) => {
        const dc = t.col - 5;
        const dr = t.row - 5;
        return Math.abs(dc) >= Math.abs(dr) ? (dc > 0 ? "E" : "W") : dr > 0 ? "S" : "N";
      }),
    );
    expect(sides.size).toBeGreaterThanOrEqual(3);
  });
});

describe("growth rings: landmarks, pathways and terrain", () => {
  it("raises a pair of landmarks in the corners of each new ring", () => {
    expect(ringLandmarks(9)).toEqual([]);
    expect(ringLandmarks(13).map((l) => l.id)).toEqual(["wind_turbine", "water_tower"]);
    expect(ringLandmarks(17)).toHaveLength(4);
    expect(ringLandmarks(21)).toHaveLength(6);
    for (const lm of RING_LANDMARKS) {
      expect(boardFor(lm)).toBe(lm.board);
      expect(lm.row).not.toBe(STREAM_ROW);
      expect(lm.name).toMatch(/^[A-Z]/);
    }
  });

  it("extends both avenues to the clearing edge and lays lanes to the landmarks", () => {
    expect(boardPaths(9)).toEqual([]);
    const paths = new Set(boardPaths(13).map(key));
    for (const cell of ["5,-1", "5,11", "-1,5", "11,5", "0,-1", "10,11"]) {
      expect(paths.has(cell)).toBe(true);
    }
    for (const lm of ringLandmarks(13)) expect(paths.has(key(lm))).toBe(false);
    // The 3D village keeps only the bridge cell of the stream.
    const cells = pathCells([{ id: "town_square" }, { id: "bridge" }], TILES, 13);
    expect(cells.some((c) => c.row === STREAM_ROW && c.col !== TILES.bridge.col)).toBe(false);
    expect(cells.map(key)).toEqual(expect.arrayContaining(["5,-1", "11,5", "5,6"]));
    expect(pathCells([{ id: "town_square" }], TILES).map(key)).toEqual(["5,5"]);
  });

  it("adds farmland and meadows only in the grown rings, clear of slots and roads", () => {
    expect(ringTerrain(9)).toEqual([]);
    const t13 = ringTerrain(13);
    const t21 = ringTerrain(21);
    expect(t13.length).toBeGreaterThan(5);
    expect(t21.length).toBeGreaterThan(t13.length);
    expect(ringTerrain(21)).toEqual(t21);
    const slots = new Set(Object.values(layoutTiles([...SPECIALS, ...custom(85)])).map(key));
    for (const t of t21) {
      expect(["field", "meadow"]).toContain(t.kind);
      expect(ringOf(t.col, t.row)).toBeGreaterThanOrEqual(1);
      expect(t.row).not.toBe(STREAM_ROW);
      expect(t.col === 5 || t.row === 5).toBe(false);
      expect(slots.has(key(t))).toBe(false);
      expect(RING_LANDMARKS.some((l) => key(l) === key(t))).toBe(false);
    }
  });
});

describe("neighbour villages of different sizes", () => {
  it("keeps the compact neighbourhood exactly as it was", () => {
    const nh = layoutNeighborhood([{ id: "a" }, { id: "b" }, { id: "c" }]);
    expect(nh.span).toBe(2 * 13 - 2);
    expect(nh.islands.map((i) => [i.originCol, i.originRow, i.board])).toEqual([
      [0, 0, 9],
      [13, 0, 9],
      [0, 13, 9],
    ]);
    for (const road of nh.roads) expect(road.cells).toHaveLength(2);
    const single = neighborhoodPlacement([{ id: "main" }]).islands[0];
    expect(single).toMatchObject({ x0: -11, z0: -11, size: ISLAND_SIZE, cx: 0, cz: 0, board: 9 });
  });

  it("spaces islands for the largest board and runs roads edge to edge", () => {
    const nh = layoutNeighborhood([
      { id: "big", board: 21 },
      { id: "small" },
      { id: "mid", board: 13 },
    ]);
    const [big, small, mid] = nh.islands;
    expect(small.originCol - big.originCol).toBe(gridBounds(21).cells + 2);
    // Ground ranges never overlap.
    expect(big.originCol + big.hi).toBeLessThan(small.originCol + small.lo);
    expect(big.originRow + big.hi).toBeLessThan(mid.originRow + mid.lo);
    const east = nh.roads.find((r) => r.from === "big" && r.to === "small");
    expect(east?.cells[0]).toEqual({ col: big.originCol + big.hi + 1, row: big.originRow + 5 });
    expect(east?.cells.at(-1)).toEqual({ col: small.originCol + small.lo - 1, row: 5 });
    const south = nh.roads.find((r) => r.from === "big" && r.to === "mid");
    expect(south?.cells[0]).toEqual({ col: 5, row: big.originRow + big.hi + 1 });
    expect(south?.cells.at(-1)).toEqual({ col: 5, row: mid.originRow + mid.lo - 1 });
    expect(nh.span).toBe(gridBounds(21).cells + 2 + GRID_SIZE);
  });

  it("places grown islands in 3D round the same centre, bridges touching both shores", () => {
    const one = neighborhoodPlacement([{ id: "main", board: 21 }]).islands[0];
    expect(one).toMatchObject({ size: 46, cx: 0, cz: 0, minX: -23, maxX: 23, x0: -11 });
    expect(onIsland(one, 22.9, -22.9)).toBe(true);
    expect(onIsland(one, 23.4, 0)).toBe(false);
    expect(onIsland(one, 23.4, 0, 0.5)).toBe(true);

    const pl = neighborhoodPlacement([{ id: "a", board: 17 }, { id: "b" }]);
    const [a, b] = pl.islands;
    const road = pl.roads[0];
    expect(road.axis).toBe("x");
    expect(road.x1).toBeCloseTo(a.maxX, 9);
    expect(road.x2).toBeCloseTo(b.minX, 9);
    expect(a.cz).toBeCloseTo(b.cz, 9);
    expect(pl.bounds.width).toBeCloseTo(b.maxX - a.minX, 9);
    expect((a.minX + b.maxX) / 2).toBeCloseTo(0, 9);
  });

  it("gives the 360° view a street grid over the whole grown island", () => {
    const isl = neighborhoodPlacement([{ id: "main", board: 13 }]).islands[0];
    const n = isl.size / CELL;
    const graph = streetGraph([
      {
        id: "main",
        x0: isl.minX,
        z0: isl.minZ,
        size: isl.size,
        cells: [{ col: 5 - isl.loCell, row: -1 - isl.loCell }],
        stream: null,
        bridgeX: null,
        obstacles: [],
      },
    ]);
    expect(graph.size).toBe(n * n);
    const street = [...graph.values()].filter((node) => node.street);
    expect(street).toHaveLength(1);
    expect(street[0].x).toBeCloseTo(isl.x0 + 5.5 * CELL, 9);
    expect(street[0].z).toBeCloseTo(isl.z0 - 0.5 * CELL, 9);
  });
});
