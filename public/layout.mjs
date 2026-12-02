// Bigger 11x11 village grid and isometric projection. Pure: no DOM, so tests import it directly.
export const GRID_SIZE = 11;
export const STREAM_ROW = 6;
export const TILE_W = 60;
export const TILE_H = 30;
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

export function worldToCss(x, y, scale) {
  return { x: (x - WORLD.minX) * scale, y: (y - WORLD.minY) * scale };
}

export function cssToWorld(px, py, scale) {
  return { x: px / scale + WORLD.minX, y: py / scale + WORLD.minY };
}
