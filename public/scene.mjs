// Canvas 2D drawing for the Village map. Original geometry only; colours come from --v-* hsl() tokens.
import {
  GRID_SIZE,
  STREAM_ROW,
  TILE_H,
  TILE_W,
  TILES,
  WORLD,
  isoPoint,
  routeCells,
  tileFor,
  worldToCss,
} from "./layout.mjs";
import { truncate } from "./render-model.mjs";

export { worldToCss };

const FONT = 'system-ui, "Segoe UI", Arial, sans-serif';
const HALF_W = TILE_W / 2;
const HALF_H = TILE_H / 2;
const FALLBACK_COLOR = "hsl(0 0% 50%)";

const PALETTE_VARS = Object.freeze({
  surface: "--v-surface",
  ink: "--v-ink",
  line: "--v-line",
  muted: "--v-muted",
  focus: "--v-focus",
  grass: "--v-grass",
  grassAlt: "--v-grass-alt",
  gridLine: "--v-grid",
  path: "--v-path",
  water: "--v-water",
  waterDark: "--v-water-dark",
  wallR: "--v-wall",
  wallL: "--v-wall-dark",
  wallT: "--v-wall-top",
  roof: "--v-roof",
  roofDark: "--v-roof-dark",
  stone: "--v-stone",
  stoneDark: "--v-stone-dark",
  wood: "--v-wood",
  sand: "--v-sand",
  tree: "--v-tree",
  awningA: "--v-awning-a",
  awningB: "--v-awning-b",
  dark: "--v-dark",
  glow: "--v-glow",
  skin: "--v-skin",
  ok: "--v-ok",
  warn: "--v-warn",
  stop: "--v-stop",
  run: "--v-run",
  lead: "--v-lead",
  subagent: "--v-sub",
  antigravity: "--v-ag",
});

const HEIGHT = Object.freeze({
  guard_tower: 150,
  workshop: 70,
  market_hall: 60,
  vault: 50,
  signal_post: 110,
  engine_house: 80,
  bridge: 40,
  archive: 55,
  proving_ground: 50,
  gatehouse: 80,
  town_square: 50,
});

let PX = 1;

export function readPalette(root = document.documentElement) {
  const style = getComputedStyle(root);
  const out = {};
  for (const [key, name] of Object.entries(PALETTE_VARS)) {
    out[key] = style.getPropertyValue(name).trim() || FALLBACK_COLOR;
  }
  return out;
}

function at(cx, cy, u, v, z) {
  return [cx + (u - v) * HALF_W, cy + (u + v) * HALF_H - z];
}

function poly(ctx, pts, fill, stroke = null, width = 1) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width * PX;
    ctx.stroke();
  }
}

function line(ctx, a, b, color, widthPx = 1) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = widthPx * PX;
  ctx.stroke();
}

function disc(ctx, x, y, r, fill = null, stroke = null, widthPx = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = widthPx * PX;
    ctx.stroke();
  }
}

function box(ctx, cx, cy, du, dv, z0, z1, p, tone = {}) {
  const A = (u, v, z) => at(cx, cy, u, v, z);
  const edge = p.ink;
  poly(
    ctx,
    [A(du, -dv, z0), A(du, dv, z0), A(du, dv, z1), A(du, -dv, z1)],
    tone.right ?? p.wallR,
    edge,
    1,
  );
  poly(
    ctx,
    [A(-du, dv, z0), A(du, dv, z0), A(du, dv, z1), A(-du, dv, z1)],
    tone.left ?? p.wallL,
    edge,
    1,
  );
  poly(
    ctx,
    [A(-du, -dv, z1), A(du, -dv, z1), A(du, dv, z1), A(-du, dv, z1)],
    tone.top ?? p.wallT,
    edge,
    1,
  );
}

function guardTower(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.2, 0.2, 0, 96, p);
  poly(ctx, [A(-0.04, 0.2, 60), A(0.04, 0.2, 60), A(0.04, 0.2, 76), A(-0.04, 0.2, 76)], p.dark);
  box(ctx, c.x, c.y, 0.3, 0.3, 96, 104, p, { right: p.roof, left: p.roofDark, top: p.wallT });
  box(ctx, c.x, c.y, 0.16, 0.16, 104, 124, p);
  const apex = A(0, 0, 146);
  const base = (u, v) => A(u, v, 124);
  poly(ctx, [base(-0.16, -0.16), base(0.16, -0.16), apex], p.roofDark);
  poly(ctx, [base(-0.16, 0.16), base(-0.16, -0.16), apex], p.roofDark);
  poly(ctx, [base(-0.16, 0.16), base(0.16, 0.16), apex], p.roof);
  poly(ctx, [base(0.16, 0.16), base(0.16, -0.16), apex], p.roof);
  line(ctx, apex, A(0, 0, 166), p.ink, 1.5);
  poly(ctx, [A(0, 0, 166), A(0.12, 0, 160), A(0, 0, 154)], p.stop);
}

function chimneyCentre(c, u, v) {
  const [x, y] = at(c.x, c.y, u, v, 0);
  return [x, y];
}

function workshop(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  const rh = 26;
  box(ctx, c.x, c.y, 0.42, 0.34, 0, 36, p);
  poly(
    ctx,
    [A(-0.42, -0.34, 36), A(0.42, -0.34, 36), A(0.42, 0, 36 + rh), A(-0.42, 0, 36 + rh)],
    p.roofDark,
  );
  box(ctx, ...chimneyCentre(c, 0.22, -0.14), 0.07, 0.07, 30, 36 + rh + 10, p, { top: p.wallT });
  poly(ctx, [A(0.42, -0.34, 36), A(0.42, 0.34, 36), A(0.42, 0, 36 + rh)], p.wallR);
  poly(
    ctx,
    [A(-0.42, 0.34, 36), A(0.42, 0.34, 36), A(0.42, 0, 36 + rh), A(-0.42, 0, 36 + rh)],
    p.roof,
    p.ink,
    1,
  );
  poly(ctx, [A(-0.12, 0.34, 0), A(0.1, 0.34, 0), A(0.1, 0.34, 18), A(-0.12, 0.34, 18)], p.dark);
  disc(ctx, ...A(0.2, 0.34, 22), 2.6, p.sand);
}

function marketHall(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.48, 0.42, 0, 26, p);
  const steps = 6;
  const span = 0.96 / steps;
  for (let k = 0; k < steps; k += 1) {
    const u0 = -0.48 + k * span;
    const u1 = u0 + span;
    const fill = k % 2 === 0 ? p.awningA : p.awningB;
    poly(
      ctx,
      [A(u0, 0.42, 20), A(u1, 0.42, 20), A(u1, 0.56, 14), A(u0, 0.56, 14)],
      fill,
      p.ink,
      0.8,
    );
  }
  box(ctx, c.x, c.y, 0.5, 0.46, 26, 30, p, { right: p.roof, left: p.roofDark, top: p.roof });
}

function vault(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.4, 0.4, 0, 24, p, { right: p.stone, left: p.stoneDark, top: p.stone });
  poly(
    ctx,
    [A(-0.13, 0.4, 0), A(0.13, 0.4, 0), A(0.13, 0.4, 15), A(-0.13, 0.4, 15)],
    p.dark,
    p.ink,
    1,
  );
  line(ctx, A(-0.13, 0.4, 5), A(0.13, 0.4, 5), p.stone, 1);
  line(ctx, A(-0.13, 0.4, 10), A(0.13, 0.4, 10), p.stone, 1);
  disc(ctx, ...A(0, 0.4, 20), 3, p.sand, p.ink, 1);
}

function signalPost(ctx, c, p, b) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.12, 0.12, 0, 10, p, { right: p.stone, left: p.stoneDark, top: p.stone });
  line(ctx, A(0, 0, 10), A(0, 0, 96), p.wood, 3);
  line(ctx, A(-0.1, 0, 84), A(0.1, 0, 84), p.wood, 2);
  const lamp = A(0, 0, 102);
  if (b.active) {
    disc(ctx, lamp[0], lamp[1], 13, p.glow);
    ctx.globalAlpha = 0.35;
    disc(ctx, lamp[0], lamp[1], 13, p.glow);
    ctx.globalAlpha = 1;
  }
  disc(ctx, lamp[0], lamp[1], 5, b.active ? p.glow : p.muted, p.ink, 1);
}

function engineHouse(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.4, 0.36, 0, 44, p);
  box(ctx, c.x, c.y, 0.44, 0.4, 44, 48, p, { right: p.roofDark, left: p.roofDark, top: p.roof });
  box(ctx, ...chimneyCentre(c, -0.22, -0.2), 0.05, 0.05, 44, 70, p, { top: p.wallT });
  const gears = [
    { v: -0.08, z: 24, r: 9 },
    { v: 0.16, z: 14, r: 6 },
  ];
  for (const gear of gears) {
    const [gx, gy] = A(0.4, gear.v, gear.z);
    disc(ctx, gx, gy, gear.r, p.stone, p.ink, 1.5);
    ctx.setLineDash([3 * PX, 3 * PX]);
    disc(ctx, gx, gy, gear.r + 2.5, null, p.ink, 1.5);
    ctx.setLineDash([]);
    disc(ctx, gx, gy, 2, p.ink);
  }
}

function bridge(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.12, 0.46, 0, 20, p, { right: p.stone, left: p.stoneDark, top: p.stone });
  const arch = [A(0.12, -0.3, 0)];
  for (let i = 0; i <= 12; i += 1) {
    const t = (Math.PI * i) / 12;
    arch.push(A(0.12, -0.3 * Math.cos(t), 12 * Math.sin(t)));
  }
  arch.push(A(0.12, 0.3, 0));
  poly(ctx, arch, p.waterDark, p.stoneDark, 1.5);
  box(ctx, c.x, c.y, 0.16, 0.5, 20, 24, p, { right: p.stone, left: p.stone, top: p.stone });
}

function archive(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.42, 0.3, 0, 34, p);
  const front = 0.31;
  poly(
    ctx,
    [A(-0.42, front, 30), A(0.42, front, 30), A(0.42, front, 34), A(-0.42, front, 34)],
    p.stone,
    p.ink,
    0.8,
  );
  poly(ctx, [A(-0.42, front, 34), A(0.42, front, 34), A(0, front, 44)], p.roofDark, p.ink, 0.8);
  for (const u of [-0.3, -0.1, 0.1, 0.3]) {
    poly(
      ctx,
      [
        A(u - 0.035, front, 0),
        A(u + 0.035, front, 0),
        A(u + 0.035, front, 30),
        A(u - 0.035, front, 30),
      ],
      p.wallT,
      p.ink,
      0.8,
    );
  }
  poly(
    ctx,
    [A(-0.07, front, 0), A(0.07, front, 0), A(0.07, front, 18), A(-0.07, front, 18)],
    p.dark,
  );
}

const GATE_POST_V = -0.36;

function gatePostU(i, n) {
  return n <= 1 ? 0 : -0.36 + (i * 0.72) / (n - 1);
}

function provingGround(ctx, c, p, b) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.46, 0.46, 0, 6, p, { right: p.sand, left: p.stone, top: p.sand });
  const gates = b.gates ?? [];
  gates.forEach((gate, i) => {
    const u = gatePostU(i, gates.length);
    line(ctx, A(u, GATE_POST_V, 6), A(u, GATE_POST_V, 34), p.wood, 2.5);
  });
}

function gateLamps(ctx, c, p, b) {
  const gates = b.gates ?? [];
  gates.forEach((gate, i) => {
    const [lx, ly] = at(c.x, c.y, gatePostU(i, gates.length), GATE_POST_V, 38);
    drawLamp(ctx, lx, ly, gate, p);
  });
}

function drawLamp(ctx, x, y, gate, p) {
  const token = gate.token;
  const color = p[token] ?? p.muted;
  if (gate.shape === "circle") return disc(ctx, x, y, 4.5, color, p.ink, 1);
  if (gate.shape === "square") {
    return poly(
      ctx,
      [
        [x - 4, y - 4],
        [x + 4, y - 4],
        [x + 4, y + 4],
        [x - 4, y + 4],
      ],
      color,
      p.ink,
      1,
    );
  }
  if (gate.shape === "triangle") {
    return poly(
      ctx,
      [
        [x, y - 5],
        [x + 5, y + 4],
        [x - 5, y + 4],
      ],
      color,
      p.ink,
      1,
    );
  }
  return disc(ctx, x, y, 4, null, color, 2.2);
}

function gatehouse(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.46, 0.3, 0, 30, p);
  const arch = [A(-0.15, 0.3, 0)];
  for (let i = 0; i <= 12; i += 1) {
    const t = (Math.PI * i) / 12;
    arch.push(A(-0.15 * Math.cos(t), 0.3, 24 * Math.sin(t)));
  }
  arch.push(A(0.15, 0.3, 0));
  poly(ctx, arch, p.dark, p.stoneDark, 1.5);
  const towerL = at(c.x, c.y, -0.34, 0, 0);
  const towerR = at(c.x, c.y, 0.34, 0, 0);
  box(ctx, towerL[0], towerL[1], 0.12, 0.14, 0, 70, p, {
    right: p.stone,
    left: p.stoneDark,
    top: p.stone,
  });
  box(ctx, towerL[0], towerL[1], 0.14, 0.16, 70, 76, p, {
    right: p.roofDark,
    left: p.roofDark,
    top: p.roof,
  });
  box(ctx, towerR[0], towerR[1], 0.12, 0.14, 0, 70, p, {
    right: p.stone,
    left: p.stoneDark,
    top: p.stone,
  });
  box(ctx, towerR[0], towerR[1], 0.14, 0.16, 70, 76, p, {
    right: p.roofDark,
    left: p.roofDark,
    top: p.roof,
  });
}

function townSquare(ctx, c, p) {
  const A = (u, v, z) => at(c.x, c.y, u, v, z);
  box(ctx, c.x, c.y, 0.46, 0.46, 0, 3, p, { right: p.stone, left: p.stoneDark, top: p.sand });
  box(ctx, c.x, c.y, 0.1, 0.1, 3, 14, p, { right: p.stone, left: p.stoneDark, top: p.stone });
  const [bx, by] = A(0, 0, 14);
  disc(ctx, bx, by, 24, p.stone, p.ink, 1);
  disc(ctx, bx, by, 19, p.water, p.waterDark, 1);
  line(ctx, [bx, by], A(0, 0, 32), p.water, 2.5);
  for (const [u, v] of [
    [-0.3, 0.3],
    [0.3, -0.28],
  ]) {
    const [tx, ty] = A(u, v, 0);
    line(ctx, [tx, ty], [tx, ty - 8], p.wood, 2);
    disc(ctx, tx, ty - 12, 6, p.tree, p.ink, 0.8);
  }
}

const SHAPES = Object.freeze({
  guard_tower: guardTower,
  workshop,
  market_hall: marketHall,
  vault,
  signal_post: signalPost,
  engine_house: engineHouse,
  bridge,
  archive,
  proving_ground: provingGround,
  gatehouse,
  town_square: townSquare,
});

function shapeKey(b) {
  if (typeof b === "string") return Object.hasOwn(SHAPES, b) ? b : "workshop";
  if (b?.shape && Object.hasOwn(SHAPES, b.shape)) return b.shape;
  if (b?.id && Object.hasOwn(SHAPES, b.id)) return b.id;
  return "workshop";
}

function heightOf(b) {
  const key = shapeKey(b);
  return Object.hasOwn(HEIGHT, key) ? HEIGHT[key] : 60;
}

export function buildingCentre(id, tiles = TILES) {
  const tile = tileFor(id, tiles);
  return isoPoint(tile.col + 0.5, tile.row + 0.5);
}

export function buildingAt(ux, uy, buildingsOrIds, tiles = TILES) {
  let best = null;
  for (const item of buildingsOrIds) {
    const id = typeof item === "string" ? item : item.id;
    const c = buildingCentre(id, tiles);
    const top = c.y - heightOf(item);
    if (ux >= c.x - 34 && ux <= c.x + 34 && uy >= top && uy <= c.y + 44) {
      if (!best || c.y > best.y) best = { id, y: c.y };
    }
  }
  return best ? best.id : null;
}

function fitText(ctx, text, maxUnits) {
  const base = String(text ?? "");
  if (ctx.measureText(base).width <= maxUnits) return base;
  let cut = base;
  while (cut.length > 0 && ctx.measureText(`${cut.trimEnd()}…`).width > maxUnits)
    cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function chip(ctx, p, text, x, y, opts) {
  const {
    scale,
    sizePx,
    maxPx,
    bold = false,
    fill = p.surface,
    ink = p.ink,
    stroke = p.line,
    tail = false,
  } = opts;
  const fs = sizePx / scale;
  ctx.font = `${bold ? 700 : 500} ${fs}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const label = fitText(ctx, truncate(text, 60), maxPx / scale);
  const padX = 5 / scale;
  const padY = 3 / scale;
  const w = ctx.measureText(label).width + padX * 2;
  const h = fs * 1.3 + padY * 2;
  roundRect(ctx, x - w / 2, y - h / 2, w, h, Math.min(4 / scale, h / 2));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = PX;
  ctx.stroke();
  if (tail) {
    poly(
      ctx,
      [
        [x - 4 / scale, y + h / 2 - 0.5 / scale],
        [x + 4 / scale, y + h / 2 - 0.5 / scale],
        [x, y + h / 2 + 5 / scale],
      ],
      fill,
      stroke,
      1,
    );
  }
  ctx.fillStyle = ink;
  ctx.fillText(label, x, y);
  return y + h / 2;
}

function drawBuildingLabel(ctx, p, b, c, scale, compact) {
  const [x, y] = at(c.x, c.y, 0, 0.62, 0);
  const fs1 = (compact ? 10 : 11.5) / scale;
  const fs2 = 10.5 / scale;
  const maxUnits = (compact ? 84 : 128) / scale;
  ctx.font = `700 ${fs1}px ${FONT}`;
  const name = fitText(ctx, b.name, maxUnits);
  const w1 = ctx.measureText(name).width;
  ctx.font = `500 ${fs2}px ${FONT}`;
  const level = compact ? "" : `Level ${b.level}`;
  const w2 = ctx.measureText(level).width;
  const padX = 6 / scale;
  const padY = 3 / scale;
  const w = Math.max(w1, w2) + padX * 2;
  const h = (compact ? fs1 * 1.25 : (fs1 + fs2) * 1.25) + padY * 2;
  const top = y + 4 / scale;
  roundRect(ctx, x - w / 2, top, w, h, Math.min(4 / scale, h / 4));
  ctx.fillStyle = p.surface;
  ctx.fill();
  ctx.strokeStyle = p.line;
  ctx.lineWidth = PX;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = p.ink;
  ctx.font = `700 ${fs1}px ${FONT}`;
  ctx.fillText(name, x, top + padY);
  if (!compact) {
    ctx.fillStyle = p.muted;
    ctx.font = `500 ${fs2}px ${FONT}`;
    ctx.fillText(level, x, top + padY + fs1 * 1.25);
  }
}

function drawScaffold(ctx, p, c) {
  const pole = (u, v) => {
    const [x, y] = at(c.x, c.y, u, v, 0);
    return [x, y];
  };
  const bottom = [pole(0.6, -0.3), pole(0.6, 0.3)];
  for (const [x, y] of bottom) line(ctx, [x, y], [x, y - 52], p.warn, 1.6);
  const [ax, ay] = bottom[0];
  const [bx, by] = bottom[1];
  line(ctx, [ax, ay - 26], [bx, by - 26], p.warn, 1.4);
  line(ctx, [ax, ay - 50], [bx, by - 50], p.warn, 1.4);
  line(ctx, [ax, ay - 52], [bx, by - 52], p.warn, 1.4);
}

function drawGround(ctx, p) {
  const cellFill = (c, r) => (r === STREAM_ROW ? p.water : (c + r) % 2 ? p.grassAlt : p.grass);
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      poly(ctx, cellPts(c, r), cellFill(c, r), p.gridLine, 0.7);
    }
  }
}

function cellPts(c, r) {
  return [isoPoint(c, r), isoPoint(c + 1, r), isoPoint(c + 1, r + 1), isoPoint(c, r + 1)].map(
    ({ x, y }) => [x, y],
  );
}

function drawPaths(ctx, p, buildings, tiles) {
  const seen = new Set();
  const bridgeCell = Object.hasOwn(tiles, "bridge") ? tiles.bridge : null;
  const hub = tileFor("town_square", tiles);
  for (const b of buildings) {
    for (const cell of routeCells(tileFor(b.id, tiles), hub)) {
      const key = `${cell.col},${cell.row}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const onWater = cell.row === STREAM_ROW;
      if (onWater && !(bridgeCell && cell.col === bridgeCell.col && cell.row === bridgeCell.row))
        continue;
      poly(ctx, cellPts(cell.col, cell.row), p.path, p.gridLine, 0.7);
    }
  }
}

function drawGroundMarks(ctx, p, b, tiles) {
  const c = buildingCentre(b.id, tiles);
  const h = 0.56;
  const diamond = [
    at(c.x, c.y, -h, -h, 0),
    at(c.x, c.y, h, -h, 0),
    at(c.x, c.y, h, h, 0),
    at(c.x, c.y, -h, h, 0),
  ];
  if (b.active) {
    ctx.globalAlpha = 0.35;
    poly(ctx, diamond, null, p.glow, 9);
    ctx.globalAlpha = 0.9;
    poly(ctx, diamond, null, p.glow, 3);
    ctx.globalAlpha = 1;
  }
  if (b.focused) {
    ctx.setLineDash([4 * PX, 3 * PX]);
    poly(
      ctx,
      diamond.map(([x, y]) => [x, y]),
      null,
      p.focus,
      2,
    );
    ctx.setLineDash([]);
  }
}

function drawBuilding(ctx, p, b, tiles) {
  const c = buildingCentre(b.id, tiles);
  SHAPES[shapeKey(b)](ctx, c, p, b);
  if (b.scaffold) drawScaffold(ctx, p, c);
}

function roleColor(p, role) {
  if (role === "lead") return p.lead;
  if (role === "subagent") return p.subagent;
  if (role === "antigravity" || role === "commit") return p.antigravity;
  return p.muted;
}

function roundedPts(x, y, w, h) {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

function drawVillager(ctx, p, v, now, reduced) {
  const { x: gx, y: gy } = isoPoint(v.col, v.row);
  const walking = v.walking && !reduced;
  const bob = walking ? Math.abs(Math.sin(now / 120)) * 1.2 : 0;
  const stride = walking ? Math.sin(now / 90) * 2.2 : 0;
  const x = gx;
  const y = gy - bob;
  const color = roleColor(p, v.role);
  ctx.globalAlpha = v.alpha * 0.18;
  ctx.beginPath();
  ctx.ellipse(gx, gy + 1, 6, 2.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = p.ink;
  ctx.fill();
  ctx.globalAlpha = v.alpha;
  line(ctx, [x - 2, y - 5], [x - 2 + stride, gy], p.ink, 2);
  line(ctx, [x + 2, y - 5], [x + 2 - stride, gy], p.ink, 2);
  poly(ctx, roundedPts(x - 4.5, y - 15, 9, 10), color, p.ink, 0.8);
  line(ctx, [x + 4, y - 11], [x + 8, y - 5], p.ink, 1.6);
  disc(ctx, x + 8.5, y - 4.5, 1.6, p.wood);
  if (v.role === "antigravity" || v.role === "commit")
    disc(ctx, x, y - 19.5, 7.2, null, color, 1.3);
  disc(ctx, x, y - 19.5, 4.2, p.skin, p.ink, 0.8);
  if (v.role === "lead") {
    ctx.beginPath();
    ctx.arc(x, y - 19.5, 4.6, Math.PI, 0);
    ctx.fillStyle = color;
    ctx.fill();
  }
  if (v.role === "subagent") {
    poly(
      ctx,
      [
        [x + 3, y - 11],
        [x + 6, y - 11],
        [x + 6, y - 8],
        [x + 3, y - 8],
      ],
      p.sand,
      p.ink,
      0.6,
    );
  }
  ctx.globalAlpha = v.alpha;
  if (!v.compact) {
    chip(ctx, p, v.name, x, y - 32, { scale: v.scale, sizePx: 10, maxPx: 120, bold: true });
  }
  if (v.status === "done") {
    ctx.globalAlpha = 1;
    return;
  }
  if (v.status === "waiting") {
    disc(ctx, x + 10, y - 28, 4.5, p.surface, p.ink, 0.8);
    poly(
      ctx,
      [
        [x + 9, y - 30],
        [x + 9, y - 26],
      ],
      null,
      p.ink,
      1.6,
    );
    poly(
      ctx,
      [
        [x + 11, y - 30],
        [x + 11, y - 26],
      ],
      null,
      p.ink,
      1.6,
    );
  }
  if (!v.compact) {
    chip(ctx, p, v.activity, x, y - 47, {
      scale: v.scale,
      sizePx: 10,
      maxPx: 150,
      tail: true,
      stroke: p.ink,
    });
  }
  ctx.globalAlpha = 1;
}

export function drawScene(ctx, frame) {
  const { palette: p, scale, tiles = TILES } = frame;
  const compact = scale < 0.8;
  PX = 1 / scale;
  ctx.save();
  ctx.fillStyle = p.surface;
  ctx.fillRect(WORLD.minX, WORLD.minY, WORLD.width, WORLD.height);
  drawGround(ctx, p);
  drawPaths(ctx, p, frame.buildings, tiles);
  for (const b of frame.buildings) drawGroundMarks(ctx, p, b, tiles);

  const items = [];
  for (const b of frame.buildings) {
    const tile = tileFor(b.id, tiles);
    items.push({ depth: tile.col + tile.row + 1, key: `b:${b.id}`, kind: "b", b });
  }
  for (const v of frame.villagers) {
    items.push({ depth: v.col + v.row + 1, key: `v:${v.id}`, kind: "v", v });
  }
  items.sort((a, b) => a.depth - b.depth || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const item of items) {
    if (item.kind === "b") drawBuilding(ctx, p, item.b, tiles);
    else drawVillager(ctx, p, { ...item.v, scale, compact }, frame.now, frame.reduced);
  }
  for (const b of frame.buildings) {
    if (b.id === "proving_ground") gateLamps(ctx, buildingCentre(b.id, tiles), p, b);
  }
  for (const b of frame.buildings) {
    drawBuildingLabel(ctx, p, b, buildingCentre(b.id, tiles), scale, compact);
  }
  ctx.restore();
}
