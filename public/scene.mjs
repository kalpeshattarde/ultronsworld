// 3D Isometric & Top-Down Canvas 2D engine for Agent Village.
// Features 4-way camera rotation, multi-village neighbour islands, Day/Night hsl() lighting,
// metallic robot agents, realistic tool icons, and working mechanic animations.
import {
  DECOR_LANTERNS,
  DECOR_TREES,
  GRID_SIZE,
  STREAM_ROW,
  boardPaths,
  ringLandmarks,
  ringTerrain,
  TILE_H,
  TILE_W,
  TILES,
  WORLD,
  layoutNeighborhood,
  normalizeAngle,
  projectPoint,
  routeCells,
  tileFor,
  worldToCss,
} from "./layout.mjs";
import { conflictPairs, heatPulse, topicForVillager, truncate } from "./render-model.mjs";

export { worldToCss };

const FONT = 'system-ui, "Segoe UI", Arial, sans-serif';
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
  waterHi: "--v-water-hi",
  wallR: "--v-wall",
  wallL: "--v-wall-dark",
  wallT: "--v-wall-top",
  roof: "--v-roof",
  roofDark: "--v-roof-dark",
  stone: "--v-stone",
  stoneDark: "--v-stone-dark",
  wood: "--v-wood",
  sand: "--v-sand",
  earth: "--v-earth",
  earthDark: "--v-earth-dark",
  metalHi: "--v-metal-hi",
  metal: "--v-metal",
  metalDark: "--v-metal-dark",
  tree: "--v-tree",
  awningA: "--v-awning-a",
  awningB: "--v-awning-b",
  dark: "--v-dark",
  glow: "--v-glow",
  winLit: "--v-win-lit",
  skin: "--v-skin",
  ok: "--v-ok",
  warn: "--v-warn",
  stop: "--v-stop",
  run: "--v-run",
  heat: "--v-heat",
  lead: "--v-lead",
  subagent: "--v-sub",
  antigravity: "--v-ag",
  chatgpt: "--v-openai",
  gemini: "--v-gemini",
  cursor: "--v-cursor",
  local: "--v-local",
  copilot: "--v-copilot",
  aider: "--v-aider",
});

const HEIGHT = Object.freeze({
  guard_tower: 166,
  workshop: 76,
  market_hall: 64,
  vault: 54,
  signal_post: 118,
  engine_house: 88,
  bridge: 40,
  archive: 60,
  proving_ground: 56,
  gatehouse: 88,
  town_square: 54,
});

let PX = 1;

export function readPalette(root = document.documentElement) {
  const style = getComputedStyle(root);
  const out = { isNight: root.dataset?.theme === "night" };
  for (const [key, name] of Object.entries(PALETTE_VARS)) {
    out[key] = style.getPropertyValue(name).trim() || FALLBACK_COLOR;
  }
  return out;
}

function makeProjector({
  angle = 0,
  projection = "iso",
  originCol = 0,
  originRow = 0,
  span = GRID_SIZE,
} = {}) {
  const opts = { angle: normalizeAngle(angle), projection, originCol, originRow, span };
  return {
    ...opts,
    pt(col, row, z = 0) {
      const r = projectPoint(col, row, z, opts);
      return [r.x, r.y];
    },
    tileAt(tileCol, tileRow, u, v, z = 0) {
      const r = projectPoint(tileCol + 0.5 + u, tileRow + 0.5 + v, z, opts);
      return [r.x, r.y];
    },
  };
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
  ctx.arc(x, y, Math.max(0.2, r), 0, Math.PI * 2);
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

/**
 * Draw a 3D prism centered at grid `(tc + 0.5, tr + 0.5)` with automatic 4-angle face sorting.
 * Only camera-facing walls are drawn, shaded left vs right for realistic 3D depth.
 */
function box(ctx, P, tc, tr, du, dv, z0, z1, p, tone = {}) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  const edge = tone.edge ?? p.ink;
  const corners = [
    [-du, -dv],
    [du, -dv],
    [du, dv],
    [-du, dv],
  ];
  const bot = corners.map(([u, v]) => A(u, v, z0));
  const top = corners.map(([u, v]) => A(u, v, z1));

  const faces = [];
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    const midX = (bot[i][0] + bot[j][0]) / 2;
    const midY = (bot[i][1] + bot[j][1]) / 2;
    faces.push({ i, j, midX, midY });
  }
  faces.sort((a, b) => a.midY - b.midY);
  const visible = P.projection === "top" ? faces.slice(3) : faces.slice(2);
  for (const f of visible) {
    const isRight = f.midX >= A(0, 0, z0)[0];
    const fill = isRight ? (tone.right ?? p.wallR) : (tone.left ?? p.wallL);
    poly(ctx, [bot[f.i], bot[f.j], top[f.j], top[f.i]], fill, edge, tone.width ?? 0.9);
  }
  poly(ctx, top, tone.top ?? p.wallT, edge, tone.width ?? 0.9);
}

/** Test if a wall normal `(fu, fv)` on tile `(tc, tr)` faces the camera. */
function isFaceFront(P, tc, tr, fu, fv) {
  const center = P.tileAt(tc, tr, 0, 0, 0);
  const face = P.tileAt(tc, tr, fu, fv, 0);
  return face[1] > center[1] + 0.5;
}

/** Draw a cast ground shadow polygon for a building footprint. */
function drawCastShadow(ctx, P, tc, tr, du, dv, h, p) {
  const A = (u, v) => P.tileAt(tc, tr, u, v, 0);
  const shiftX = Math.min(28, h * 0.24);
  const shiftY = Math.min(14, h * 0.12);
  const pts = [A(-du, -dv), A(du, -dv), A(du, dv), A(-du, dv)].map(([x, y]) => [
    x + shiftX,
    y + shiftY,
  ]);
  ctx.save();
  ctx.globalAlpha = p.isNight ? 0.34 : 0.18;
  poly(ctx, pts, p.dark);
  ctx.restore();
}

function windowColor(p, b) {
  return p.isNight || b?.active ? p.winLit : p.waterDark;
}

function drawRecessedWindow(ctx, P, tc, tr, u0, u1, v, z0, z1, p, b, onU = true) {
  const A = (a, z) => (onU ? P.tileAt(tc, tr, a, v, z) : P.tileAt(tc, tr, v, a, z));
  const frame = [A(u0, z0), A(u1, z0), A(u1, z1), A(u0, z1)];
  poly(ctx, frame, windowColor(p, b), p.ink, 0.8);
  // Window sill & cross mullion for realistic architectural depth
  line(ctx, A(u0, z0), A(u1, z0), p.stone, 1.3);
  const mid = (u0 + u1) / 2;
  line(ctx, A(mid, z0), A(mid, z1), p.ink, 0.6);
}

/** Draw a detailed wall-mounted engineering tool emblem plaque on the visible face. */
function drawWallEmblem(ctx, P, tc, tr, p, kind, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  const pickPos = (candidates) => {
    for (const [u, v, z] of candidates) {
      if (isFaceFront(P, tc, tr, u, v)) return A(u, v, z);
    }
    return A(0, 0, 42);
  };

  if (kind === "guard_tower") {
    const [sx, sy] = pickPos([
      [0, 0.23, 42],
      [0.23, 0, 42],
      [0, -0.23, 42],
      [-0.23, 0, 42],
    ]);
    poly(
      ctx,
      [
        [sx - 6.5, sy - 6.5],
        [sx + 6.5, sy - 6.5],
        [sx + 6.5, sy + 1],
        [sx, sy + 7.5],
        [sx - 6.5, sy + 1],
      ],
      p.stop,
      p.ink,
      0.9,
    );
    poly(
      ctx,
      [
        [sx - 3.5, sy - 3.5],
        [sx + 3.5, sy - 3.5],
        [sx, sy + 4],
      ],
      p.metalHi,
      p.ink,
      0.5,
    );
  } else if (kind === "workshop") {
    const [wx, wy] = pickPos([
      [0.18, 0.37, 20],
      [0.44, 0.14, 20],
      [-0.18, -0.37, 20],
      [-0.44, -0.14, 20],
    ]);
    poly(
      ctx,
      [
        [wx - 8, wy - 6],
        [wx + 8, wy - 6],
        [wx + 8, wy + 6],
        [wx - 8, wy + 6],
      ],
      p.surface,
      p.ink,
      0.8,
    );
    // Realistic crossed spanner wrench & screwdriver icon
    line(ctx, [wx - 5, wy + 3.5], [wx + 5, wy - 3.5], p.metalDark, 2.2);
    disc(ctx, wx + 4.5, wy - 3.5, 2.3, p.metalHi, p.ink, 0.7);
    disc(ctx, wx - 4.5, wy + 3.5, 1.8, p.metalHi, p.ink, 0.7);
    line(ctx, [wx - 5, wy - 3.5], [wx + 4, wy + 3], p.run, 1.8);
    line(ctx, [wx + 4, wy + 3], [wx + 6, wy + 4.5], p.metalHi, 1.2);
  } else if (kind === "market_hall") {
    const [mx, my] = pickPos([
      [0.49, 0.02, 14],
      [0.02, 0.49, 14],
      [-0.49, 0.02, 14],
      [0.02, -0.49, 14],
    ]);
    poly(
      ctx,
      [
        [mx - 9, my - 6.5],
        [mx + 9, my - 6.5],
        [mx + 9, my + 5.5],
        [mx - 9, my + 5.5],
      ],
      windowColor(p, b),
      p.ink,
      0.9,
    );
    line(ctx, [mx - 9, my - 3], [mx + 9, my - 3], p.ink, 0.8);
    line(ctx, [mx - 6, my + 0.5], [mx + 2, my + 0.5], p.run, 1.4);
    line(ctx, [mx - 6, my + 3], [mx + 6, my + 3], p.ink, 0.9);
  } else if (kind === "vault") {
    const [vx, vy] = pickPos([
      [0.42, 0, 14],
      [0, 0.42, 14],
      [-0.42, 0, 14],
      [0, -0.42, 14],
    ]);
    for (const dz of [-4, 0, 4]) {
      poly(
        ctx,
        [
          [vx - 6.5, vy + dz - 1.7],
          [vx + 6.5, vy + dz - 1.7],
          [vx + 6.5, vy + dz + 1.7],
          [vx - 6.5, vy + dz + 1.7],
        ],
        p.water,
        p.ink,
        0.7,
      );
    }
  } else if (kind === "engine_house") {
    const [ex, ey] = pickPos([
      [-0.08, 0.39, 22],
      [0.42, -0.08, 22],
      [0.08, -0.39, 22],
      [-0.42, 0.08, 22],
    ]);
    poly(
      ctx,
      [
        [ex - 9.5, ey - 6.5],
        [ex + 9.5, ey - 6.5],
        [ex + 9.5, ey + 6.5],
        [ex - 9.5, ey + 6.5],
      ],
      p.dark,
      p.metalHi,
      0.9,
    );
    line(ctx, [ex - 5.5, ey - 2], [ex - 2, ey], p.winLit, 1.4);
    line(ctx, [ex - 2, ey], [ex - 5.5, ey + 2], p.winLit, 1.4);
    const blink = reduced || Math.sin(now / 260) > 0;
    if (blink) line(ctx, [ex + 0.5, ey + 2.2], [ex + 5.5, ey + 2.2], p.ok, 1.5);
  } else if (kind === "archive") {
    const [ax, ay] = pickPos([
      [0, 0.33, 39],
      [0.33, 0, 39],
      [0, -0.33, 39],
      [-0.33, 0, 39],
    ]);
    poly(
      ctx,
      [
        [ax - 7, ay - 3.5],
        [ax, ay - 1],
        [ax + 7, ay - 3.5],
        [ax + 7, ay + 3.5],
        [ax, ay + 4.5],
        [ax - 7, ay + 3.5],
      ],
      p.surface,
      p.ink,
      0.8,
    );
    line(ctx, [ax, ay - 1], [ax, ay + 4.5], p.ink, 0.9);
  } else if (kind === "gatehouse") {
    const [gx, gy] = pickPos([
      [0, 0.33, 27],
      [0.33, 0, 27],
      [0, -0.33, 27],
      [-0.33, 0, 27],
    ]);
    line(ctx, [gx - 3, gy + 4], [gx - 3, gy - 4], p.glow, 1.6);
    line(ctx, [gx - 3, gy + 1], [gx + 3.5, gy - 3], p.glow, 1.6);
    disc(ctx, gx - 3, gy - 4, 2, p.surface, p.ink, 0.7);
    disc(ctx, gx + 3.5, gy - 3, 2, p.surface, p.ink, 0.7);
    disc(ctx, gx - 3, gy + 4, 2, p.surface, p.ink, 0.7);
  }
}

function drawSmoke(ctx, x, y, now, p) {
  for (let i = 0; i < 4; i += 1) {
    const phase = (now / 1300 + i * 0.25) % 1;
    ctx.save();
    ctx.globalAlpha = (1 - phase) * 0.48;
    disc(ctx, x + Math.sin(phase * 5 + i) * 4, y - phase * 26, 2.5 + phase * 4.5, p.surface);
    ctx.restore();
  }
}

function drawGear(ctx, gx, gy, r, teeth, spin, p, accent = p.stone) {
  disc(ctx, gx, gy, r, accent, p.ink, 1.2);
  for (let k = 0; k < teeth; k += 1) {
    const a = spin + (k * Math.PI * 2) / teeth;
    line(
      ctx,
      [gx + Math.cos(a) * (r * 0.45), gy + Math.sin(a) * (r * 0.45)],
      [gx + Math.cos(a) * (r + 2.4), gy + Math.sin(a) * (r + 2.4)],
      p.ink,
      1.6,
    );
  }
  disc(ctx, gx, gy, r * 0.35, p.metalDark, p.ink, 0.8);
}

function guardTower(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.28, 0.28, 130, p);
  // Stepped stone foundation plinth
  box(ctx, P, tc, tr, 0.32, 0.32, 0, 8, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  // Tower shaft
  box(ctx, P, tc, tr, 0.21, 0.21, 8, 98, p);
  // Recessed glowing watch slits on whichever faces look toward camera
  if (isFaceFront(P, tc, tr, 0, 0.21))
    drawRecessedWindow(ctx, P, tc, tr, -0.05, 0.05, 0.215, 58, 78, p, b, true);
  if (isFaceFront(P, tc, tr, 0.21, 0))
    drawRecessedWindow(ctx, P, tc, tr, -0.05, 0.05, 0.215, 58, 78, p, b, false);
  if (isFaceFront(P, tc, tr, 0, -0.21))
    drawRecessedWindow(ctx, P, tc, tr, -0.05, 0.05, -0.215, 58, 78, p, b, true);
  if (isFaceFront(P, tc, tr, -0.21, 0))
    drawRecessedWindow(ctx, P, tc, tr, -0.05, 0.05, -0.215, 58, 78, p, b, false);

  // Machicolated parapet balcony
  box(ctx, P, tc, tr, 0.31, 0.31, 98, 108, p, { right: p.roofDark, left: p.roof, top: p.wallT });
  box(ctx, P, tc, tr, 0.17, 0.17, 108, 126, p);

  // 3D Pyramid spire sorted cleanly by face
  const apex = A(0, 0, 152);
  const bPts = [A(-0.19, -0.19, 126), A(0.19, -0.19, 126), A(0.19, 0.19, 126), A(-0.19, 0.19, 126)];
  const tris = [0, 1, 2, 3].map((i) => {
    const j = (i + 1) % 4;
    return {
      pts: [bPts[i], bPts[j], apex],
      cy: (bPts[i][1] + bPts[j][1]) / 2,
      cx: (bPts[i][0] + bPts[j][0]) / 2,
    };
  });
  tris.sort((x, y) => x.cy - y.cy);
  tris.slice(2).forEach((t) => {
    poly(ctx, t.pts, t.cx >= apex[0] ? p.roofDark : p.roof, p.ink, 0.8);
  });

  // Rotating security radar sweep & pennant flag
  line(ctx, apex, A(0, 0, 172), p.metalHi, 1.6);
  const wave = reduced ? 0 : Math.sin(now / 260) * 2.4;
  const top = A(0, 0, 172);
  const mid = A(0.16, 0, 165);
  poly(ctx, [top, [mid[0], mid[1] + wave], A(0, 0, 159)], p.stop, p.ink, 0.6);
  if (b.active && !reduced) {
    const sweep = (now / 450) % (Math.PI * 2);
    ctx.save();
    ctx.globalAlpha = 0.35;
    line(ctx, apex, [apex[0] + Math.cos(sweep) * 20, apex[1] + Math.sin(sweep) * 10], p.stop, 2);
    ctx.restore();
  }
  drawWallEmblem(ctx, P, tc, tr, p, "guard_tower", b, now, reduced);
}

function workshop(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.44, 0.36, 62, p);
  box(ctx, P, tc, tr, 0.45, 0.37, 0, 4, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  box(ctx, P, tc, tr, 0.42, 0.34, 4, 38, p);

  // 3D Gable roof (depth-sorted planes so all 4 camera angles render cleanly)
  const rh = 28;
  const rLeft = [
    A(-0.44, -0.36, 37),
    A(0.44, -0.36, 37),
    A(0.44, 0, 38 + rh),
    A(-0.44, 0, 38 + rh),
  ];
  const rRight = [A(-0.44, 0.36, 37), A(0.44, 0.36, 37), A(0.44, 0, 38 + rh), A(-0.44, 0, 38 + rh)];
  const gA = [A(0.42, -0.34, 38), A(0.42, 0.34, 38), A(0.42, 0, 38 + rh)];
  const gB = [A(-0.42, -0.34, 38), A(-0.42, 0.34, 38), A(-0.42, 0, 38 + rh)];
  const planes = [
    { pts: rLeft, fill: p.roofDark, y: (rLeft[0][1] + rLeft[2][1]) / 2 },
    { pts: rRight, fill: p.roof, y: (rRight[0][1] + rRight[2][1]) / 2 },
    { pts: gA, fill: p.wallR, y: gA[2][1] + 2 },
    { pts: gB, fill: p.wallL, y: gB[2][1] + 2 },
  ].sort((x, y) => x.y - y.y);
  for (const pl of planes) poly(ctx, pl.pts, pl.fill, p.ink, 0.9);
  line(ctx, A(-0.44, 0, 38 + rh), A(0.44, 0, 38 + rh), p.stone, 1.8);

  // Brick/stone chimney + smoke (drawn after roof ridge when on front slope, or atop ridge)
  const drawChimney = () => {
    box(ctx, P, tc + 0.22, tr - 0.14, 0.07, 0.07, 46, 38 + rh + 12, p, {
      right: p.stoneDark,
      left: p.stone,
      top: p.dark,
    });
    if (b.active && !reduced) {
      const [sx, sy] = A(0.22, -0.14, 38 + rh + 14);
      drawSmoke(ctx, sx, sy, now, p);
    }
  };
  drawChimney();

  // Front bay door & sunlit mullion window
  if (isFaceFront(P, tc, tr, 0, 0.34)) {
    poly(
      ctx,
      [A(-0.14, 0.345, 4), A(0.1, 0.345, 4), A(0.1, 0.345, 22), A(-0.14, 0.345, 22)],
      p.dark,
      p.ink,
      0.8,
    );
    drawRecessedWindow(ctx, P, tc, tr, -0.35, -0.2, 0.345, 13, 26, p, b, true);
  }
  if (isFaceFront(P, tc, tr, 0, -0.34)) {
    drawRecessedWindow(ctx, P, tc, tr, -0.3, -0.12, -0.345, 13, 26, p, b, true);
  }
  drawWallEmblem(ctx, P, tc, tr, p, "workshop", b, now, reduced);
}

function marketHall(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.5, 0.44, 36, p);
  box(ctx, P, tc, tr, 0.48, 0.42, 0, 28, p);
  // Striped 3D awnings on front v=+0.42 and u=+0.48 when facing viewer
  if (isFaceFront(P, tc, tr, 0, 0.42)) {
    const steps = 6;
    const span = 0.96 / steps;
    for (let k = 0; k < steps; k += 1) {
      const u0 = -0.48 + k * span;
      const u1 = u0 + span;
      poly(
        ctx,
        [A(u0, 0.42, 22), A(u1, 0.42, 22), A(u1, 0.57, 14), A(u0, 0.57, 14)],
        k % 2 === 0 ? p.awningA : p.awningB,
        p.ink,
        0.7,
      );
    }
  }
  if (isFaceFront(P, tc, tr, 0, -0.42)) {
    poly(
      ctx,
      [A(-0.14, -0.425, 0), A(0.14, -0.425, 0), A(0.14, -0.425, 19), A(-0.14, -0.425, 19)],
      p.dark,
      p.ink,
      0.8,
    );
    drawRecessedWindow(ctx, P, tc, tr, 0.22, 0.38, -0.425, 10, 21, p, b, true);
  }
  // Roof parapet & glass skylight
  box(ctx, P, tc, tr, 0.51, 0.46, 28, 33, p, { right: p.roofDark, left: p.roof, top: p.roof });
  box(ctx, P, tc, tr, 0.28, 0.22, 33, 40, p, {
    right: windowColor(p, b),
    left: p.water,
    top: p.waterHi,
  });
  drawWallEmblem(ctx, P, tc, tr, p, "market_hall", b, now, reduced);
}

function vault(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.44, 0.44, 32, p);
  box(ctx, P, tc, tr, 0.43, 0.43, 0, 4, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  box(ctx, P, tc, tr, 0.4, 0.4, 4, 28, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  // Armored rooftop cooling unit
  box(ctx, P, tc, tr, 0.22, 0.22, 28, 34, p, { right: p.metalDark, left: p.metal, top: p.metalHi });
  if (isFaceFront(P, tc, tr, 0, 0.4)) {
    const [dx, dy] = A(0, 0.41, 16);
    disc(ctx, dx, dy, 8.5, p.metalDark, p.ink, 1.2);
    disc(ctx, dx, dy, 6.2, p.metal, p.ink, 0.8);
    line(ctx, [dx - 4, dy], [dx + 4, dy], p.metalHi, 1.3);
    line(ctx, [dx, dy - 4], [dx, dy + 4], p.metalHi, 1.3);
    disc(ctx, dx, dy, 2, b.active ? p.ok : p.sand, p.ink, 0.7);
  }
  drawWallEmblem(ctx, P, tc, tr, p, "vault", b, now, reduced);
}

function signalPost(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.2, 0.2, 100, p);
  box(ctx, P, tc, tr, 0.17, 0.17, 0, 14, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  line(ctx, A(-0.05, 0, 14), A(0, 0, 98), p.metalDark, 2.2);
  line(ctx, A(0.05, 0, 14), A(0, 0, 98), p.metal, 2.2);
  line(ctx, A(-0.15, 0, 84), A(0.15, 0, 84), p.metalHi, 2);
  const lamp = A(0, 0, 104);
  const pulse = b.active && !reduced ? 0.55 + 0.45 * Math.sin(now / 240) : 1;
  if (b.active || p.isNight) {
    ctx.save();
    ctx.globalAlpha = 0.28 * pulse;
    disc(ctx, lamp[0], lamp[1], 16, p.glow);
    ctx.restore();
  }
  disc(ctx, lamp[0], lamp[1], 5.2, b.active || p.isNight ? p.glow : p.muted, p.ink, 1);
}

function engineHouse(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.44, 0.4, 72, p);
  box(ctx, P, tc, tr, 0.44, 0.4, 0, 4, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  box(ctx, P, tc, tr, 0.4, 0.36, 4, 46, p);
  box(ctx, P, tc, tr, 0.44, 0.4, 46, 51, p, { right: p.roofDark, left: p.roof, top: p.roofDark });
  const drawSkylight = () =>
    box(ctx, P, tc, tr, 0.22, 0.16, 51, 58, p, {
      right: p.metalDark,
      left: windowColor(p, b),
      top: p.metalHi,
    });
  const drawStack = () => {
    box(ctx, P, tc - 0.22, tr - 0.2, 0.06, 0.06, 51, 76, p, {
      right: p.metalDark,
      left: p.metal,
      top: p.dark,
    });
    if (b.active && !reduced) {
      const [sx, sy] = A(-0.22, -0.2, 78);
      drawSmoke(ctx, sx, sy, now, p);
    }
  };
  if (isFaceFront(P, tc, tr, -0.22, -0.2)) {
    drawSkylight();
    drawStack();
  } else {
    drawStack();
    drawSkylight();
  }
  // Interlocking rotating brass/steel gears on visible front side
  const spin = b.active && !reduced ? now / 360 : 0;
  const gearFace = isFaceFront(P, tc, tr, 0.4, 0) ? 0.41 : -0.41;
  if (isFaceFront(P, tc, tr, gearFace, 0)) {
    const [g1x, g1y] = A(gearFace, -0.08, 28);
    const [g2x, g2y] = A(gearFace, 0.16, 17);
    drawGear(ctx, g1x, g1y, 8.5, 6, spin, p, p.sand);
    drawGear(ctx, g2x, g2y, 5.8, 5, -spin * 1.4, p, p.metal);
  }
  drawWallEmblem(ctx, P, tc, tr, p, "engine_house", b, now, reduced);
}

function bridge(ctx, P, tc, tr, p) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  box(ctx, P, tc, tr, 0.18, 0.48, 0, 20, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  if (isFaceFront(P, tc, tr, 0.18, 0)) {
    const arch = [A(0.18, -0.3, 0)];
    for (let i = 0; i <= 12; i += 1) {
      const t = (Math.PI * i) / 12;
      arch.push(A(0.18, -0.3 * Math.cos(t), 12 * Math.sin(t)));
    }
    arch.push(A(0.18, 0.3, 0));
    poly(ctx, arch, p.waterDark, p.stoneDark, 1.4);
  }
  box(ctx, P, tc, tr, 0.22, 0.5, 20, 25, p, { right: p.stoneDark, left: p.stone, top: p.path });
}

function archive(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.44, 0.34, 46, p);
  box(ctx, P, tc, tr, 0.44, 0.34, 0, 4, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  box(ctx, P, tc, tr, 0.42, 0.3, 4, 34, p);
  box(ctx, P, tc, tr, 0.45, 0.33, 34, 40, p, { right: p.roofDark, left: p.roof, top: p.roofDark });
  if (isFaceFront(P, tc, tr, 0, 0.31)) {
    const front = 0.31;
    poly(ctx, [A(-0.42, front, 34), A(0.42, front, 34), A(0, front, 46)], p.roof, p.ink, 0.8);
    for (const u of [-0.3, -0.1, 0.1, 0.3]) {
      poly(
        ctx,
        [
          A(u - 0.032, front, 4),
          A(u + 0.032, front, 4),
          A(u + 0.032, front, 31),
          A(u - 0.032, front, 31),
        ],
        p.wallT,
        p.ink,
        0.7,
      );
    }
    poly(
      ctx,
      [A(-0.07, front, 4), A(0.07, front, 4), A(0.07, front, 20), A(-0.07, front, 20)],
      p.dark,
    );
  }
  drawWallEmblem(ctx, P, tc, tr, p, "archive", b, now, reduced);
}

const GATE_POST_V = -0.36;

function gatePostU(i, n) {
  return n <= 1 ? 0 : -0.36 + (i * 0.72) / (n - 1);
}

function provingGround(ctx, P, tc, tr, p, b) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  box(ctx, P, tc, tr, 0.47, 0.47, 0, 6, p, { right: p.stoneDark, left: p.sand, top: p.sand });
  const gates = b.gates ?? [];
  gates.forEach((gate, i) => {
    const u = gatePostU(i, gates.length);
    line(ctx, A(u, GATE_POST_V, 6), A(u, GATE_POST_V, 36), p.metalDark, 2.6);
  });
}

function gateLamps(ctx, P, tc, tr, p, b) {
  const gates = b.gates ?? [];
  gates.forEach((gate, i) => {
    const [lx, ly] = P.tileAt(tc, tr, gatePostU(i, gates.length), GATE_POST_V, 40);
    drawLamp(ctx, lx, ly, gate, p);
  });
}

function drawLamp(ctx, x, y, gate, p) {
  const token = gate.token;
  const color = p[token] ?? p.muted;
  if (gate.shape === "circle") return disc(ctx, x, y, 4.8, color, p.ink, 1);
  if (gate.shape === "square") {
    return poly(
      ctx,
      [
        [x - 4.2, y - 4.2],
        [x + 4.2, y - 4.2],
        [x + 4.2, y + 4.2],
        [x - 4.2, y + 4.2],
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
        [x, y - 5.2],
        [x + 5.2, y + 4],
        [x - 5.2, y + 4],
      ],
      color,
      p.ink,
      1,
    );
  }
  return disc(ctx, x, y, 4.2, null, color, 2.2);
}

function gatehouse(ctx, P, tc, tr, p, b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  drawCastShadow(ctx, P, tc, tr, 0.48, 0.34, 78, p);
  box(ctx, P, tc, tr, 0.46, 0.3, 0, 32, p);
  if (isFaceFront(P, tc, tr, 0, 0.3)) {
    const arch = [A(-0.15, 0.31, 0)];
    for (let i = 0; i <= 12; i += 1) {
      const t = (Math.PI * i) / 12;
      arch.push(A(-0.15 * Math.cos(t), 0.31, 24 * Math.sin(t)));
    }
    arch.push(A(0.15, 0.31, 0));
    poly(ctx, arch, p.dark, p.stoneDark, 1.5);
  }
  for (const u of [-0.34, 0.34]) {
    box(ctx, P, tc + u, tr, 0.12, 0.14, 0, 72, p, {
      right: p.stoneDark,
      left: p.stone,
      top: p.stone,
    });
    box(ctx, P, tc + u, tr, 0.14, 0.16, 72, 79, p, {
      right: p.roofDark,
      left: p.roof,
      top: p.roof,
    });
    if (isFaceFront(P, tc, tr, 0, 0.15)) {
      const [wx, wy] = A(u, 0.15, 54);
      disc(ctx, wx, wy, 2.5, windowColor(p, b), p.ink, 0.7);
    }
  }
  drawWallEmblem(ctx, P, tc, tr, p, "gatehouse", b, now, reduced);
}

function townSquare(ctx, P, tc, tr, p, _b, now, reduced) {
  const A = (u, v, z) => P.tileAt(tc, tr, u, v, z);
  box(ctx, P, tc, tr, 0.47, 0.47, 0, 3.5, p, { right: p.stoneDark, left: p.stone, top: p.sand });
  box(ctx, P, tc, tr, 0.11, 0.11, 3.5, 16, p, { right: p.stoneDark, left: p.stone, top: p.stone });
  const [bx, by] = A(0, 0, 14);
  disc(ctx, bx, by, 24, p.stone, p.ink, 1);
  disc(ctx, bx, by, 18.5, p.water, p.waterDark, 1);
  const jetH = reduced ? 34 : 32 + Math.sin(now / 220) * 3.5;
  line(ctx, [bx, by], A(0, 0, jetH), p.waterHi, 2.8);
  if (!reduced) {
    const spread = 6 + Math.sin(now / 260) * 2;
    line(ctx, A(0, 0, jetH), [bx - spread, by - 4], p.water, 1.4);
    line(ctx, A(0, 0, jetH), [bx + spread, by - 4], p.water, 1.4);
    disc(ctx, bx - spread, by - 2 + ((now / 150) % 4), 1.3, p.waterHi);
    disc(ctx, bx + spread, by - 2 + ((now / 170) % 4), 1.3, p.waterHi);
  }
  for (const [u, v] of [
    [-0.31, 0.31],
    [0.31, -0.29],
  ]) {
    const [tx, ty] = A(u, v, 0);
    line(ctx, [tx, ty], [tx, ty - 9], p.wood, 2.2);
    disc(ctx, tx, ty - 13, 6.2, p.tree, p.ink, 0.8);
    disc(ctx, tx - 2, ty - 15, 3, p.grass, null);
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
  return Object.hasOwn(HEIGHT, key) ? HEIGHT[key] : 64;
}

export function buildingCentre(id, tiles = TILES, cameraOpts = {}) {
  const tile = tileFor(id, tiles);
  return projectPoint(tile.col + 0.5, tile.row + 0.5, 0, cameraOpts);
}

export function buildingAt(ux, uy, buildingsOrIds, tiles = TILES, cameraOpts = {}) {
  const list = Array.isArray(buildingsOrIds) ? buildingsOrIds : [];
  let best = null;
  for (const item of list) {
    const id = typeof item === "string" ? item : item.id;
    const islOpts = item?._islOpts ?? cameraOpts;
    const c = buildingCentre(id, item?._tiles ?? tiles, islOpts);
    const h = islOpts.projection === "top" ? heightOf(item) * 0.25 + 24 : heightOf(item);
    const top = c.y - h;
    if (ux >= c.x - 36 && ux <= c.x + 36 && uy >= top && uy <= c.y + 44) {
      if (!best || c.y > best.y) best = { id: item?._hitKey ?? id, y: c.y };
    }
  }
  return best ? best.id : null;
}

/** Hit-test robot agents in projected world coordinates, preferring closest match. */
export function villagerAt(ux, uy, villagers = [], cameraOpts = {}) {
  let best = null;
  for (const v of villagers) {
    const pt = projectPoint(v.col, v.row, 0, v._islOpts ?? cameraOpts);
    if (ux >= pt.x - 16 && ux <= pt.x + 16 && uy >= pt.y - 34 && uy <= pt.y + 8) {
      const dist = Math.hypot(ux - pt.x, uy - (pt.y - 12));
      if (!best || dist < best.dist) best = { id: v.id, dist };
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

function drawBuildingLabel(ctx, p, b, P, tile, scale, compact) {
  const [x, y] = P.tileAt(tile.col, tile.row, 0, 0.62, 0);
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

function drawScaffold(ctx, P, tc, tr, p) {
  const pole = (u, v, z = 0) => P.tileAt(tc, tr, u, v, z);
  for (const [u, v] of [
    [0.58, -0.32],
    [0.58, 0.32],
  ]) {
    line(ctx, pole(u, v, 0), pole(u, v, 54), p.warn, 1.6);
  }
  line(ctx, pole(0.58, -0.32, 26), pole(0.58, 0.32, 26), p.warn, 1.4);
  line(ctx, pole(0.58, -0.32, 52), pole(0.58, 0.32, 52), p.warn, 1.4);
}

function cellPts(P, c, r, z = 0) {
  return [P.pt(c, r, z), P.pt(c + 1, r, z), P.pt(c + 1, r + 1, z), P.pt(c, r + 1, z)];
}

/** Ground cell range of an island: `lo..hi` (0..10 for a compact 9x9 clearing and its rim). */
function groundOf(isl) {
  const lo = Number.isFinite(isl?.lo) ? isl.lo : 0;
  const hi = Number.isFinite(isl?.hi) ? isl.hi : GRID_SIZE - 1;
  return { lo, hi, end: hi + 1, mid: (lo + hi + 1) / 2 };
}

/** Draw the extruded 3D earth/stone plinth beneath a village island of any board size. */
function drawIslandPlinth(ctx, P, p, now, reduced, isl) {
  const { lo: a, end: b, mid } = groundOf(isl);
  if (P.projection === "top") {
    poly(
      ctx,
      [P.pt(a, a, 0), P.pt(b, a, 0), P.pt(b, b, 0), P.pt(a, b, 0)],
      p.earthDark,
      p.ink,
      1.6,
    );
    return;
  }
  const corners = [P.pt(a, a, 0), P.pt(b, a, 0), P.pt(b, b, 0), P.pt(a, b, 0)];
  const base = [P.pt(a, a, -24), P.pt(b, a, -24), P.pt(b, b, -24), P.pt(a, b, -24)];
  const faces = [];
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    faces.push({
      i,
      j,
      midX: (corners[i][0] + corners[j][0]) / 2,
      midY: (corners[i][1] + corners[j][1]) / 2,
    });
  }
  faces.sort((a, b) => a.midY - b.midY);
  const centerX = P.pt(mid, mid, 0)[0];
  for (const f of faces.slice(2)) {
    const fill = f.midX >= centerX ? p.earthDark : p.earth;
    poly(ctx, [corners[f.i], corners[f.j], base[f.j], base[f.i]], fill, p.ink, 1.1);
  }
  // Cascading waterfall accent at river edges
  for (const edgeCol of [a, b]) {
    const topA = P.pt(edgeCol, STREAM_ROW, 0);
    const topB = P.pt(edgeCol, STREAM_ROW + 1, 0);
    const midY = (topA[1] + topB[1]) / 2;
    if (midY > P.pt(mid, mid, 0)[1]) {
      const botA = P.pt(edgeCol, STREAM_ROW, -24);
      const botB = P.pt(edgeCol, STREAM_ROW + 1, -24);
      poly(ctx, [topA, topB, botB, botA], p.waterDark, p.ink, 0.7);
      if (!reduced) {
        const drop = ((now / 300) % 1) * 18;
        disc(ctx, (topA[0] + topB[0]) / 2, midY + drop, 2.2, p.waterHi);
      }
    }
  }
}

function drawGround(ctx, P, p, now, reduced, isl) {
  const { lo, hi } = groundOf(isl);
  const cellFill = (c, r) =>
    r === STREAM_ROW ? p.water : (((c + r) % 2) + 2) % 2 ? p.grassAlt : p.grass;
  const terrain = new Map(ringTerrain(isl?.board ?? 9).map((t) => [`${t.col},${t.row}`, t]));
  for (let r = lo; r <= hi; r += 1) {
    for (let c = lo; c <= hi; c += 1) {
      const patch = terrain.get(`${c},${r}`);
      if (patch) {
        drawTerrainPatch(ctx, P, p, patch);
        continue;
      }
      const z = r === STREAM_ROW ? -2 : 0;
      poly(ctx, cellPts(P, c, r, z), cellFill(c, r), p.gridLine, 0.65);
      if (r === STREAM_ROW) {
        const [rx, ry] = P.tileAt(c, r, 0, 0, -2);
        const shift = reduced ? 0 : Math.sin(now / 420 + c * 0.9) * 5;
        line(ctx, [rx - 9 + shift, ry], [rx + 7 + shift, ry], p.waterHi, 1.2);
      }
    }
  }
}

/** A farmland (crop rows) or meadow cell in a grown village's outer rings. */
function drawTerrainPatch(ctx, P, p, t) {
  if (t.kind !== "field") {
    poly(ctx, cellPts(P, t.col, t.row, 0), p.grassAlt, p.gridLine, 0.65);
    for (const [u, v, color] of [
      [-0.25, -0.2, p.sand],
      [0.2, -0.05, p.awningA],
      [-0.05, 0.25, p.winLit],
      [0.28, 0.3, p.sand],
    ]) {
      const [x, y] = P.tileAt(t.col, t.row, u, v, 0.5);
      disc(ctx, x, y, 1.6, color);
    }
    return;
  }
  poly(ctx, cellPts(P, t.col, t.row, 0), p.earth, p.gridLine, 0.65);
  for (let i = 0; i < 4; i += 1) {
    const k = -0.36 + i * 0.24;
    const a =
      t.dir === "col"
        ? P.tileAt(t.col, t.row, k, -0.42, 0.6)
        : P.tileAt(t.col, t.row, -0.42, k, 0.6);
    const b =
      t.dir === "col" ? P.tileAt(t.col, t.row, k, 0.42, 0.6) : P.tileAt(t.col, t.row, 0.42, k, 0.6);
    line(ctx, a, b, i % 2 ? p.sand : p.grass, 2.2);
  }
}

function drawPaths(ctx, P, p, buildings, tiles, board = 0) {
  const seen = new Set();
  const bridgeCell = Object.hasOwn(tiles, "bridge") ? tiles.bridge : null;
  const hub = tileFor("town_square", tiles);
  const draw = (cell) => {
    const key = `${cell.col},${cell.row}`;
    if (seen.has(key)) return;
    seen.add(key);
    const onWater = cell.row === STREAM_ROW;
    if (onWater && !(bridgeCell && cell.col === bridgeCell.col && cell.row === bridgeCell.row))
      return;
    poly(ctx, cellPts(P, cell.col, cell.row, 0.4), p.path, p.gridLine, 0.7);
  };
  for (const b of buildings) {
    for (const cell of routeCells(tileFor(b.id, tiles), hub)) draw(cell);
  }
  // A grown village's avenues and landmark lanes
  for (const cell of boardPaths(board)) draw(cell);
}

function drawNeighborRoads(ctx, neighborhood, p, angle, projection) {
  if (!neighborhood.roads?.length) return;
  const P = makeProjector({
    angle,
    projection,
    originCol: 0,
    originRow: 0,
    span: neighborhood.span,
  });
  for (const road of neighborhood.roads) {
    for (const cell of road.cells) {
      poly(ctx, cellPts(P, cell.col, cell.row, 0), p.stoneDark, p.ink, 0.8);
      poly(ctx, cellPts(P, cell.col, cell.row, 2), p.path, p.gridLine, 0.7);
      const [lx, ly] = P.tileAt(cell.col, cell.row, 0, 0, 2);
      disc(ctx, lx, ly - 10, 2.3, p.isNight ? p.winLit : p.sand, p.ink, 0.7);
      line(ctx, [lx, ly], [lx, ly - 9], p.metalDark, 1.3);
    }
  }
}

/** Trees along the rim of a grown island, every few cells, clear of buildings and roads. */
function rimTrees(isl, occupied) {
  const { lo, hi } = groundOf(isl);
  if (lo >= 0) return [];
  const out = [];
  for (let k = lo; k <= hi; k += 1) {
    for (const [c, r] of [
      [k, lo],
      [k, hi],
      [lo, k],
      [hi, k],
    ]) {
      if (r === STREAM_ROW || c === 5 || r === 5 || occupied.has(`${c},${r}`)) continue;
      if ((((c * 7 + r * 13) % 3) + 3) % 3 !== 0) continue;
      occupied.add(`${c},${r}`);
      out.push({ col: c, row: r });
    }
  }
  return out;
}

function drawDecor(ctx, P, p, tiles, now, reduced, isl = null) {
  const occupied = new Set(Object.values(tiles).map((t) => `${t.col},${t.row}`));
  const landmarks = ringLandmarks(isl?.board ?? 9);
  for (const lm of landmarks) occupied.add(`${lm.col},${lm.row}`);
  for (const t of ringTerrain(isl?.board ?? 9)) {
    if (t.kind === "field") occupied.add(`${t.col},${t.row}`);
  }
  for (const tree of [...DECOR_TREES, ...rimTrees(isl, new Set(occupied))]) {
    if (occupied.has(`${tree.col},${tree.row}`) || tree.row === STREAM_ROW) continue;
    const [tx, ty] = P.tileAt(tree.col, tree.row, 0, 0, 0);
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.ellipse(tx + 4, ty + 2, 7.5, 3.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = p.dark;
    ctx.fill();
    ctx.restore();
    line(ctx, [tx, ty], [tx, ty - 13], p.wood, 2.4);
    disc(ctx, tx, ty - 17, 8, p.tree, p.ink, 0.8);
    disc(ctx, tx - 3.5, ty - 14.5, 4.8, p.tree, p.ink, 0.7);
    disc(ctx, tx + 2.5, ty - 20, 4.2, p.grass, null);
  }
  for (const lamp of DECOR_LANTERNS) {
    if (occupied.has(`${lamp.col},${lamp.row}`) || lamp.row === STREAM_ROW) continue;
    const [lx, ly] = P.tileAt(lamp.col, lamp.row, 0, 0, 0);
    line(ctx, [lx, ly], [lx, ly - 16], p.metalDark, 1.9);
    if (p.isNight) {
      const pulse = reduced ? 1 : 0.86 + 0.14 * Math.sin(now / 360 + lamp.col);
      ctx.save();
      ctx.globalAlpha = 0.24 * pulse;
      disc(ctx, lx, ly - 18, 17, p.winLit);
      ctx.globalAlpha = 0.14 * pulse;
      ctx.beginPath();
      ctx.ellipse(lx, ly + 1, 13, 6, 0, 0, Math.PI * 2);
      ctx.fillStyle = p.winLit;
      ctx.fill();
      ctx.restore();
    }
    disc(ctx, lx, ly - 18, 3.2, p.isNight ? p.winLit : p.sand, p.ink, 0.8);
  }
  for (const lm of landmarks) drawRingLandmark(ctx, P, p, lm, now, reduced);
}

/** Flat sketches of the growth-ring landmarks (the 3D village builds them in full). */
function drawRingLandmark(ctx, P, p, lm, now, reduced) {
  const [x, y] = P.tileAt(lm.col, lm.row, 0, 0, 0);
  const t = reduced ? 0 : now / 1000;
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.ellipse(x + 3, y + 2, 13, 5.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = p.dark;
  ctx.fill();
  ctx.restore();
  if (lm.id === "wind_turbine") {
    poly(
      ctx,
      [
        [x - 3, y],
        [x + 3, y],
        [x + 1.2, y - 46],
        [x - 1.2, y - 46],
      ],
      p.metalHi,
      p.ink,
      0.8,
    );
    for (let i = 0; i < 3; i += 1) {
      const a = t * 1.4 + (i * Math.PI * 2) / 3;
      line(ctx, [x, y - 46], [x + Math.cos(a) * 19, y - 46 + Math.sin(a) * 19], p.metalHi, 2.2);
    }
    disc(ctx, x, y - 46, 2.6, p.metal, p.ink, 0.8);
  } else if (lm.id === "water_tower") {
    for (const dx of [-8, 8]) line(ctx, [x + dx, y], [x + dx * 0.6, y - 24], p.metalDark, 1.8);
    poly(
      ctx,
      [
        [x - 11, y - 24],
        [x + 11, y - 24],
        [x + 11, y - 38],
        [x - 11, y - 38],
      ],
      p.metal,
      p.ink,
      0.9,
    );
    poly(
      ctx,
      [
        [x - 12, y - 38],
        [x + 12, y - 38],
        [x, y - 47],
      ],
      p.roofDark,
      p.ink,
      0.9,
    );
  } else if (lm.id === "observatory") {
    poly(
      ctx,
      [
        [x - 12, y],
        [x + 12, y],
        [x + 12, y - 15],
        [x - 12, y - 15],
      ],
      p.stone,
      p.ink,
      0.9,
    );
    ctx.beginPath();
    ctx.arc(x, y - 15, 12, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = p.awningA;
    ctx.fill();
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 0.9 * PX;
    ctx.stroke();
    line(ctx, [x + 2, y - 20], [x + 13, y - 32], p.metalDark, 3);
  } else if (lm.id === "relay_mast") {
    poly(
      ctx,
      [
        [x - 7, y],
        [x + 7, y],
        [x + 1.5, y - 52],
        [x - 1.5, y - 52],
      ],
      null,
      p.stop,
      1.2,
    );
    for (let k = 1; k < 6; k += 1) {
      const yy = y - k * 9;
      const w = 7 - k * 1.05;
      line(ctx, [x - w, yy], [x + w, yy], p.metalHi, 0.9);
    }
    const on = reduced || Math.sin(t * 2.2) > 0.4;
    disc(ctx, x, y - 54, 2.6, on ? p.stop : p.metalDark, p.ink, 0.7);
  } else if (lm.id === "monument") {
    poly(
      ctx,
      [
        [x - 13, y],
        [x + 13, y],
        [x + 9, y - 6],
        [x - 9, y - 6],
      ],
      p.stoneDark,
      p.ink,
      0.9,
    );
    poly(
      ctx,
      [
        [x - 4.5, y - 6],
        [x + 4.5, y - 6],
        [x + 2.4, y - 42],
        [x - 2.4, y - 42],
      ],
      p.stone,
      p.ink,
      0.9,
    );
    poly(
      ctx,
      [
        [x - 2.4, y - 42],
        [x + 2.4, y - 42],
        [x, y - 48],
      ],
      p.sand,
      p.ink,
      0.8,
    );
    line(ctx, [x, y - 10], [x, y - 38], p.stop, 1.4);
  } else if (lm.id === "solar_farm") {
    for (const [dx, dy] of [
      [-9, -3],
      [9, -3],
      [-9, 5],
      [9, 5],
    ]) {
      const px = x + dx;
      const py = y + dy;
      poly(
        ctx,
        [
          [px - 7, py - 4],
          [px + 7, py - 4],
          [px + 5, py - 10],
          [px - 9, py - 10],
        ],
        p.waterDark,
        p.ink,
        0.8,
      );
    }
  }
}

function drawGroundMarks(ctx, P, p, b, tiles) {
  const tile = tileFor(b.id, tiles);
  const h = 0.56;
  const diamond = [
    P.tileAt(tile.col, tile.row, -h, -h, 0.6),
    P.tileAt(tile.col, tile.row, h, -h, 0.6),
    P.tileAt(tile.col, tile.row, h, h, 0.6),
    P.tileAt(tile.col, tile.row, -h, h, 0.6),
  ];
  if (b.active) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    poly(ctx, diamond, null, p.glow, 9);
    ctx.globalAlpha = 0.9;
    poly(ctx, diamond, null, p.glow, 3);
    ctx.restore();
  }
  if (b.focused) {
    ctx.save();
    ctx.setLineDash([4 * PX, 3 * PX]);
    poly(ctx, diamond, null, p.focus, 2.2);
    ctx.setLineDash([]);
    ctx.restore();
  }
}

function drawBuilding(ctx, P, p, b, tiles, now, reduced) {
  const tile = tileFor(b.id, tiles);
  SHAPES[shapeKey(b)](ctx, P, tile.col, tile.row, p, b, now, reduced);
  if (b.scaffold) drawScaffold(ctx, P, tile.col, tile.row, p);
}

function roleColor(p, role) {
  if (role === "lead") return p.lead;
  if (role === "subagent") return p.subagent;
  if (role === "antigravity") return p.antigravity;
  if (role === "chatgpt") return p.chatgpt;
  if (role === "gemini") return p.gemini;
  if (role === "cursor") return p.cursor;
  if (role === "local") return p.local;
  if (role === "copilot") return p.copilot;
  if (role === "aider") return p.aider;
  return p.antigravity;
}

/**
 * Draw realistic animated tools & working mechanic rigs held/operated by a robot.
 */
function drawTopicTool(ctx, p, x, y, topic, now, reduced, accent) {
  const t = reduced ? 0 : now;
  const swing = Math.sin(t / 135) * 3.0;
  const fast = Math.sin(t / 85);

  if (topic === "mechanic") {
    // Articulated torque wrench + spinning toothed gear + ballistic welding sparks!
    const gx = x + 13;
    const gy = y - 10;
    drawGear(ctx, gx, gy, 4.4, 6, t / 240, p, p.metal);
    // Wrench arm & jaw
    line(ctx, [x + 5, y - 13], [x + 12, y - 15 + swing * 0.7], p.metalHi, 2.4);
    disc(ctx, x + 12.5, y - 15.5 + swing * 0.7, 2.7, p.metal, p.ink, 0.8);
    disc(ctx, x + 13, y - 15.5 + swing * 0.7, 1.1, p.dark);
    if (!reduced) {
      // Ballistic welding sparks
      for (let i = 0; i < 5; i += 1) {
        const sp = (t / 280 + i * 0.21) % 1;
        const sx = gx + (i % 2 === 0 ? 1 : -1) * sp * (6 + i * 1.4);
        const sy = gy - 4 - Math.sin(sp * Math.PI) * (7 + i) + sp * 4;
        ctx.save();
        ctx.globalAlpha = 1 - sp;
        disc(ctx, sx, sy, 1.4 - sp * 0.6, i % 2 === 0 ? p.glow : p.warn);
        ctx.restore();
      }
      if (fast > 0.55) disc(ctx, gx - 1, gy - 3, 2.8, p.winLit);
    }
  } else if (topic === "security") {
    // Beveled armored hex shield + sweeping laser scanner beam + rotating firewall node
    poly(
      ctx,
      [
        [x + 6.5, y - 17],
        [x + 14.5, y - 17],
        [x + 15.5, y - 10],
        [x + 10.5, y - 5.5],
        [x + 5.5, y - 10],
      ],
      p.stop,
      p.metalHi,
      1,
    );
    poly(
      ctx,
      [
        [x + 8.5, y - 14],
        [x + 12.5, y - 14],
        [x + 10.5, y - 8.5],
      ],
      p.glow,
    );
    if (!reduced) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      poly(
        ctx,
        [
          [x + 10.5, y - 12],
          [x + 21, y - 16 + swing],
          [x + 21, y - 9 + swing],
        ],
        p.stop,
      );
      ctx.globalAlpha = 0.9;
      line(ctx, [x + 10.5, y - 12], [x + 21, y - 12.5 + swing], p.glow, 1.3);
      ctx.restore();
    }
  } else if (topic === "designer") {
    // Angled glass holographic drafting board + wireframe UI preview + moving stylus
    poly(
      ctx,
      [
        [x + 6, y - 17],
        [x + 17, y - 19],
        [x + 17, y - 8],
        [x + 6, y - 6],
      ],
      p.dark,
      p.metalHi,
      0.9,
    );
    line(ctx, [x + 8, y - 14], [x + 15, y - 15.5], p.waterHi, 1.1);
    line(ctx, [x + 8, y - 11], [x + 14, y - 12], accent, 1.1);
    line(ctx, [x + 4, y - 11], [x + 12.5 + swing * 0.5, y - 13 - swing * 0.4], p.glow, 1.6);
  } else if (topic === "tester") {
    // Diagnostic oscilloscope & analog gauge dial with swinging needle
    poly(
      ctx,
      [
        [x + 6.5, y - 17],
        [x + 16.5, y - 17],
        [x + 16.5, y - 6],
        [x + 6.5, y - 6],
      ],
      p.dark,
      p.metalHi,
      0.9,
    );
    const waveY = y - 12.5;
    line(ctx, [x + 8, waveY], [x + 10, waveY + swing * 0.5], p.ok, 1.2);
    line(ctx, [x + 10, waveY + swing * 0.5], [x + 12.5, waveY - swing * 0.6], p.ok, 1.2);
    line(ctx, [x + 12.5, waveY - swing * 0.6], [x + 15, waveY], p.ok, 1.2);
    disc(ctx, x + 11.5, y - 8.5, 2.2, p.surface, p.ink, 0.7);
    const needleAng = -Math.PI / 2 + swing * 0.25;
    line(
      ctx,
      [x + 11.5, y - 8.5],
      [x + 11.5 + Math.cos(needleAng) * 2, y - 8.5 + Math.sin(needleAng) * 2],
      p.stop,
      1,
    );
  } else if (topic === "ai") {
    // Rotating 3D octahedral neural lattice hologram
    const a = t / 340;
    const cx = x + 13;
    const cy = y - 14;
    const pts = [0, 1.57, 3.14, 4.71].map((o) => [
      cx + Math.cos(a + o) * 5.2,
      cy + Math.sin(a + o) * 2.8,
    ]);
    const topN = [cx, cy - 5.5];
    const botN = [cx, cy + 5.5];
    for (const pt of pts) {
      line(ctx, topN, pt, accent, 0.9);
      line(ctx, botN, pt, accent, 0.9);
      disc(ctx, pt[0], pt[1], 1.5, p.glow);
    }
    disc(ctx, cx, cy, 2, p.winLit, p.ink, 0.6);
  } else if (topic === "devops") {
    // Gantry crane & illuminated Git branch hologram
    poly(
      ctx,
      [
        [x + 6, y - 6],
        [x + 13, y - 6],
        [x + 13, y],
        [x + 6, y],
      ],
      p.wood,
      p.ink,
      0.7,
    );
    line(ctx, [x + 6, y - 6], [x + 6, y - 22], p.metalHi, 1.5);
    line(ctx, [x + 6, y - 22], [x + 14, y - 20], p.metalHi, 1.3);
    const drop = reduced ? 0 : Math.sin(t / 220) * 1.5;
    line(ctx, [x + 14, y - 20], [x + 14, y - 13 + drop], p.glow, 1);
    disc(ctx, x + 14, y - 12 + drop, 2.2, accent, p.ink, 0.7);
  } else {
    // Blueprint codex & laser quill
    poly(
      ctx,
      [
        [x + 6, y - 15],
        [x + 16, y - 15],
        [x + 16, y - 7],
        [x + 6, y - 7],
      ],
      p.surface,
      p.metalDark,
      0.9,
    );
    line(ctx, [x + 7.5, y - 12], [x + 14.5, y - 12], p.run, 1);
    line(ctx, [x + 7.5, y - 9.5], [x + 12 + swing * 0.4, y - 9.5], accent, 1.2);
  }
}

/**
 * Draw the classic articulated metallic robot builder:
 * gunmetal chrome exoskeleton, shoulder pauldrons, glowing chest reactor,
 * swept-back ear horns/crests, glowing slanted eyes, and segmented mouth grille!
 */
/** Palette colour of each heat level. */
const HEAT_TOKEN = Object.freeze({ normal: "heat", high: "warn", alert: "stop" });

/** Height of a robot's chest above its feet, where conflict beams attach. */
const CHEST_Y = 15;

/** Dashed crimson beams between robots editing the same file, chest to chest. */
function drawConflictBeams(ctx, p, villages, chests, now, reduced) {
  const pairs = conflictPairs(villages);
  if (!pairs.length) return;
  const pulse = heatPulse("alert", now / 1000, reduced);
  ctx.save();
  ctx.lineCap = "round";
  for (const [a, b] of pairs) {
    const from = chests.get(a);
    const to = chests.get(b);
    if (!from || !to) continue;
    // A soft glow under a dashed core that marches from one robot to the other.
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.18 + 0.2 * pulse;
    line(ctx, from, to, p.stop, 5);
    ctx.setLineDash([6 * PX, 4 * PX]);
    ctx.lineDashOffset = reduced ? 0 : -((now / 45) % 10) * PX;
    ctx.globalAlpha = 0.45 + 0.5 * pulse;
    line(ctx, from, to, p.stop, 2.2);
  }
  ctx.restore();
}

/** Foot-thruster flames under a robot flying between villages (2D map). */
function drawJetFlames(ctx, p, x, feetY, now, reduced) {
  const flick = reduced ? 1 : 0.8 + 0.2 * Math.sin(now / 37);
  ctx.save();
  for (const side of [-1, 1]) {
    const fx = x + side * 2.7;
    const len = 9 * flick;
    ctx.globalAlpha = 0.35;
    poly(
      ctx,
      [
        [fx - 2.2, feetY],
        [fx + 2.2, feetY],
        [fx, feetY + len * 1.5],
      ],
      p.warn,
    );
    ctx.globalAlpha = 0.9;
    poly(
      ctx,
      [
        [fx - 1.2, feetY],
        [fx + 1.2, feetY],
        [fx, feetY + len],
      ],
      p.glow,
    );
  }
  ctx.restore();
}

function drawUltronRobot(ctx, P, p, v, now, reduced) {
  const [gx, gy] = P.pt(v.col, v.row, 0);
  // Flying to or from a neighbour village: the robot rides up off its shadow.
  const lift = !reduced && Number(v.lift) > 0.5 ? Number(v.lift) : 0;
  const walking = v.walking && !reduced;
  const workingAnim = v.status === "working" && !walking && !reduced;
  const bob = walking
    ? Math.abs(Math.sin(now / 115)) * 1.6
    : workingAnim
      ? Math.abs(Math.sin(now / 260)) * 0.8
      : 0;
  const stride = walking ? Math.sin(now / 90) * 3.0 : 0;
  const x = gx;
  const y = gy - bob;
  const accent = roleColor(p, v.role);
  const pulse = workingAnim ? 0.7 + 0.3 * Math.sin(now / 180) : 0.85;

  // Cast shadow & active energy halo ring on ground
  ctx.save();
  const shrink = lift ? Math.max(0.45, 1 - lift / 120) : 1;
  ctx.globalAlpha = v.alpha * 0.24 * shrink;
  ctx.beginPath();
  ctx.ellipse(gx + 2, gy + 1.5, 7.5 * shrink, 3 * shrink, 0, 0, Math.PI * 2);
  ctx.fillStyle = p.dark;
  ctx.fill();
  if (v.status === "working") {
    ctx.globalAlpha = v.alpha * 0.45 * pulse;
    ctx.beginPath();
    ctx.ellipse(gx, gy + 1, 9.5, 3.8, 0, 0, Math.PI * 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.4 * PX;
    ctx.stroke();
  }
  // Heat ring: teal while spending, amber for a fast burn, flashing crimson for a loop or conflict.
  const heatColor = HEAT_TOKEN[v.heat];
  if (heatColor) {
    ctx.globalAlpha = v.alpha * heatPulse(v.heat, now / 1000, reduced);
    ctx.beginPath();
    ctx.ellipse(gx, gy + 1, 12.5, 5, 0, 0, Math.PI * 2);
    ctx.strokeStyle = p[heatColor];
    ctx.lineWidth = (v.heat === "alert" ? 2.4 : 1.9) * PX;
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = v.alpha;
  if (lift) {
    drawJetFlames(ctx, p, x, gy - lift, now, reduced);
    ctx.translate(0, -lift);
  }

  // Articulated legs (thigh + knee rivet + armored shin + sabaton boot)
  for (const side of [-1, 1]) {
    const hipX = x + side * 2.4;
    const footX = x + side * 2.7 + (side < 0 ? stride : -stride);
    const kneeX = (hipX + footX) / 2 + side * 0.6;
    const kneeY = gy - 4.5;
    line(ctx, [hipX, y - 8], [kneeX, kneeY], p.metalDark, 2.2);
    line(ctx, [kneeX, kneeY], [footX, gy - 0.5], p.metal, 2.3);
    disc(ctx, kneeX, kneeY, 1.3, p.metalHi, p.ink, 0.5);
    poly(
      ctx,
      [
        [footX - 1.8, gy - 1.5],
        [footX + 2.2, gy - 1.5],
        [footX + 2.6, gy + 0.5],
        [footX - 1.8, gy + 0.5],
      ],
      p.metalDark,
      p.ink,
      0.6,
    );
  }

  // Tapered mechanical abdomen (segmented ribs)
  poly(
    ctx,
    [
      [x - 3.2, y - 12],
      [x + 3.2, y - 12],
      [x + 2.5, y - 7.5],
      [x - 2.5, y - 7.5],
    ],
    p.metalDark,
    p.ink,
    0.7,
  );
  line(ctx, [x - 2.5, y - 9.8], [x + 2.5, y - 9.8], p.metalHi, 0.7);

  // Sculpted armored chest torso + raised shoulder pauldrons
  poly(
    ctx,
    [
      [x - 6.8, y - 19],
      [x + 6.8, y - 19],
      [x + 4.4, y - 11.5],
      [x - 4.4, y - 11.5],
    ],
    p.metal,
    p.ink,
    0.85,
  );
  // Left & right sculpted shoulder pauldrons with provider accent trim
  poly(
    ctx,
    [
      [x - 8, y - 19.5],
      [x - 4.5, y - 20.5],
      [x - 4.5, y - 16],
      [x - 7.5, y - 15.5],
    ],
    p.metalHi,
    p.ink,
    0.7,
  );
  poly(
    ctx,
    [
      [x + 4.5, y - 20.5],
      [x + 8, y - 19.5],
      [x + 7.5, y - 15.5],
      [x + 4.5, y - 16],
    ],
    p.metalHi,
    p.ink,
    0.7,
  );

  // Glowing hexagonal V-core chest reactor
  poly(
    ctx,
    [
      [x - 2.4, y - 17.4],
      [x + 2.4, y - 17.4],
      [x + 1.6, y - 14.2],
      [x, y - 13.2],
      [x - 1.6, y - 14.2],
    ],
    accent,
    p.ink,
    0.6,
  );
  disc(ctx, x, y - 15.6, 1.3 * pulse, p.winLit);

  // Left arm (articulated elbow + gauntlet)
  const leftElbow = [x - 7.6, y - 13.5 - stride * 0.4];
  const leftHand = [x - 6.6, y - 9 - stride * 0.6];
  line(ctx, [x - 6.5, y - 17.5], leftElbow, p.metalDark, 1.9);
  line(ctx, leftElbow, leftHand, p.metalHi, 1.8);
  disc(ctx, leftElbow[0], leftElbow[1], 1.1, p.metal);

  // Right arm + working mechanic tool animation
  const rightElbow = [x + 7.4, y - 14 + (workingAnim ? Math.sin(now / 135) * 1.3 : 0)];
  line(ctx, [x + 6.5, y - 17.5], rightElbow, p.metalDark, 1.9);
  disc(ctx, rightElbow[0], rightElbow[1], 1.1, p.metal);
  if (v.status === "working") {
    line(ctx, rightElbow, [x + 8.5, y - 11.5], p.metalHi, 1.8);
    drawTopicTool(ctx, p, x, y, v.topic ?? topicForVillager(v), now, reduced, accent);
  } else {
    line(ctx, rightElbow, [x + 6.8, y - 8.5], p.metalHi, 1.8);
    disc(ctx, x + 6.8, y - 8.2, 1.3, p.metalDark, p.ink, 0.5);
  }

  // Angular armored helmet with swept-back ear fins/horns
  const hx = x;
  const hy = y - 24.5;
  // Swept-back angular ear crests
  poly(
    ctx,
    [
      [hx - 3.6, hy - 1],
      [hx - 6.8, hy - 6.2],
      [hx - 4.4, hy - 4.2],
      [hx - 2.6, hy - 3.5],
    ],
    p.metalDark,
    p.ink,
    0.7,
  );
  poly(
    ctx,
    [
      [hx + 3.6, hy - 1],
      [hx + 6.8, hy - 6.2],
      [hx + 4.4, hy - 4.2],
      [hx + 2.6, hy - 3.5],
    ],
    p.metalDark,
    p.ink,
    0.7,
  );
  // Cranium shell
  poly(
    ctx,
    [
      [hx - 4.4, hy - 3.5],
      [hx, hy - 5.8],
      [hx + 4.4, hy - 3.5],
      [hx + 3.8, hy + 2.8],
      [hx, hy + 4.4],
      [hx - 3.8, hy + 2.8],
    ],
    p.metalHi,
    p.ink,
    0.85,
  );
  // Dark recessed faceplate cavity
  poly(
    ctx,
    [
      [hx - 3.1, hy - 2.2],
      [hx + 3.1, hy - 2.2],
      [hx + 2.6, hy + 2.6],
      [hx, hy + 3.6],
      [hx - 2.6, hy + 2.6],
    ],
    p.dark,
    p.ink,
    0.5,
  );
  // Slanted glowing eyes
  line(ctx, [hx - 2.5, hy - 1.1], [hx - 0.7, hy - 0.5], accent, 1.5);
  line(ctx, [hx + 2.5, hy - 1.1], [hx + 0.7, hy - 0.5], accent, 1.5);
  disc(ctx, hx - 1.4, hy - 0.8, 0.7, p.winLit);
  disc(ctx, hx + 1.4, hy - 0.8, 0.7, p.winLit);
  // Jagged glowing mouth grille vents
  for (const mx of [-1.4, 0, 1.4]) {
    line(ctx, [hx + mx, hy + 1.0], [hx + mx, hy + 2.5], accent, 0.9);
  }

  // Provider distinctive crest accent above helmet
  if (v.role === "antigravity" || v.role === "commit") {
    ctx.beginPath();
    ctx.ellipse(hx, hy - 6.8, 6.4, 1.8, -0.15, 0, Math.PI * 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2 * PX;
    ctx.stroke();
  } else if (v.role === "local") {
    line(ctx, [hx - 2.2, hy - 4.5], [hx - 3.4, hy - 8.2], accent, 1.3);
    line(ctx, [hx + 2.2, hy - 4.5], [hx + 3.4, hy - 8.2], accent, 1.3);
    disc(ctx, hx - 3.4, hy - 8.2, 1.1, p.glow);
    disc(ctx, hx + 3.4, hy - 8.2, 1.1, p.glow);
  } else if (v.role === "lead") {
    poly(
      ctx,
      [
        [hx - 2, hy - 4.5],
        [hx, hy - 7],
        [hx + 2, hy - 4.5],
      ],
      accent,
      p.ink,
      0.5,
    );
  } else if (v.role === "chatgpt") {
    disc(ctx, hx, hy - 6.8, 2.2, null, accent, 1.1);
  }

  // Selection ring when followed/focused
  if (v.selected) {
    ctx.setLineDash([3 * PX, 2 * PX]);
    disc(ctx, x, gy + 1, 13, null, p.focus, 1.6);
    ctx.setLineDash([]);
  }

  if (!v.compact) {
    chip(ctx, p, v.name, x, y - 38, { scale: v.scale, sizePx: 10, maxPx: 120, bold: true });
  }
  if (v.status === "done") {
    ctx.restore();
    return;
  }
  if (v.status === "waiting") {
    disc(ctx, x + 11, y - 33, 4.5, p.surface, p.ink, 0.8);
    line(ctx, [x + 9.8, y - 35], [x + 9.8, y - 31], p.ink, 1.5);
    line(ctx, [x + 12.2, y - 35], [x + 12.2, y - 31], p.ink, 1.5);
  }
  if (!v.compact) {
    chip(ctx, p, v.activity, x, y - 53, {
      scale: v.scale,
      sizePx: 10,
      maxPx: 156,
      tail: true,
      stroke: accent,
    });
  }
  ctx.restore();
}

function drawBackdrop(ctx, world, p, now, reduced) {
  ctx.fillStyle = p.surface;
  ctx.fillRect(world.minX - 600, world.minY - 600, world.width + 1200, world.height + 1200);
  if (p.isNight) {
    // Twinkling stars in night sky backdrop
    ctx.save();
    for (let i = 0; i < 36; i += 1) {
      const sx = world.minX - 80 + ((i * 197) % (world.width + 160));
      const sy = world.minY - 60 + ((i * 131) % (world.height + 120));
      const twinkle = reduced ? 0.55 : 0.3 + 0.5 * Math.sin(now / 650 + i * 1.7);
      ctx.globalAlpha = Math.max(0.15, twinkle);
      disc(ctx, sx, sy, (i % 3 === 0 ? 1.6 : 1.0) * PX, p.winLit);
    }
    ctx.restore();
  }
}

function drawIslandBanner(ctx, P, p, village, scale, isl = null) {
  const { lo, mid } = groundOf(isl);
  const [bx, by] = P.pt(mid, lo - 0.35, 22);
  const activeBots = (village.villagers ?? []).filter((v) => v.status === "working").length;
  const label = activeBots > 0 ? `${village.name} · ${activeBots} active` : village.name;
  chip(ctx, p, label, bx, by, {
    scale,
    sizePx: 11.5,
    maxPx: 220,
    bold: true,
    fill: p.surface,
    stroke: activeBots > 0 ? p.glow : p.ink,
  });
}

export function drawScene(ctx, frame) {
  const {
    palette: p,
    scale,
    tiles = TILES,
    now = 0,
    reduced = false,
    camera = {},
    villages: frameVillages,
    neighborhood,
  } = frame;
  const angle = normalizeAngle(camera.angle ?? 0);
  const projection = camera.projection === "top" ? "top" : "iso";
  const compact = scale < 0.68;
  PX = 1 / scale;

  const list =
    Array.isArray(frameVillages) && frameVillages.length > 0
      ? frameVillages
      : [
          {
            id: "main",
            name: frame.projectName ?? "",
            tiles,
            buildings: frame.buildings ?? [],
            villagers: frame.villagers ?? [],
          },
        ];

  const nh = neighborhood ?? layoutNeighborhood(list, { angle, projection });
  const world = nh.world ?? WORLD;

  ctx.save();
  drawBackdrop(ctx, world, p, now, reduced);

  // Layer 1: Ground islands, rivers, bridges, and neighbour roads
  list.forEach((v, idx) => {
    const isl = nh.islands[idx] ?? nh.islands[0];
    const P = makeProjector({
      angle,
      projection,
      originCol: isl.originCol,
      originRow: isl.originRow,
      span: nh.span,
    });
    const vTiles = v.tiles ?? tiles;
    drawIslandPlinth(ctx, P, p, now, reduced, isl);
    drawGround(ctx, P, p, now, reduced, isl);
    drawPaths(ctx, P, p, v.buildings ?? [], vTiles, isl.board);
    drawDecor(ctx, P, p, vTiles, now, reduced, isl);
    for (const b of v.buildings ?? []) drawGroundMarks(ctx, P, p, b, vTiles);
  });

  drawNeighborRoads(ctx, nh, p, angle, projection);

  // Layer 2: Depth-sorted buildings and robots across all islands
  const items = [];
  const chests = new Map();
  list.forEach((v, idx) => {
    const isl = nh.islands[idx] ?? nh.islands[0];
    const P = makeProjector({
      angle,
      projection,
      originCol: isl.originCol,
      originRow: isl.originRow,
      span: nh.span,
    });
    const vTiles = v.tiles ?? tiles;
    for (const b of v.buildings ?? []) {
      const tile = tileFor(b.id, vTiles);
      const pos = P.tileAt(tile.col, tile.row, 0, 0, 0);
      items.push({ depth: pos[1], key: `${v.id}:b:${b.id}`, kind: "b", b, P, tiles: vTiles });
    }
    for (const bot of v.villagers ?? []) {
      const pos = P.pt(bot.col, bot.row, 0);
      items.push({ depth: pos[1], key: `${v.id}:v:${bot.id}`, kind: "v", bot, P });
      const lift = reduced ? 0 : Number(bot.lift) || 0;
      if (bot._botKey) chests.set(bot._botKey, [pos[0], pos[1] - CHEST_Y - lift]);
    }
  });

  items.sort((a, b) => a.depth - b.depth || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const item of items) {
    if (item.kind === "b") drawBuilding(ctx, item.P, p, item.b, item.tiles, now, reduced);
    else drawUltronRobot(ctx, item.P, p, { ...item.bot, scale, compact }, now, reduced);
  }
  drawConflictBeams(ctx, p, list, chests, now, reduced);

  // Layer 3: Proving Ground gate lamps, building labels, and multi-village banners
  list.forEach((v, idx) => {
    const isl = nh.islands[idx] ?? nh.islands[0];
    const P = makeProjector({
      angle,
      projection,
      originCol: isl.originCol,
      originRow: isl.originRow,
      span: nh.span,
    });
    const vTiles = v.tiles ?? tiles;
    for (const b of v.buildings ?? []) {
      if (b.id === "proving_ground") {
        const tile = tileFor(b.id, vTiles);
        gateLamps(ctx, P, tile.col, tile.row, p, b);
      }
    }
    for (const b of v.buildings ?? []) {
      drawBuildingLabel(ctx, p, b, P, tileFor(b.id, vTiles), scale, compact);
    }
    if (list.length > 1 && v.name) {
      drawIslandBanner(ctx, P, p, v, scale, isl);
    }
  });

  ctx.restore();
}
