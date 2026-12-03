// 11x11 village grid, 4-angle isometric & top-down projections, camera zoom/pan, and multi-village neighborhood layout.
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

/** Ordered candidate slots for custom building lists on the 11x11 board. */
const EXTRA_SLOTS = [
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
 * custom building ids receive clean non-overlapping positions on the 11x11 grid.
 */
export function layoutTiles(buildings = []) {
  const list = Array.isArray(buildings) ? buildings : [];
  const tiles = {};
  const used = new Set();
  const key = (t) => `${t.col},${t.row}`;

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
      outer: for (let r = 0; r < GRID_SIZE; r += 1) {
        if (r === STREAM_ROW) continue;
        for (let c = 0; c < GRID_SIZE; c += 1) {
          if (!used.has(`${c},${r}`)) {
            slot = { col: c, row: r };
            break outer;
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
 * Compute island origins and overall world bounding box for 1..N neighbour villages.
 * Islands sit on an aligned `13`-tile pitch so rivers and border roads connect cleanly.
 */
export function layoutNeighborhood(villages = [], { angle = 0, projection = "iso" } = {}) {
  const count = Math.max(1, Array.isArray(villages) ? villages.length : 1);
  if (count === 1) {
    const id = villages?.[0]?.id ?? "main";
    const islands = [{ id, index: 0, gridCol: 0, gridRow: 0, originCol: 0, originRow: 0 }];
    const world = computeNeighborhoodWorld(islands, GRID_SIZE, angle, projection);
    return { islands, roads: [], world, span: GRID_SIZE };
  }

  const cols = count <= 2 ? 2 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const pitch = GRID_SIZE + 2; // 2-tile greenbelt + connecting bridge/road gap
  const span = Math.max(cols, rows) * pitch - 2;
  const islands = [];
  for (let i = 0; i < count; i += 1) {
    const gc = i % cols;
    const gr = Math.floor(i / cols);
    islands.push({
      id: villages[i]?.id ?? `v-${i}`,
      index: i,
      gridCol: gc,
      gridRow: gr,
      originCol: gc * pitch,
      originRow: gr * pitch,
    });
  }

  // Connecting cobblestone corridors between horizontally/vertically adjacent neighbour islands
  const roads = [];
  for (const a of islands) {
    for (const b of islands) {
      if (b.gridCol === a.gridCol + 1 && b.gridRow === a.gridRow) {
        roads.push({
          from: a.id,
          to: b.id,
          axis: "col",
          cells: [
            { col: a.originCol + GRID_SIZE, row: a.originRow + 5 },
            { col: a.originCol + GRID_SIZE + 1, row: a.originRow + 5 },
          ],
        });
      }
      if (b.gridRow === a.gridRow + 1 && b.gridCol === a.gridCol) {
        roads.push({
          from: a.id,
          to: b.id,
          axis: "row",
          cells: [
            { col: a.originCol + 5, row: a.originRow + GRID_SIZE },
            { col: a.originCol + 5, row: a.originRow + GRID_SIZE + 1 },
          ],
        });
      }
    }
  }

  const world = computeNeighborhoodWorld(islands, span, angle, projection);
  return { islands, roads, world, span };
}

function computeNeighborhoodWorld(islands, span, angle, projection) {
  if (islands.length === 1 && normalizeAngle(angle) === 0 && projection === "iso") {
    return WORLD;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const isl of islands) {
    for (const [dc, dr, z] of [
      [0, 0, 170],
      [GRID_SIZE, 0, 170],
      [0, GRID_SIZE, 170],
      [GRID_SIZE, GRID_SIZE, 0],
      [0, 0, -40],
      [GRID_SIZE, GRID_SIZE, -40],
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
