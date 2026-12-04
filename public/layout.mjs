// Village grid that grows from a compact 9x9 clearing in 2-cell rings (13, 17, 21), 4-angle isometric &
// top-down projections, camera zoom/pan, and multi-village neighborhood layout.
/** The canonical 11x11 frame: a compact 9x9 clearing plus its 1-cell rim (cells 0..10). */
export const GRID_SIZE = 11;
export const STREAM_ROW = 6;
export const TILE_W = 60;
export const TILE_H = 30;
export const TOP_TILE = 44;
export const WORLD = Object.freeze({ minX: -360, minY: -165, width: 720, height: 525 });

/** Canonical tile positions on the 11x11 village for well-known building ids. */
export const TILES = Object.freeze({
  guard_tower: Object.freeze({ col: 1, row: 1 }),
  workshop: Object.freeze({ col: 5, row: 1 }),
  signal_post: Object.freeze({ col: 9, row: 1 }),
  archive: Object.freeze({ col: 1, row: 4 }),
  proving_ground: Object.freeze({ col: 5, row: 3 }),
  market_hall: Object.freeze({ col: 9, row: 4 }),
  town_square: Object.freeze({ col: 5, row: 5 }),
  bridge: Object.freeze({ col: 5, row: 6 }),
  vault: Object.freeze({ col: 1, row: 9 }),
  engine_house: Object.freeze({ col: 9, row: 9 }),
  gatehouse: Object.freeze({ col: 5, row: 10 }),
});

/** Clearing sizes a village grows through, smallest first. Each step adds a 2-cell ring. */
export const GRID_SIZES = Object.freeze([9, 13, 17, 21]);
/** Every board is centred on the town square's cell, so canonical tiles never move as it grows. */
export const GRID_CENTER = 5;
/** Wild ground (trees, rocks, the village gate) around the clearing, in cells. */
export const BOARD_RIM = 1;

/**
 * When a village outgrows its clearing. The largest step whose tracked source `files` or
 * feature-folder `features` threshold is reached sets the minimum board size.
 */
export const GROWTH_STEPS = Object.freeze([
  Object.freeze({ size: 13, files: 150, features: 3 }),
  Object.freeze({ size: 17, files: 600, features: 5 }),
  Object.freeze({ size: 21, files: 2000, features: 7 }),
]);

/** Snap a size to the smallest allowed board at or above it (9, 13, 17 or 21). */
export function boardSize(size) {
  const n = Number(size);
  if (!Number.isFinite(n)) return GRID_SIZES[0];
  return GRID_SIZES.find((s) => s >= n) ?? GRID_SIZES[GRID_SIZES.length - 1];
}

/**
 * Cell bounds of a board centred on the town square: the clearing spans `min..max`, and the
 * island's ground (clearing plus rim) spans `lo..hi`, `cells` wide. The 9x9 board is the
 * canonical 11x11 frame (ground 0..10).
 */
export function gridBounds(size = GRID_SIZES[0]) {
  const n = boardSize(size);
  const half = (n - 1) / 2;
  const min = GRID_CENTER - half;
  const max = GRID_CENTER + half;
  return Object.freeze({
    size: n,
    min,
    max,
    lo: min - BOARD_RIM,
    hi: max + BOARD_RIM,
    cells: n + 2 * BOARD_RIM,
  });
}

/** Landmarks raised in the corners of each new ring as a village grows (decoration only). */
export const RING_LANDMARKS = Object.freeze([
  Object.freeze({ id: "wind_turbine", name: "Wind Turbine", board: 13, col: -1, row: -1 }),
  Object.freeze({ id: "water_tower", name: "Water Tower", board: 13, col: 11, row: 11 }),
  Object.freeze({ id: "observatory", name: "Observatory", board: 17, col: 13, row: -3 }),
  Object.freeze({ id: "relay_mast", name: "Relay Mast", board: 17, col: -3, row: 13 }),
  Object.freeze({ id: "monument", name: "Founders' Monument", board: 21, col: -5, row: -5 }),
  Object.freeze({ id: "solar_farm", name: "Solar Farm", board: 21, col: 15, row: 15 }),
]);

/** Ordered candidate slots for custom buildings: the compact clearing first, then its rim. */
const BASE_SLOTS = [
  { col: 5, row: 1 },
  { col: 9, row: 9 },
  { col: 1, row: 9 },
  { col: 1, row: 4 },
  { col: 9, row: 4 },
  { col: 1, row: 1 },
  { col: 9, row: 1 },
  { col: 3, row: 2 },
  { col: 7, row: 2 },
  { col: 3, row: 8 },
  { col: 7, row: 8 },
  { col: 2, row: 5 },
  { col: 8, row: 5 },
  { col: 2, row: 10 },
  { col: 8, row: 10 },
  { col: 3, row: 0 },
  { col: 7, row: 0 },
  { col: 0, row: 7 },
  { col: 10, row: 7 },
];

const cellKey = (t) => `${t.col},${t.row}`;
const inClearing = (t, b) => t.col >= b.min && t.col <= b.max && t.row >= b.min && t.row <= b.max;
/** Main avenues (row 5 east-west, column 5 north-south): kept clear for roads to neighbours. */
const onAvenue = (t) => t.col === GRID_CENTER || t.row === GRID_CENTER;

/**
 * Custom-building slots in each growth ring: every other cell along the ring's outer edge (so
 * buildings stand a clear cell apart), off the avenues, the stream and the ring landmarks, and a
 * clear cell away from every earlier building slot. Each ring's slots are spread round the
 * village (north, south, east, west, then the gaps) instead of filling one side first.
 */
function ringSlots() {
  const taken = [...Object.values(TILES), ...BASE_SLOTS, ...RING_LANDMARKS];
  const spaced = (t) =>
    taken.every((o) => Math.max(Math.abs(o.col - t.col), Math.abs(o.row - t.row)) >= 2);
  const out = [];
  for (let k = 1; k < GRID_SIZES.length; k += 1) {
    const outer = gridBounds(GRID_SIZES[k]);
    const inner = gridBounds(GRID_SIZES[k - 1]);
    const band = [];
    for (let row = outer.min; row <= outer.max; row += 2) {
      for (let col = outer.min; col <= outer.max; col += 2) {
        const t = { col, row };
        if (inClearing(t, inner) || row === STREAM_ROW || onAvenue(t) || !spaced(t)) continue;
        const a = Math.atan2(col - GRID_CENTER, GRID_CENTER - row);
        band.push({ t, a: (a + 2 * Math.PI) % (2 * Math.PI) });
      }
    }
    band.sort((p, q) => p.a - q.a);
    // Van der Corput order over the clockwise list spreads the ring's first buildings evenly.
    const picked = new Set();
    for (let i = 0; picked.size < band.length && i < band.length * 4; i += 1) {
      let f = 0;
      for (let bit = 0.5, n = i; n > 0; n >>= 1, bit /= 2) if (n & 1) f += bit;
      const j = Math.floor(f * band.length);
      if (picked.has(j)) continue;
      picked.add(j);
      out.push(Object.freeze(band[j].t));
    }
    for (let j = 0; j < band.length; j += 1) if (!picked.has(j)) out.push(Object.freeze(band[j].t));
    taken.push(...band.map((b) => b.t));
  }
  return out;
}

const EXTRA_SLOTS = Object.freeze([...BASE_SLOTS.map((t) => Object.freeze(t)), ...ringSlots()]);

/** The village gate stands in the rim where the road leaves the compact village. */
const GATE_TILE = TILES.gatehouse;

/** Smallest board whose clearing holds `tile` (the gate may stand in the 9x9 rim). */
export function boardFor(tile) {
  if (tile?.col === GATE_TILE.col && tile?.row === GATE_TILE.row) return GRID_SIZES[0];
  for (const size of GRID_SIZES) {
    if (inClearing(tile, gridBounds(size))) return size;
  }
  return GRID_SIZES[GRID_SIZES.length - 1];
}

/** Growth ring of a cell: 0 for the compact clearing, then 1, 2 and 3 for the 13, 17 and 21 rings. */
export function ringOf(col, row) {
  return GRID_SIZES.indexOf(boardFor({ col, row }));
}

/**
 * Board a village needs: large enough for every building tile, and for its tracked source files
 * and feature folders (`growth` from the project scan). A truncated scan counts as a huge project.
 * `min` raises the floor (the browser keeps the largest size it has shown so a village never shrinks).
 */
export function villageGridSize({ tiles = null, growth = null, min = 0 } = {}) {
  let size = boardSize(min);
  for (const t of Object.values(tiles ?? {})) size = Math.max(size, boardFor(t));
  const files = growth?.truncated ? Infinity : Number(growth?.files) || 0;
  const features = Number(growth?.features) || 0;
  for (const step of GROWTH_STEPS) {
    if (files >= step.files || features >= step.features) size = Math.max(size, step.size);
  }
  return size;
}

/** Ring landmarks standing on a board of `size`. */
export function ringLandmarks(size) {
  const n = boardSize(size);
  return RING_LANDMARKS.filter((l) => l.board <= n);
}

/**
 * Pathways a grown board adds: the two avenues out to the clearing edge and a lane along the
 * edge to each ring landmark. Stream cells are left in; renderers keep only the bridge one.
 */
export function boardPaths(size) {
  const b = gridBounds(size);
  if (b.size <= GRID_SIZES[0]) return [];
  const out = [];
  const seen = new Set();
  const add = (col, row) => {
    const k = `${col},${row}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ col, row });
  };
  for (let i = b.min; i <= b.max; i += 1) {
    add(GRID_CENTER, i);
    add(i, GRID_CENTER);
  }
  for (const lm of ringLandmarks(b.size)) {
    for (const cell of routeCells(
      { col: lm.col, row: lm.row },
      { col: GRID_CENTER, row: lm.row },
    )) {
      if (cell.col !== lm.col || cell.row !== lm.row) add(cell.col, cell.row);
    }
  }
  return out;
}

/**
 * Farmland and meadow patches in a grown village's new rings (ground decoration only), in 2x2
 * blocks off the building slots, landmarks, avenues and stream. Stripes run `dir` "col" or "row".
 */
export function ringTerrain(size) {
  const b = gridBounds(size);
  if (b.size <= GRID_SIZES[0]) return [];
  const first = gridBounds(GRID_SIZES[0]);
  const reserved = new Set(
    [...Object.values(TILES), ...EXTRA_SLOTS, ...RING_LANDMARKS].map((t) => cellKey(t)),
  );
  const out = [];
  for (let row = b.min; row <= b.max; row += 1) {
    for (let col = b.min; col <= b.max; col += 1) {
      const t = { col, row };
      if (inClearing(t, first) || row === STREAM_ROW || onAvenue(t)) continue;
      if (reserved.has(cellKey(t))) continue;
      const bc = Math.floor((col + 64) / 2);
      const br = Math.floor((row + 64) / 2);
      const h = (Math.imul(bc, 73856093) ^ Math.imul(br, 19349663)) >>> 0;
      const roll = h % 100;
      if (roll < 30) out.push({ col, row, kind: "field", dir: (bc + br) % 2 ? "col" : "row" });
      else if (roll < 42) out.push({ col, row, kind: "meadow" });
    }
  }
  return out;
}

export const DECOR_TREES = Object.freeze([
  { col: 0, row: 0 },
  { col: 10, row: 0 },
  { col: 0, row: 2 },
  { col: 10, row: 2 },
  { col: 3, row: 1 },
  { col: 7, row: 1 },
  { col: 0, row: 8 },
  { col: 10, row: 8 },
  { col: 2, row: 10 },
  { col: 8, row: 10 },
  { col: 0, row: 10 },
  { col: 10, row: 10 },
]);

export const DECOR_LANTERNS = Object.freeze([
  { col: 3, row: 4 },
  { col: 7, row: 4 },
  { col: 3, row: 7 },
  { col: 7, row: 7 },
  { col: 4, row: 9 },
  { col: 6, row: 9 },
]);

export const FALLBACK_ID = "town_square";

/**
 * Compute unique `(col, row)` tiles for any building list. Canonical ids keep their spacious positions;
 * custom building ids receive clean non-overlapping slots, filling the 9x9 clearing first and then
 * each growth ring, so a building keeps its tile while the village grows around it.
 */
export function layoutTiles(buildings = []) {
  const list = Array.isArray(buildings) ? buildings : [];
  const tiles = {};
  const used = new Set();
  const key = cellKey;

  for (const b of list) {
    if (!b?.id || Object.hasOwn(tiles, b.id)) continue;
    if (Object.hasOwn(TILES, b.id) && !used.has(key(TILES[b.id]))) {
      tiles[b.id] = TILES[b.id];
      used.add(key(TILES[b.id]));
    }
  }

  for (const b of list) {
    if (!b?.id || Object.hasOwn(tiles, b.id)) continue;
    let slot = EXTRA_SLOTS.find((s) => !used.has(key(s)));
    if (!slot) {
      // Every planned slot is taken: use the first free cell, smallest board first.
      outer: for (const size of GRID_SIZES) {
        const g = gridBounds(size);
        for (let r = g.min; r <= g.max; r += 1) {
          if (r === STREAM_ROW) continue;
          for (let c = g.min; c <= g.max; c += 1) {
            const t = { col: c, row: r };
            if (!used.has(key(t)) && !RING_LANDMARKS.some((l) => key(l) === key(t))) {
              slot = t;
              break outer;
            }
          }
        }
      }
    }
    const chosen = Object.freeze(slot ?? { col: 5, row: 5 });
    tiles[b.id] = chosen;
    used.add(key(chosen));
  }

  return Object.freeze(tiles);
}

export function isKnownBuilding(id, tiles = TILES) {
  return typeof id === "string" && Object.hasOwn(tiles, id);
}

export function resolveBuildingId(id, tiles = TILES) {
  if (isKnownBuilding(id, tiles)) return id;
  if (Object.hasOwn(tiles, FALLBACK_ID)) return FALLBACK_ID;
  const first = Object.keys(tiles)[0];
  return first ?? FALLBACK_ID;
}

export function tileFor(id, tiles = TILES) {
  const resolved = resolveBuildingId(id, tiles);
  return tiles[resolved] ?? TILES.town_square;
}

export function isoPoint(col, row) {
  return { x: ((col - row) * TILE_W) / 2, y: ((col + row) * TILE_H) / 2 };
}

/** Normalize camera angle step into 0..3 (0°, 90°, 180°, 270°). */
export function normalizeAngle(angle = 0) {
  const n = Math.trunc(Number(angle) || 0);
  return ((n % 4) + 4) % 4;
}

/** Rotate grid coordinates around the center of a `size x size` board by `angle * 90°`. */
export function rotateGrid(col, row, angle = 0, size = GRID_SIZE) {
  const a = normalizeAngle(angle);
  if (a === 1) return { col: size - row, row: col };
  if (a === 2) return { col: size - col, row: size - row };
  if (a === 3) return { col: row, row: size - col };
  return { col, row };
}

/** Rotate local building `(u, v)` coordinates to match camera rotation `angle`. */
export function rotateLocal(u, v, angle = 0) {
  const a = normalizeAngle(angle);
  if (a === 1) return [-v, u];
  if (a === 2) return [-u, -v];
  if (a === 3) return [v, -u];
  return [u, v];
}

/**
 * Project grid `(col, row, z)` into 2D canvas-world coordinates for `"iso"` or `"top"` views,
 * supporting camera rotation (`angle`) and island grid offsets (`originCol`, `originRow`).
 */
export function projectPoint(
  col,
  row,
  z = 0,
  { angle = 0, projection = "iso", originCol = 0, originRow = 0, span = GRID_SIZE } = {},
) {
  const gc = col + originCol;
  const gr = row + originRow;
  const r = rotateGrid(gc, gr, angle, span);
  if (projection === "top") {
    return {
      x: (r.col - span / 2) * TOP_TILE,
      y: (r.row - span / 2) * TOP_TILE - z * 0.22,
    };
  }
  const iso = isoPoint(r.col, r.row);
  return { x: iso.x, y: iso.y - z };
}

/**
 * Compute island origins and overall world bounding box for 1..N neighbour villages. Each village
 * may carry a `board` size (9, 13, 17 or 21); islands sit on one shared pitch wide enough for the
 * largest, so rivers and border roads connect cleanly, and every island reports its ground bounds
 * (`lo..hi` cells in its own frame). Roads run from one island's edge to the next one's.
 */
export function layoutNeighborhood(villages = [], { angle = 0, projection = "iso" } = {}) {
  const list = Array.isArray(villages) && villages.length > 0 ? villages : [{ id: "main" }];
  const count = list.length;
  const bounds = list.map((v) => gridBounds(v?.board));
  const island = (i, gc, gr, pitch) => ({
    id: list[i]?.id ?? (count === 1 ? "main" : `v-${i}`),
    index: i,
    gridCol: gc,
    gridRow: gr,
    originCol: gc * pitch,
    originRow: gr * pitch,
    board: bounds[i].size,
    lo: bounds[i].lo,
    hi: bounds[i].hi,
  });
  if (count === 1) {
    const islands = [island(0, 0, 0, 0)];
    const world = computeNeighborhoodWorld(islands, GRID_SIZE, angle, projection);
    return { islands, roads: [], world, span: GRID_SIZE };
  }

  const cols = count <= 2 ? 2 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  // Widest island plus a 2-tile greenbelt for the connecting bridge/road.
  const pitch = Math.max(...bounds.map((b) => b.cells)) + 2;
  // Rotation pivots on the neighbourhood centre: (n - 1) pitches plus one canonical frame.
  const span = (Math.max(cols, rows) - 1) * pitch + GRID_SIZE;
  const islands = [];
  for (let i = 0; i < count; i += 1) islands.push(island(i, i % cols, Math.floor(i / cols), pitch));

  // Connecting cobblestone corridors between horizontally/vertically adjacent neighbour islands
  const roads = [];
  const corridor = (from, to, fixed, axis) => {
    const cells = [];
    for (let k = from; k <= to; k += 1)
      cells.push(axis === "col" ? { col: k, row: fixed } : { col: fixed, row: k });
    return cells;
  };
  for (const a of islands) {
    for (const b of islands) {
      if (b.gridCol === a.gridCol + 1 && b.gridRow === a.gridRow) {
        roads.push({
          from: a.id,
          to: b.id,
          axis: "col",
          cells: corridor(
            a.originCol + a.hi + 1,
            b.originCol + b.lo - 1,
            a.originRow + GRID_CENTER,
            "col",
          ),
        });
      }
      if (b.gridRow === a.gridRow + 1 && b.gridCol === a.gridCol) {
        roads.push({
          from: a.id,
          to: b.id,
          axis: "row",
          cells: corridor(
            a.originRow + a.hi + 1,
            b.originRow + b.lo - 1,
            a.originCol + GRID_CENTER,
            "row",
          ),
        });
      }
    }
  }

  const world = computeNeighborhoodWorld(islands, span, angle, projection);
  return { islands, roads, world, span };
}

function computeNeighborhoodWorld(islands, span, angle, projection) {
  const compact = islands.every((i) => (i.board ?? GRID_SIZES[0]) === GRID_SIZES[0]);
  if (islands.length === 1 && compact && normalizeAngle(angle) === 0 && projection === "iso") {
    return WORLD;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const isl of islands) {
    const a = isl.lo ?? 0;
    const b = (isl.hi ?? GRID_SIZE - 1) + 1;
    for (const [dc, dr, z] of [
      [a, a, 170],
      [b, a, 170],
      [a, b, 170],
      [b, b, 0],
      [a, a, -40],
      [b, b, -40],
    ]) {
      const pt = projectPoint(dc, dr, z, {
        angle,
        projection,
        originCol: isl.originCol,
        originRow: isl.originRow,
        span,
      });
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  const padX = projection === "top" ? 56 : 55;
  const padY = projection === "top" ? 64 : 45;
  return Object.freeze({
    minX: Math.floor(minX - padX),
    minY: Math.floor(minY - padY),
    width: Math.ceil(maxX - minX + padX * 2),
    height: Math.ceil(maxY - minY + padY * 2),
  });
}

export function fanOffset(index, count) {
  const n = Math.max(1, count);
  const step = Math.PI / 2 / Math.max(1, n - 1);
  const angle = Math.PI / 4 + (index - (n - 1) / 2) * step;
  const radius = 0.85 + 0.14 * Math.max(0, n - 2);
  return { dc: Math.cos(angle) * radius, dr: Math.sin(angle) * radius };
}

export function routeCells(from, to) {
  const cells = [];
  const step = (a, b) => (a === b ? 0 : a < b ? 1 : -1);
  let c = from.col;
  let r = from.row;
  cells.push({ col: c, row: r });
  const dc = step(from.col, to.col);
  while (c !== to.col) {
    c += dc;
    cells.push({ col: c, row: r });
  }
  const dr = step(from.row, to.row);
  while (r !== to.row) {
    r += dr;
    cells.push({ col: c, row: r });
  }
  return cells;
}

/** Convert world coordinates to CSS pixels. Accepts either numeric `scale` or a camera view object. */
export function worldToCss(x, y, scaleOrView) {
  if (typeof scaleOrView === "number") {
    return { x: (x - WORLD.minX) * scaleOrView, y: (y - WORLD.minY) * scaleOrView };
  }
  const { effScale, viewCenterX, viewCenterY, cssWidth, cssHeight } = scaleOrView;
  return {
    x: (x - viewCenterX) * effScale + cssWidth / 2,
    y: (y - viewCenterY) * effScale + cssHeight / 2,
  };
}

/** Convert CSS pixels to world coordinates. Accepts either numeric `scale` or a camera view object. */
export function cssToWorld(px, py, scaleOrView) {
  if (typeof scaleOrView === "number") {
    return { x: px / scaleOrView + WORLD.minX, y: py / scaleOrView + WORLD.minY };
  }
  const { effScale, viewCenterX, viewCenterY, cssWidth, cssHeight } = scaleOrView;
  return {
    x: (px - cssWidth / 2) / effScale + viewCenterX,
    y: (py - cssHeight / 2) / effScale + viewCenterY,
  };
}

/** Compute effective scale & camera center for a canvas given `world` and `{ zoom, panX, panY }`. */
export function computeCameraView(cssWidth, cssHeight, world = WORLD, camera = {}) {
  const w = Math.max(1, cssWidth || 720);
  const h = Math.max(1, cssHeight || 525);
  const fitScale = Math.min(w / world.width, h / world.height);
  const zoom = Math.min(6, Math.max(0.45, Number(camera.zoom) || 1));
  const effScale = fitScale * zoom;
  const worldCenterX = world.minX + world.width / 2;
  const worldCenterY = world.minY + world.height / 2;
  const panX = Number(camera.panX) || 0;
  const panY = Number(camera.panY) || 0;
  return {
    cssWidth: w,
    cssHeight: h,
    fitScale,
    zoom,
    effScale,
    viewCenterX: worldCenterX + panX,
    viewCenterY: worldCenterY + panY,
  };
}
