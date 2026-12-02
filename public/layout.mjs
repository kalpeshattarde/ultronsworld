// Village grid and isometric projection. Pure: no DOM, so tests can import it directly.
export const GRID_SIZE = 9;
export const STREAM_ROW = 5;
export const TILE_W = 64;
export const TILE_H = 32;
export const WORLD = Object.freeze({ minX: -300, minY: -150, width: 600, height: 450 });

/** Canonical tile positions for well-known village building ids. */
export const TILES = Object.freeze({
  guard_tower: Object.freeze({ col: 1, row: 1 }),
  workshop: Object.freeze({ col: 4, row: 1 }),
  signal_post: Object.freeze({ col: 7, row: 1 }),
  archive: Object.freeze({ col: 1, row: 3 }),
  proving_ground: Object.freeze({ col: 4, row: 3 }),
  market_hall: Object.freeze({ col: 7, row: 3 }),
  town_square: Object.freeze({ col: 4, row: 4 }),
  bridge: Object.freeze({ col: 4, row: 5 }),
  vault: Object.freeze({ col: 1, row: 7 }),
  engine_house: Object.freeze({ col: 7, row: 7 }),
  gatehouse: Object.freeze({ col: 4, row: 8 }),
});

/** Ordered candidate slots for custom building ids when a project defines its own areas. */
const EXTRA_SLOTS = [
  { col: 4, row: 1 },
  { col: 7, row: 7 },
  { col: 1, row: 7 },
  { col: 1, row: 3 },
  { col: 7, row: 3 },
  { col: 1, row: 1 },
  { col: 7, row: 1 },
  { col: 2, row: 2 },
  { col: 6, row: 2 },
  { col: 2, row: 6 },
  { col: 6, row: 6 },
  { col: 2, row: 4 },
  { col: 6, row: 4 },
  { col: 1, row: 8 },
  { col: 7, row: 8 },
  { col: 2, row: 0 },
  { col: 6, row: 0 },
];

export const FALLBACK_ID = "town_square";

/**
 * Compute unique `(col, row)` tiles for any building list. Canonical ids keep their classic village positions;
 * custom building ids receive clean non-overlapping positions on the 9x9 grid.
 */
export function layoutTiles(buildings = []) {
  const list = Array.isArray(buildings) ? buildings : [];
  const tiles = {};
  const used = new Set();
  const key = (t) => `${t.col},${t.row}`;

  // First place buildings that match canonical TILES positions.
  for (const b of list) {
    if (!b?.id || Object.hasOwn(tiles, b.id)) continue;
    if (Object.hasOwn(TILES, b.id) && !used.has(key(TILES[b.id]))) {
      tiles[b.id] = TILES[b.id];
      used.add(key(TILES[b.id]));
    }
  }

  // Next place custom buildings into open EXTRA_SLOTS, avoiding STREAM_ROW.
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
    const chosen = Object.freeze(slot ?? { col: 4, row: 4 });
    tiles[b.id] = chosen;
    used.add(key(chosen));
  }

  return Object.freeze(tiles);
}

/** True only for an own key of `tiles`, so prototype names never match. */
export function isKnownBuilding(id, tiles = TILES) {
  return typeof id === "string" && Object.hasOwn(tiles, id);
}

/** Unknown building ids fall back to `town_square` (or the first tile in `tiles`). */
export function resolveBuildingId(id, tiles = TILES) {
  if (isKnownBuilding(id, tiles)) return id;
  if (Object.hasOwn(tiles, FALLBACK_ID)) return FALLBACK_ID;
  const first = Object.keys(tiles)[0];
  return first ?? FALLBACK_ID;
}

/** Anchor cell for a building id (fallback for unknown ids). */
export function tileFor(id, tiles = TILES) {
  const resolved = resolveBuildingId(id, tiles);
  return tiles[resolved] ?? TILES.town_square;
}

/** Project a (possibly fractional) grid point to iso units. */
export function isoPoint(col, row) {
  return { x: ((col - row) * TILE_W) / 2, y: ((col + row) * TILE_H) / 2 };
}

/** Deterministic front-half fan-out offset in cells for `index` of `count` villagers. */
export function fanOffset(index, count) {
  const n = Math.max(1, count);
  const step = Math.PI / 2 / Math.max(1, n - 1);
  const angle = Math.PI / 4 + (index - (n - 1) / 2) * step;
  const radius = 0.8 + 0.12 * Math.max(0, n - 2);
  return { dc: Math.cos(angle) * radius, dr: Math.sin(angle) * radius };
}

/** Grid cells on the route from `from` to `to`: column steps then row steps. */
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

/** Convert iso units to CSS pixels for `scale` CSS px per unit. */
export function worldToCss(x, y, scale) {
  return { x: (x - WORLD.minX) * scale, y: (y - WORLD.minY) * scale };
}

/** Convert CSS pixels on the canvas to iso units. */
export function cssToWorld(px, py, scale) {
  return { x: px / scale + WORLD.minX, y: py / scale + WORLD.minY };
}
