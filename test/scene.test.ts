// @ts-nocheck
import { describe, expect, it } from "vitest";
import { SAMPLE_NEIGHBORHOOD, SAMPLE_STATE } from "../src/contract.mjs";
import { fleetLayout } from "../public/fleet-model.mjs";
import { drawFleetScene } from "../public/fleet-scene.mjs";
import { TILES, layoutNeighborhood, layoutTiles } from "../public/layout.mjs";
import { gateView, topicForVillager } from "../public/render-model.mjs";
import { drawScene } from "../public/scene.mjs";

function makeMockCtx() {
  const ops = { fillRect: 0, stroke: 0, fill: 0, arc: 0, fillText: 0 };
  const noop = () => {};
  return {
    ops,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    rect: noop,
    roundRect: noop,
    ellipse: noop,
    setLineDash: noop,
    clearRect: noop,
    measureText: (t: string) => ({ width: String(t ?? "").length * 6 }),
    fillRect: () => {
      ops.fillRect += 1;
    },
    stroke: () => {
      ops.stroke += 1;
    },
    fill: () => {
      ops.fill += 1;
    },
    arc: () => {
      ops.arc += 1;
    },
    fillText: () => {
      ops.fillText += 1;
    },
  };
}

function makePalette(isNight = false) {
  return {
    isNight,
    surface: "hsl(0 0% 100%)",
    ink: "hsl(220 12% 10%)",
    line: "hsl(40 12% 80%)",
    muted: "hsl(220 6% 36%)",
    focus: "hsl(215 90% 40%)",
    grass: "hsl(96 38% 74%)",
    grassAlt: "hsl(96 34% 69%)",
    gridLine: "hsl(100 20% 45%)",
    path: "hsl(38 40% 80%)",
    water: "hsl(197 60% 72%)",
    waterDark: "hsl(200 55% 48%)",
    waterHi: "hsl(195 85% 88%)",
    wallR: "hsl(36 30% 86%)",
    wallL: "hsl(36 22% 74%)",
    wallT: "hsl(40 35% 93%)",
    roof: "hsl(12 55% 46%)",
    roofDark: "hsl(12 50% 36%)",
    stone: "hsl(220 8% 80%)",
    stoneDark: "hsl(220 8% 62%)",
    wood: "hsl(28 45% 36%)",
    sand: "hsl(44 55% 80%)",
    earth: "hsl(30 28% 58%)",
    earthDark: "hsl(28 26% 42%)",
    metalHi: "hsl(215 16% 84%)",
    metal: "hsl(218 14% 62%)",
    metalDark: "hsl(220 16% 36%)",
    tree: "hsl(120 35% 52%)",
    awningA: "hsl(4 70% 55%)",
    awningB: "hsl(40 20% 97%)",
    dark: "hsl(220 15% 22%)",
    glow: "hsl(46 100% 52%)",
    winLit: "hsl(44 96% 64%)",
    skin: "hsl(28 50% 82%)",
    ok: "hsl(150 70% 34%)",
    warn: "hsl(38 95% 50%)",
    stop: "hsl(352 75% 42%)",
    run: "hsl(215 75% 38%)",
    lead: "hsl(215 75% 38%)",
    subagent: "hsl(165 60% 30%)",
    antigravity: "hsl(300 40% 42%)",
    chatgpt: "hsl(160 72% 36%)",
    gemini: "hsl(205 85% 48%)",
    cursor: "hsl(245 55% 50%)",
    local: "hsl(28 75% 44%)",
    copilot: "hsl(220 65% 46%)",
    aider: "hsl(335 65% 46%)",
    bg: "hsl(40 20% 96%)",
    ag: "hsl(300 40% 42%)",
    sq: Array.from({ length: 8 }, (_, i) => `hsl(${i * 40} 60% 45%)`),
  };
}

const ALL_SHAPES = Object.keys(TILES).map((id, i) => ({
  id,
  name: id.replace(/_/g, " "),
  about: "Test building",
  shape: id,
  level: i + 1,
  active: true,
  scaffold: i % 2 === 0,
  focused: i === 0,
  ...(id === "proving_ground"
    ? {
        gates: [
          gateView({ status: "pass" }),
          gateView({ status: "fail" }),
          gateView({ status: "running" }),
        ],
      }
    : {}),
}));

const ALL_BOTS = [
  {
    id: "b1",
    name: "Claude",
    role: "lead",
    topic: "mechanic",
    status: "working",
    activity: "Welding",
    col: 9.2,
    row: 9.2,
    walking: false,
    alpha: 1,
  },
  {
    id: "b2",
    name: "SecBot",
    role: "subagent",
    topic: "security",
    status: "working",
    activity: "Scanning",
    col: 1.3,
    row: 1.3,
    walking: true,
    alpha: 1,
  },
  {
    id: "b3",
    name: "UIBot",
    role: "antigravity",
    topic: "designer",
    status: "working",
    activity: "Drafting",
    col: 9.1,
    row: 4.1,
    walking: false,
    alpha: 1,
    selected: true,
  },
  {
    id: "b4",
    name: "QABot",
    role: "local",
    topic: "tester",
    status: "working",
    activity: "Probing",
    col: 5.2,
    row: 3.2,
    walking: false,
    alpha: 1,
  },
  {
    id: "b5",
    name: "AIBot",
    role: "gemini",
    topic: "ai",
    status: "working",
    activity: "Reasoning",
    col: 5.5,
    row: 5.5,
    walking: false,
    alpha: 1,
  },
  {
    id: "b6",
    name: "OpsBot",
    role: "chatgpt",
    topic: "devops",
    status: "waiting",
    activity: "Waiting",
    col: 5.1,
    row: 10.1,
    walking: false,
    alpha: 0.9,
  },
  {
    id: "b7",
    name: "DocBot",
    role: "cursor",
    topic: "writer",
    status: "done",
    activity: "Done",
    col: 1.4,
    row: 4.4,
    walking: false,
    alpha: 0.55,
  },
];

describe("3D Canvas scene rendering across views, rotations, themes, and neighbour villages", () => {
  it("renders all 11 building shapes and all Ultron tool animations across 4 angles and both projections", () => {
    for (const projection of ["iso", "top"]) {
      for (const angle of [0, 1, 2, 3]) {
        for (const isNight of [false, true]) {
          const ctx = makeMockCtx();
          drawScene(ctx, {
            palette: makePalette(isNight),
            scale: projection === "iso" && angle === 0 ? 2.2 : 1.0,
            now: 12345,
            reduced: false,
            camera: { angle, projection },
            tiles: TILES,
            buildings: ALL_SHAPES,
            villagers: ALL_BOTS,
          });
          expect(ctx.ops.fill).toBeGreaterThan(100);
          expect(ctx.ops.stroke).toBeGreaterThan(80);
          expect(ctx.ops.fillText).toBeGreaterThan(10);
        }
      }
    }
  });

  it("renders multi-project neighbour villages with connecting roads and island banners", () => {
    const ctx = makeMockCtx();
    const vList = SAMPLE_NEIGHBORHOOD.villages.map((v) => ({
      id: v.id,
      name: v.name,
      tiles: layoutTiles(v.buildings),
      buildings: v.buildings.map((b) => ({ ...b, level: 2 })),
      villagers: v.villagers.map((bot, i) => ({
        ...bot,
        topic: topicForVillager(bot),
        col: 4 + i,
        row: 4 + i,
        walking: false,
        alpha: 1,
      })),
    }));
    const nh = layoutNeighborhood(vList, { angle: 1, projection: "iso" });
    drawScene(ctx, {
      palette: makePalette(true),
      scale: 0.9,
      now: 9000,
      reduced: false,
      camera: { angle: 1, projection: "iso" },
      neighborhood: nh,
      villages: vList,
    });
    expect(ctx.ops.fill).toBeGreaterThan(150);
    expect(ctx.ops.fillText).toBeGreaterThan(15);
  });

  it("renders Fleet view with Ultron squad sentinels and packet runners", () => {
    const ctx = makeMockCtx();
    const layout = fleetLayout(true, SAMPLE_STATE.fleet.squads);
    const hall = layout.tiles.hall;
    drawFleetScene(ctx, {
      layout,
      palette: makePalette(false),
      scale: 1.4,
      squads: SAMPLE_STATE.fleet.squads,
      runners: [{ x: hall.x + 20, y: hall.y + 10, kind: "handoff" }],
      focusedId: SAMPLE_STATE.fleet.squads[0].id,
      highlightedIds: [SAMPLE_STATE.fleet.squads[0].id],
    });
    expect(ctx.ops.fill).toBeGreaterThan(20);
    expect(ctx.ops.fillText).toBeGreaterThan(4);
  });
});
