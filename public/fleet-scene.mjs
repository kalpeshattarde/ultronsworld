// Canvas 2D drawing for the Fleet view: squad districts, Town Hall, coverage bars, active members, and runners.
// Original shapes only; colours come from --v-* and --v-sq-1..8 hsl() tokens.
import { HALL_ID, coverageBar, kindStyle, memberSpot } from "./fleet-model.mjs";
import { truncate } from "./render-model.mjs";

const FONT = 'system-ui, "Segoe UI", Arial, sans-serif';
const FALLBACK = "hsl(220 10% 50%)";

let PX = 1;

export function readFleetPalette(root = document.documentElement) {
  const style = getComputedStyle(root);
  const get = (name) => style.getPropertyValue(name).trim() || FALLBACK;
  return {
    isNight: root.dataset?.theme === "night",
    bg: get("--v-bg"),
    surface: get("--v-surface"),
    ink: get("--v-ink"),
    muted: get("--v-muted"),
    line: get("--v-line"),
    focus: get("--v-focus"),
    grass: get("--v-grass"),
    path: get("--v-path"),
    stone: get("--v-stone"),
    stoneDark: get("--v-stone-dark"),
    wallR: get("--v-wall"),
    wallL: get("--v-wall-dark"),
    wallT: get("--v-wall-top"),
    roof: get("--v-roof"),
    roofDark: get("--v-roof-dark"),
    wood: get("--v-wood"),
    sand: get("--v-sand"),
    dark: get("--v-dark"),
    glow: get("--v-glow"),
    winLit: get("--v-win-lit"),
    skin: get("--v-skin"),
    ok: get("--v-ok"),
    warn: get("--v-warn"),
    stop: get("--v-stop"),
    run: get("--v-run"),
    metalHi: get("--v-metal-hi"),
    metal: get("--v-metal"),
    metalDark: get("--v-metal-dark"),
    ag: get("--v-ag"),
    sq: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => get(`--v-sq-${n}`)),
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

function line(ctx, a, b, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width * PX;
  ctx.stroke();
}

function disc(ctx, x, y, r, fill = null, stroke = null, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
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

function isoBox(ctx, cx, cy, w, d, h, p, accent) {
  const rx = w / 2;
  const ry = d / 2;
  // Diamond top, left, right faces in iso units
  const top = (z) => [
    [cx, cy - ry - z],
    [cx + rx, cy - z],
    [cx, cy + ry - z],
    [cx - rx, cy - z],
  ];
  const t0 = top(0);
  const t1 = top(h);
  poly(ctx, [t0[1], t0[2], t1[2], t1[1]], p.wallR, p.ink, 1);
  poly(ctx, [t0[3], t0[2], t1[2], t1[3]], p.wallL, p.ink, 1);
  poly(ctx, t1, accent ?? p.wallT, p.ink, 1);
}

function drawPlaza(ctx, x, y, p, active, focused, highlighted, accent) {
  const rx = 44;
  const ry = 22;
  const diamond = [
    [x, y - ry],
    [x + rx, y],
    [x, y + ry],
    [x - rx, y],
  ];
  poly(ctx, diamond, p.sand, p.line, 1);
  if (active || highlighted) {
    ctx.globalAlpha = 0.35;
    poly(ctx, diamond, null, highlighted ? accent : p.glow, 7);
    ctx.globalAlpha = 0.95;
    poly(ctx, diamond, null, highlighted ? accent : p.glow, 2.5);
    ctx.globalAlpha = 1;
  }
  if (focused) {
    ctx.setLineDash([4 * PX, 3 * PX]);
    poly(ctx, diamond, null, p.focus, 2);
    ctx.setLineDash([]);
  }
}

function drawHallShape(ctx, x, y, shape, p, accent) {
  if (shape === "lantern_tower") {
    isoBox(ctx, x, y, 24, 12, 34, p, p.wallT);
    isoBox(ctx, x, y - 34, 18, 9, 14, p, accent);
    disc(ctx, x, y - 54, 4, p.glow, p.ink, 1);
    return;
  }
  if (shape === "library") {
    isoBox(ctx, x, y, 38, 20, 22, p, p.wallT);
    poly(
      ctx,
      [
        [x - 20, y - 22],
        [x, y - 36],
        [x + 20, y - 22],
        [x, y - 12],
      ],
      accent,
      p.ink,
      1,
    );
    return;
  }
  if (shape === "watch_post") {
    isoBox(ctx, x, y, 22, 11, 38, p, accent);
    line(ctx, [x, y - 44], [x, y - 58], p.ink, 1.5);
    poly(
      ctx,
      [
        [x, y - 58],
        [x + 11, y - 53],
        [x, y - 48],
      ],
      accent,
      p.ink,
      0.8,
    );
    return;
  }
  if (shape === "launch_yard") {
    isoBox(ctx, x, y, 36, 18, 12, p, p.stone);
    line(ctx, [x - 8, y - 12], [x, y - 44], p.wood, 2);
    line(ctx, [x + 8, y - 12], [x, y - 44], p.wood, 2);
    disc(ctx, x, y - 46, 5, accent, p.ink, 1);
    return;
  }
  if (shape === "judging_stand") {
    isoBox(ctx, x, y, 38, 19, 10, p, p.sand);
    line(ctx, [x - 10, y - 10], [x - 10, y - 34], p.wood, 2);
    line(ctx, [x + 10, y - 10], [x + 10, y - 34], p.wood, 2);
    poly(
      ctx,
      [
        [x - 13, y - 34],
        [x + 13, y - 34],
        [x + 13, y - 42],
        [x - 13, y - 42],
      ],
      accent,
      p.ink,
      1,
    );
    return;
  }
  if (shape === "switchyard") {
    isoBox(ctx, x, y, 36, 18, 22, p, accent);
    disc(ctx, x + 9, y - 10, 5, p.stone, p.ink, 1.2);
    disc(ctx, x - 9, y - 10, 4, p.stone, p.ink, 1.2);
    return;
  }
  if (shape === "dispatch_office") {
    isoBox(ctx, x, y, 34, 17, 26, p, accent);
    line(ctx, [x + 8, y - 26], [x + 8, y - 46], p.ink, 1.5);
    disc(ctx, x + 8, y - 48, 3.5, accent, p.ink, 1);
    return;
  }
  // pump_house / default
  isoBox(ctx, x, y, 34, 18, 24, p, accent);
  isoBox(ctx, x + 8, y - 16, 10, 6, 16, p, p.stone);
}

function drawTownHall(ctx, x, y, p) {
  const diamond = [
    [x, y - 26],
    [x + 52, y],
    [x, y + 26],
    [x - 52, y],
  ];
  poly(ctx, diamond, p.stone, p.ink, 1);
  isoBox(ctx, x, y, 42, 21, 28, p, p.roof);
  poly(
    ctx,
    [
      [x - 22, y - 28],
      [x, y - 48],
      [x + 22, y - 28],
      [x, y - 18],
    ],
    p.roofDark,
    p.ink,
    1,
  );
  line(ctx, [x, y - 48], [x, y - 62], p.ink, 1.5);
  poly(
    ctx,
    [
      [x, y - 62],
      [x + 12, y - 57],
      [x, y - 52],
    ],
    p.glow,
    p.ink,
    0.8,
  );
}

function drawActiveMember(ctx, x, y, color, p) {
  // Miniature Ultron squad sentinel
  ctx.save();
  ctx.globalAlpha = 0.22;
  disc(ctx, x + 1, y + 1, 4.5, p.dark);
  ctx.restore();
  line(ctx, [x - 1.5, y - 4], [x - 1.8, y + 0.5], p.metalDark, 1.5);
  line(ctx, [x + 1.5, y - 4], [x + 1.8, y + 0.5], p.metalDark, 1.5);
  poly(
    ctx,
    [
      [x - 4, y - 10],
      [x + 4, y - 10],
      [x + 2.8, y - 4],
      [x - 2.8, y - 4],
    ],
    p.metal,
    p.ink,
    0.8,
  );
  disc(ctx, x, y - 7.5, 1.4, color);
  // Ultron helmet & ear horns
  poly(
    ctx,
    [
      [x - 2.6, y - 14.5],
      [x - 4.2, y - 16.5],
      [x, y - 15.8],
      [x + 4.2, y - 16.5],
      [x + 2.6, y - 14.5],
      [x + 2.4, y - 10.6],
      [x - 2.4, y - 10.6],
    ],
    p.metalHi,
    p.ink,
    0.7,
  );
  line(ctx, [x - 1.5, y - 13.2], [x - 0.5, y - 12.9], color, 1.2);
  line(ctx, [x + 1.5, y - 13.2], [x + 0.5, y - 12.9], color, 1.2);
}

function drawRunner(ctx, r, p, scale) {
  const st = kindStyle(r.kind);
  const color = p[st.token] ?? p.muted;
  const x = r.x;
  const y = r.y;
  ctx.save();
  ctx.globalAlpha = 0.24;
  disc(ctx, x + 1, y + 1, 5, p.dark);
  ctx.restore();
  line(ctx, [x - 1.8, y - 4.5], [x - 2.2, y + 0.5], p.metalDark, 1.7);
  line(ctx, [x + 1.8, y - 4.5], [x + 2.2, y + 0.5], p.metalDark, 1.7);
  poly(
    ctx,
    [
      [x - 4.8, y - 11.5],
      [x + 4.8, y - 11.5],
      [x + 3.2, y - 4.5],
      [x - 3.2, y - 4.5],
    ],
    p.metal,
    p.ink,
    0.85,
  );
  disc(ctx, x, y - 8.2, 1.7, color);
  poly(
    ctx,
    [
      [x - 3, y - 16],
      [x - 4.8, y - 18.2],
      [x, y - 17.2],
      [x + 4.8, y - 18.2],
      [x + 3, y - 16],
      [x + 2.6, y - 12],
      [x - 2.6, y - 12],
    ],
    p.metalHi,
    p.ink,
    0.8,
  );
  line(ctx, [x - 1.8, y - 14.5], [x - 0.5, y - 14.1], color, 1.3);
  line(ctx, [x + 1.8, y - 14.5], [x + 0.5, y - 14.1], color, 1.3);

  // Packet shape above messenger (colour is never the only signal)
  const py = y - 25;
  const sz = Math.max(4, 4.5 / Math.max(scale, 0.6));
  if (st.shape === "triangle") {
    poly(
      ctx,
      [
        [x, py - sz],
        [x + sz, py + sz * 0.8],
        [x - sz, py + sz * 0.8],
      ],
      color,
      p.ink,
      1,
    );
  } else if (st.shape === "circle") {
    disc(ctx, x, py, sz * 0.9, color, p.ink, 1);
  } else if (st.shape === "bar") {
    poly(
      ctx,
      [
        [x - sz * 1.1, py - sz * 0.5],
        [x + sz * 1.1, py - sz * 0.5],
        [x + sz * 1.1, py + sz * 0.5],
        [x - sz * 1.1, py + sz * 0.5],
      ],
      color,
      p.ink,
      1,
    );
  } else if (st.shape === "ring") {
    disc(ctx, x, py, sz * 0.85, p.surface, color, 2);
  } else {
    poly(
      ctx,
      [
        [x - sz * 0.85, py - sz * 0.85],
        [x + sz * 0.85, py - sz * 0.85],
        [x + sz * 0.85, py + sz * 0.85],
        [x - sz * 0.85, py + sz * 0.85],
      ],
      color,
      p.ink,
      1,
    );
  }
}

function drawLabelPlate(ctx, p, x, y, title, sub, covSegments, scale, compact) {
  const fs1 = (compact ? 10 : 11.5) / scale;
  const fs2 = 10 / scale;
  const maxW = (compact ? 92 : 126) / scale;
  ctx.font = `700 ${fs1}px ${FONT}`;
  const tText = truncate(title, 26);
  const w1 = Math.min(maxW, ctx.measureText(tText).width);
  ctx.font = `500 ${fs2}px ${FONT}`;
  const sText = compact ? "" : truncate(sub, 28);
  const w2 = compact ? 0 : Math.min(maxW, ctx.measureText(sText).width);
  const padX = 6 / scale;
  const padY = 3 / scale;
  const barW = covSegments ? Math.max(w1, w2, 72 / scale) : Math.max(w1, w2);
  const barH = covSegments ? 5 / scale : 0;
  const gap = covSegments ? 3 / scale : 0;
  const w = barW + padX * 2;
  const h = (compact ? fs1 * 1.25 : (fs1 + fs2) * 1.25) + padY * 2 + barH + gap;
  const top = y + 26;

  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x - w / 2, top, w, h, 4 / scale);
  else ctx.rect(x - w / 2, top, w, h);
  ctx.fillStyle = p.surface;
  ctx.fill();
  ctx.strokeStyle = p.line;
  ctx.lineWidth = PX;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = p.ink;
  ctx.font = `700 ${fs1}px ${FONT}`;
  ctx.fillText(tText, x, top + padY, maxW);
  let nextY = top + padY + fs1 * 1.25;
  if (!compact) {
    ctx.fillStyle = p.muted;
    ctx.font = `500 ${fs2}px ${FONT}`;
    ctx.fillText(sText, x, nextY, maxW);
    nextY += fs2 * 1.25;
  }
  if (covSegments) {
    const bx = x - barW / 2;
    const by = nextY + gap;
    let curX = bx;
    const colors = { built: p.ok, partial: p.warn, gap: p.stop, not_needed: p.stone, none: p.line };
    for (const seg of covSegments) {
      if (seg.width <= 0) continue;
      ctx.fillStyle = colors[seg.status] ?? p.line;
      ctx.fillRect(curX, by, seg.width, barH);
      curX += seg.width;
    }
  }
}

export function drawFleetScene(ctx, frame) {
  const { layout, palette: p, scale, squads, runners, focusedId, highlightedIds } = frame;
  const { world, tiles } = layout;
  const compact = scale < 0.85;
  PX = 1 / scale;

  ctx.save();
  ctx.fillStyle = p.grass;
  ctx.fillRect(world.minX - 600, world.minY - 600, world.width + 1200, world.height + 1200);

  const hall = tiles[HALL_ID] ?? { x: 0, y: 0 };

  // Roads from Town Hall to every squad district
  for (const sq of squads) {
    const pos = tiles[sq.id];
    if (!pos) continue;
    line(ctx, [hall.x, hall.y], [pos.x, pos.y], p.path, 8);
    line(ctx, [hall.x, hall.y], [pos.x, pos.y], p.line, 1);
  }

  // Draw Town Hall + Squads sorted by Y depth
  const drawables = [
    { y: hall.y, kind: "hall" },
    ...squads
      .filter((sq) => tiles[sq.id])
      .map((sq) => ({ y: tiles[sq.id].y, kind: "squad", sq, pos: tiles[sq.id] })),
  ];
  drawables.sort((a, b) => a.y - b.y);

  for (const item of drawables) {
    if (item.kind === "hall") {
      drawTownHall(ctx, hall.x, hall.y, p);
      drawLabelPlate(
        ctx,
        p,
        hall.x,
        hall.y,
        "Town Hall",
        "Coordinator · Founder",
        null,
        scale,
        compact,
      );
      continue;
    }
    const { sq, pos } = item;
    const accent = p.sq[(sq.tone - 1) % p.sq.length];
    const isActive = sq.active.length > 0;
    const isHighlighted = highlightedIds?.includes(sq.id);
    drawPlaza(ctx, pos.x, pos.y, p, isActive, sq.id === focusedId, isHighlighted, accent);
    drawHallShape(ctx, pos.x, pos.y, sq.shape, p, accent);

    // Draw active members fanned out around the plaza
    const activeCount = sq.active.length;
    for (let i = 0; i < Math.min(activeCount, 6); i += 1) {
      const spot = memberSpot(i, Math.min(activeCount, 6));
      drawActiveMember(ctx, pos.x + spot.x, pos.y + spot.y + 8, accent, p);
    }

    const barWidth = compact ? 74 : 104;
    const segs = coverageBar(sq.coverage, barWidth / scale);
    drawLabelPlate(
      ctx,
      p,
      pos.x,
      pos.y,
      sq.name,
      `${sq.members} members · ${sq.coverage.built}/${sq.coverage.total} built`,
      segs,
      scale,
      compact,
    );
  }

  for (const r of runners ?? []) {
    drawRunner(ctx, r, p, scale);
  }
  ctx.restore();
}
